// Building the model for the editor: build() (src/build.ts) in a Web Worker (build-worker.ts), so
// the page stays responsive while a house builds; on the page's own thread when there is no worker
// (the worker script isn't served, or the browser has none). Either way the result is the floor
// roots with a hash each, and the model only for the roots that changed since the last build (wire.ts).

import { build } from '../build.ts';
import type { House } from '../core/spec.ts';
import type { ReadFile } from '../io/contracts.ts';
import type { FromWorker, ToWorker } from './build-worker.ts';
import { modelFiles, readAhead } from './models-ahead.ts';
import { wireRoots, type WireMemo, type WireRoot } from './wire.ts';
import { BuildKeep } from '../geom/keep.ts';

export interface Built {
  roots: WireRoot[];
  engine: 'worker' | 'page';
  ms: number;                       // the build, as the builder timed it
  triangles: number;
}

type Pending = { resolve: (b: Built) => void; reject: (e: Error) => void };

export class ModelBuilder {
  private worker: Worker | null = null;
  private failed = false;           // the worker could not start: build on the page
  private pending = new Map<number, Pending>();
  private id = 0;
  private readFile: ReadFile | null = null;
  private opening = true;           // the next build reads its house's files for the first time
  private left = new Set<string>();             // of those, the ones the worker has not had yet
  /** The worker has every file it asks the page for: from here on it builds whether the page is busy or not. */
  onHanded: (() => void) | null = null;
  private sent = new Map<string, string>();    // the page's own builds: the hashes sent last
  private parts = new Map<string, string[]>();
  private keep = new BuildKeep();              // the page's own builds: what one takes from the one before (#784)
  private memo: WireMemo = new WeakMap();

  constructor(private workerUrl: string | null = 'build-worker.js') {}

  private start(): Worker | null {
    if (this.worker || this.failed) return this.worker;
    if (!this.workerUrl || typeof Worker === 'undefined') { this.failed = true; return null; }
    try {
      const w = new Worker(new URL(this.workerUrl, location.href), { type: 'module' });
      w.onmessage = (e: MessageEvent<FromWorker>) => this.message(w, e.data);
      w.onerror = (e) => {
        e.preventDefault?.();
        this.stopWorker(new Error(`the build worker stopped: ${e.message || 'it could not be loaded'}`));
      };
      this.worker = w;
    } catch {
      this.failed = true;
    }
    return this.worker;
  }

  private stopWorker(err: Error): void {
    this.worker?.terminate();
    this.worker = null;
    this.failed = true;
    for (const p of this.pending.values()) p.reject(Object.assign(err, { workerFailed: true }));
    this.pending.clear();
  }

  private message(w: Worker, m: FromWorker): void {
    if (m.type === 'read') {
      const reply = (msg: ToWorker, t: Transferable[] = []) => w.postMessage(msg, t);
      const rf = this.readFile ?? (async (p: string) => { throw new Error(`no file ${p}`); });
      rf(m.path).then(
        // a copy is handed over: an archive's source gives the same bytes again (export, Save as project)
        (data) => { const copy = new Uint8Array(data); reply({ type: 'file', rid: m.rid, data: copy }, [copy.buffer]); },
        (e) => reply({ type: 'file', rid: m.rid, error: (e as Error).message }),
      ).then(() => { if (this.left.delete(m.path) && !this.left.size) this.onHanded?.(); });
      return;
    }
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    if (m.type === 'built') p.resolve({ roots: m.roots, engine: 'worker', ms: m.ms, triangles: m.triangles });
    else p.reject(new Error(m.error));
  }

  /** Load the worker's script before there is a house to build, so that the first build does not wait for it (#787). */
  warm(): void { this.start(); }

  /** Build the house. Rejects with the builder's error when the house can't be built. */
  async build(house: House, readFile: ReadFile): Promise<Built> {
    if (this.opening) {
      this.opening = false;
      const files = modelFiles(house);
      this.left = new Set(files);
      readFile = readAhead(readFile, files);
    }
    this.readFile = readFile;
    const w = this.start();
    if (w) {
      const id = ++this.id;
      try {
        return await new Promise<Built>((resolve, reject) => {
          this.pending.set(id, { resolve, reject });
          w.postMessage({ type: 'build', id, house } satisfies ToWorker);
        });
      } catch (e) {
        if (!(e as { workerFailed?: boolean }).workerFailed) throw e;
        console.warn(`${(e as Error).message}: building on the page instead`);
        this.sent.clear();
        this.parts.clear();
      }
    }
    const t0 = performance.now();
    const r = await build(house, { readFile, lenient: true, keep: this.keep, modelOnly: true, planned: true });
    return { roots: wireRoots(r.nodes, this.sent, this.parts, this.memo), engine: 'page', ms: performance.now() - t0, triangles: r.stats.triangles };
  }

  /** Forget what was sent: the next build sends every root (a new house, or the view lost track), or only the roots
   *  `keys` (a build that was not shown). */
  reset(keys?: string[]): void {
    if (keys) for (const k of keys) { this.sent.delete(k); this.parts.delete(k); } else { this.sent.clear(); this.parts.clear(); }
    this.worker?.postMessage({ type: 'reset', ...(keys ? { keys } : {}) } satisfies ToWorker);
  }

  /** The house's files are others now (another house, or its new folder). */
  newFiles(): void {
    this.keep = new BuildKeep();
    this.memo = new WeakMap();
    this.opening = true;
    this.worker?.postMessage({ type: 'files' } satisfies ToWorker);
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
