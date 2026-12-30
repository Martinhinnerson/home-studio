// The build worker: runs build() (src/build.ts) off the editor's main thread, so the editor stays
// responsive while a house builds (about 0.3 s for a large one). It asks the page for the files the
// house refers to (models; the page knows where the house came from) and sends back each floor
// root's model only when it changed since the last build it sent. The dev server bundles it at
// /build-worker.js (src/app/server.ts); the page falls back to building on its own thread when there
// is no worker (src/app/model.ts). The messages: ToWorker and FromWorker.

import { build, writeHouseGlb } from '../build.ts';
import type { House } from '../core/spec.ts';
import { HouseDocument } from '../core/document.ts';
import type { HaExtraFiles } from '../export/ha-files.ts';
import { checkIsland, type IslandOptions, type IslandResult } from '../core/feasibility.ts';
import { suggestLayouts, type LayoutOptions, type LayoutResult } from '../core/layout-suggest.ts';
import type { FurnishOptions, FurnishResult } from '../core/furnish/plan.ts';
import { tracePlan, type PlanTrace, type Raster } from '../core/trace-plan.ts';
import type { Rect } from '../core/spec.ts';
import { readHeights, summaryOf, type HeightFile, type HeightSummary } from '../io/heights-file.ts';
import { cutHeights, type HeightCut, type Place } from '../io/heights-place.ts';
import { HeightFileError, type HeightFileProblem } from '../io/terrain-grid.ts';
import type { ModelFormat } from '../export/model-file.ts';
import type { Converted, PrintKind, PrintProblem } from '../io/print-model.ts';
import type { StudyAnswer, StudyAsk } from './study-work.ts';
import { buffers, rootBuffers, wireRoots, type WireMemo, type WireRoot } from './wire.ts';
import { BuildKeep } from '../geom/keep.ts';

export type ToWorker =
  | { type: 'build'; id: number; house: House }
  /** Render (#79): the matching pair, house.glb bytes and twin.json text, from one house. With `ha`, also the
   *  other files a publish sends (building.json, the sensor files, #490), for the panel's Publish. */
  | { type: 'pair'; id: number; house: House; ha?: { text: string; now: string } }
  /** File > Export for other programs (#716, model-export-run.ts): the file the command line writes, whole */
  | { type: 'model-file'; id: number; house: House; format: ModelFormat; haNames?: boolean }
  /** forget what was sent: every root, or only `keys` */
  | { type: 'reset'; keys?: string[] }
  /** another house: a file of the same name there is another file (#343) */
  | { type: 'files' }
  /** "Fit an island" (#462): the core's search takes seconds, so it runs here (fits-search.ts). */
  | { type: 'island'; id: number; source: string; options: IslandOptions }
  /** "Suggest layouts" (#394, fits-search.ts) */
  | { type: 'layouts'; id: number; source: string; options: LayoutOptions }
  /** "Furnish a room" (#977, fits-search.ts) */
  | { type: 'furnish'; id: number; source: string; options: FurnishOptions }
  /** walls in an underlay's picture (#590, trace-run.ts) */
  | { type: 'trace'; id: number; raster: Raster; mpp: number }
  /** heat loss, radio reach, cut and fill (#756, study-run.ts) */
  | { type: 'study'; id: number; ask: StudyAsk }
  /** an STL or 3MF file made into a .glb (#990, print-model-run.ts) */
  | { type: 'print-model'; id: number; kind: PrintKind; bytes: Uint8Array }
  /** a height file (#385, heights-read.ts): read and kept here, then cut to the plot */
  | { type: 'heights'; id: number; name: string; bytes: Uint8Array }
  | { type: 'heights-cut'; id: number; place: Place; plot: Rect; footprint: Rect; step?: number }
  | { type: 'file'; rid: number; data?: Uint8Array; error?: string };

export type FromWorker =
  | { type: 'read'; rid: number; path: string }
  | { type: 'built'; id: number; roots: WireRoot[]; ms: number; triangles: number }
  | { type: 'failed'; id: number; error: string };

/** The answer to 'pair' (Render, #79); only a worker that asked for a pair gets one. */
export type FromWorkerPair = { type: 'paired'; id: number; glb: Uint8Array; twin: string; buildId: string; ms: number; ha?: HaExtraFiles };

/** The answer to 'model-file' (#716). */
export type FromWorkerModelFile = { type: 'model-filed'; id: number; bytes: Uint8Array };

/** The answer to 'island' (#462). */
export type FromWorkerIsland = { type: 'islanded'; id: number; result: IslandResult };

/** The answer to 'layouts' (#394). */
export type FromWorkerLayouts = { type: 'laid-out'; id: number; result: LayoutResult };

/** The answer to 'furnish' (#977). */
export type FromWorkerFurnish = { type: 'furnished'; id: number; result: FurnishResult };

/** The answer to 'trace' (#590). */
export type FromWorkerTrace = { type: 'traced'; id: number; result: PlanTrace };

/** The answer to 'study' (#756). */
export type FromWorkerStudy = { type: 'studied'; id: number; result: StudyAnswer };

/** The answers to 'print-model' (#990). */
export type FromWorkerPrintModel =
  | { type: 'print-modelled'; id: number; result: Converted }
  | { type: 'failed'; id: number; error: string; problem?: PrintProblem; more?: { n?: number; what?: string } };

/** The answers to 'heights' and 'heights-cut' (#385). */
export type FromWorkerHeights =
  | { type: 'heights-read'; id: number; result: HeightSummary | HeightCut }
  | { type: 'heights-failed'; id: number; error: string; kind?: HeightFileProblem };

const scope = self as unknown as { postMessage(m: FromWorker | FromWorkerPair | FromWorkerModelFile | FromWorkerIsland | FromWorkerLayouts | FromWorkerFurnish | FromWorkerTrace | FromWorkerStudy | FromWorkerPrintModel | FromWorkerHeights, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null };
const sent = new Map<string, string>();
const parts = new Map<string, string[]>();      // each sent root's children, by hash: a changed root is sent as a patch (wire.ts)
const reads = new Map<number, { resolve: (d: Uint8Array) => void; reject: (e: Error) => void }>();
let rid = 0;
let heights: HeightFile | null = null;

// models are kept per reader (furniture-library.ts), so a new one for each house reads its own files
const reader = () => (path: string): Promise<Uint8Array> => {
  return new Promise((resolve, reject) => {
    const i = ++rid;
    reads.set(i, { resolve, reject });
    scope.postMessage({ type: 'read', rid: i, path });
  });
};
let readFile = reader();
// what a build takes from the builds of the same house before it (#784); another house's files: nothing
let keep = new BuildKeep();
let memo: WireMemo = new WeakMap();

// builds run one at a time, in order
let queue: Promise<void> = Promise.resolve();

scope.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'file') {
    const r = reads.get(m.rid);
    reads.delete(m.rid);
    if (r) m.data ? r.resolve(m.data) : r.reject(new Error(m.error ?? 'no file'));
  } else if (m.type === 'files') {
    queue = queue.then(() => { readFile = reader(); keep = new BuildKeep(); memo = new WeakMap(); });
  } else if (m.type === 'reset') {
    if (m.keys) for (const k of m.keys) { sent.delete(k); parts.delete(k); } else { sent.clear(); parts.clear(); }
  } else if (m.type === 'island') {
    try {
      scope.postMessage({ type: 'islanded', id: m.id, result: checkIsland(m.source, m.options) });
    } catch (err) {
      scope.postMessage({ type: 'failed', id: m.id, error: (err as Error).message ?? String(err) });
    }
  } else if (m.type === 'layouts') {
    try {
      scope.postMessage({ type: 'laid-out', id: m.id, result: suggestLayouts(m.source, m.options) });
    } catch (err) {
      scope.postMessage({ type: 'failed', id: m.id, error: (err as Error).message ?? String(err) });
    }
  } else if (m.type === 'trace') {
    try {
      scope.postMessage({ type: 'traced', id: m.id, result: tracePlan(m.raster, m.mpp) });
    } catch (err) {
      scope.postMessage({ type: 'failed', id: m.id, error: (err as Error).message ?? String(err) });
    }
  } else if (m.type === 'furnish') {
    import('../core/furnish/plan.ts').then(({ planFurnish }) => scope.postMessage({ type: 'furnished', id: m.id, result: planFurnish(m.source, m.options) }))
      .catch((err) => scope.postMessage({ type: 'failed', id: m.id, error: (err as Error).message ?? String(err) }));
  } else if (m.type === 'study') {
    import('./study-work.ts').then(({ studyAnswer }) => scope.postMessage({ type: 'studied', id: m.id, result: studyAnswer(m.ask) }))
      .catch((err) => scope.postMessage({ type: 'failed', id: m.id, error: (err as Error).message ?? String(err) }));
  } else if (m.type === 'print-model') {
    import('../io/print-model.ts').then(({ convertPrintModel }) => convertPrintModel(m.kind, m.bytes))
      .then((result) => scope.postMessage({ type: 'print-modelled', id: m.id, result }, [result.glb.buffer as ArrayBuffer]))
      .catch((err) => scope.postMessage({ type: 'failed', id: m.id, error: (err as Error).message ?? String(err), problem: err.problem, more: err.more }));
  } else if (m.type === 'heights' || m.type === 'heights-cut') {
    const answer = async () => (m.type === 'heights' ? summaryOf(heights = await readHeights(m.name, m.bytes)) : cutHeights(heights!, m.place, m.plot, m.footprint, m.step));
    answer().then((result) => scope.postMessage({ type: 'heights-read', id: m.id, result }),
      (err) => scope.postMessage({ type: 'heights-failed', id: m.id, error: (err as Error).message ?? String(err), ...(err instanceof HeightFileError ? { kind: err.kind } : {}) }));
  } else if (m.type === 'model-file') {
    queue = queue.then(async () => {
      try {
        const bytes = await (await import('../export/model-file.ts')).houseModelFile(m.house, m.format, { readFile, haNames: m.haNames });
        scope.postMessage({ type: 'model-filed', id: m.id, bytes }, [bytes.buffer as ArrayBuffer]);
      } catch (err) {
        scope.postMessage({ type: 'failed', id: m.id, error: (err as Error).message ?? String(err) });
      }
    });
  } else if (m.type === 'pair') {
    queue = queue.then(async () => {
      const t0 = performance.now();
      try {
        const r = await build(m.house, { readFile, lenient: true });
        const glb = writeHouseGlb(r);
        const buildId = String((r.twin as { build?: { id?: string } }).build?.id ?? '');
        // only Home Assistant's Publish asks for these: not fetched with every house (#985)
        const ha = m.ha ? await (await import('../export/ha-files.ts')).haExtraFiles(m.house, HouseDocument.parse(m.ha.text).raw(), { readFile, now: m.ha.now, building: r.building }) : undefined;
        scope.postMessage({ type: 'paired', id: m.id, glb, twin: JSON.stringify(r.twin), buildId, ms: performance.now() - t0, ...(ha ? { ha } : {}) }, [glb.buffer as ArrayBuffer]);
      } catch (err) {
        scope.postMessage({ type: 'failed', id: m.id, error: (err as Error).message ?? String(err) });
      }
    });
  } else if (m.type === 'build') {
    queue = queue.then(async () => {
      const t0 = performance.now();
      try {
        const r = await build(m.house, { readFile, lenient: true, keep, modelOnly: true, planned: true });   // the editor's own view shows planned parts (#843)
        const roots = wireRoots(r.nodes, sent, parts, memo);
        const transfer = roots.flatMap((x) => rootBuffers(x));
        scope.postMessage({ type: 'built', id: m.id, roots, ms: performance.now() - t0, triangles: r.stats.triangles }, transfer);
      } catch (err) {
        scope.postMessage({ type: 'failed', id: m.id, error: (err as Error).message ?? String(err) });
      }
    });
  }
};
