// Render (#79): the matching pair for the viewer, house.glb and twin.json, built from one revision of
// the draft. It runs in a build worker of its own (build-worker.ts, message 'pair'), so the editor's
// worker and the floor hashes it keeps are never touched; on the page when there is no worker.
// Nothing here writes to the house file, the history or the autosave.

import { build, writeHouseGlb } from '../build.ts';
import { HouseDocument } from '../core/document.ts';
import type { House } from '../core/spec.ts';
import { haExtraFiles, type HaExtraFiles } from '../export/ha-files.ts';
import type { ReadFile } from '../io/contracts.ts';
import type { Twin } from '../viewer/contract.ts';
import type { FromWorker, FromWorkerPair, ToWorker } from './build-worker.ts';
import { t } from './i18n.ts';

export interface Pair {
  glb: Uint8Array;
  twin: Twin;
  buildId: string;
  ms: number;
  engine: 'worker' | 'page';
  /** building.json and, when the house opts in, derived-entities.json and sun.json; when asked for (the panel's Publish). */
  ha?: HaExtraFiles;
}

type Pending = { resolve: (p: Pair) => void; reject: (e: Error) => void };

/** A house's own files, and the furniture library from this page's server. */
export const withLibrary = (own: ReadFile): ReadFile => async (p) => {
  if (!p.startsWith('library:')) return own(p);
  const r = await fetch(new URL('library/' + p.slice('library:'.length), location.href));
  if (!r.ok) throw new Error(`no library file ${p}`);
  return new Uint8Array(await r.arrayBuffer());
};

export class PairBuilder {
  private worker: Worker | null = null;
  private failed = false;
  private pending = new Map<number, Pending>();
  private id = 0;
  private readFile: ReadFile | null = null;
  /** Builds started (tests read it to see a stale build discarded and redone). */
  started = 0;

  constructor(private workerUrl: string | null = 'build-worker.js') {}

  private start(): Worker | null {
    if (this.worker || this.failed) return this.worker;
    if (!this.workerUrl || typeof Worker === 'undefined') { this.failed = true; return null; }
    try {
      const w = new Worker(new URL(this.workerUrl, location.href), { type: 'module' });
      w.onmessage = (e: MessageEvent<FromWorker | FromWorkerPair>) => this.message(w, e.data);
      w.onerror = (e) => {
        e.preventDefault?.();
        this.stop(new Error(t('the build worker stopped: {why}', { why: e.message || t('it could not be loaded') })));
      };
      this.worker = w;
    } catch { this.failed = true; }
    return this.worker;
  }

  private stop(err: Error): void {
    this.worker?.terminate();
    this.worker = null;
    this.failed = true;
    for (const p of this.pending.values()) p.reject(Object.assign(err, { workerFailed: true }));
    this.pending.clear();
  }

  private message(w: Worker, m: FromWorker | FromWorkerPair): void {
    if (m.type === 'read') {
      const rf = this.readFile ?? (async (p: string) => { throw new Error(`no file ${p}`); });
      rf(m.path).then(
        // a copy is handed over: a file held in the page is read again (#813)
        (data) => { const copy = new Uint8Array(data); w.postMessage({ type: 'file', rid: m.rid, data: copy } satisfies ToWorker, [copy.buffer]); },
        (e) => w.postMessage({ type: 'file', rid: m.rid, error: (e as Error).message } satisfies ToWorker),
      );
      return;
    }
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if (m.type === 'paired') p.resolve({ glb: m.glb, twin: JSON.parse(m.twin) as Twin, buildId: m.buildId, ms: m.ms, engine: 'worker', ...(m.ha ? { ha: m.ha } : {}) });
    else if (m.type === 'failed') p.reject(new Error(m.error));
  }

  /** The next build reads its files anew: another house, or another file at the same path. */
  newFiles(): void { this.worker?.postMessage({ type: 'files' } satisfies ToWorker); }

  /** house.glb and twin.json of this house, with the build id both carry. `ha` (the house file's text and the
   *  time) also asks for the other files a publish sends (src/export/ha-files.ts). */
  async build(house: House, readFile: ReadFile, ha?: { text: string; now: string }): Promise<Pair> {
    this.started++;
    this.readFile = readFile;
    const w = this.start();
    if (w) {
      const id = ++this.id;
      try {
        return await new Promise<Pair>((resolve, reject) => {
          this.pending.set(id, { resolve, reject });
          w.postMessage({ type: 'pair', id, house, ...(ha ? { ha } : {}) } satisfies ToWorker);
        });
      } catch (e) {
        if (!(e as { workerFailed?: boolean }).workerFailed) throw e;
        console.warn(`${(e as Error).message}: building the render pair on the page instead`);
      }
    }
    const t0 = performance.now();
    const r = await build(house, { readFile, lenient: true });
    const twin = JSON.parse(JSON.stringify(r.twin)) as Twin;
    const glb = writeHouseGlb(r);
    const extras = ha ? await haExtraFiles(house, HouseDocument.parse(ha.text).raw(), { readFile, now: ha.now, building: r.building }) : undefined;
    return { glb, twin, buildId: String(twin.build?.id ?? ''), ms: performance.now() - t0, engine: 'page', ...(extras ? { ha: extras } : {}) };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error('render closed'));
    this.pending.clear();
  }
}
