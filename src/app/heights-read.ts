// A height file, read and cut to the plot off the main thread (#385): a square kilometre is a million heights. The
// file stays in a build worker of its own (build-worker.ts, messages 'heights' and 'heights-cut') until close(), so
// the unit or the survey points can change without reading it again. On the page only when no worker can start.
import type { Rect } from '../core/spec.ts';
import { readHeights, summaryOf, type HeightFile, type HeightSummary } from '../io/heights-file.ts';
import { cutHeights, type HeightCut, type Place } from '../io/heights-place.ts';
import { HeightFileError } from '../io/terrain-grid.ts';
import type { FromWorkerHeights, ToWorker } from './build-worker.ts';

export class HeightSession {
  private worker: Worker | null = null;
  private file: Promise<HeightFile> | null = null;      // only when the page reads it itself
  private asked = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private id = 0;
  closed = false;
  engine: 'worker' | 'page' = 'worker';

  constructor(private name: string, private bytes: Uint8Array | null, private workerUrl = 'build-worker.js') {}

  read(): Promise<HeightSummary> {
    const bytes = this.bytes!;
    this.bytes = null;
    const here = () => { this.engine = 'page'; this.file = readHeights(this.name, bytes); return this.file.then(summaryOf); };
    try { this.worker = new Worker(new URL(this.workerUrl, location.href), { type: 'module' }); } catch { return here(); }
    this.worker.onmessage = (e: MessageEvent<FromWorkerHeights>) => {
      const m = e.data, wait = this.asked.get(m.id);
      if (!wait) return;
      this.asked.delete(m.id);
      if (m.type === 'heights-failed') wait.reject(m.kind ? new HeightFileError(m.kind, m.error) : new Error(m.error)); else wait.resolve(m.result);
    };
    // the bytes are copied, not moved: if the worker cannot start, the page still has them
    const read = this.ask<HeightSummary>({ type: 'heights', id: ++this.id, name: this.name, bytes });
    let started = false;
    this.worker.onerror = (e) => {
      e.preventDefault?.();
      this.worker?.terminate();
      this.worker = null;
      const waiting = [...this.asked.values()];
      this.asked.clear();
      if (started) for (const w of waiting) w.reject(new Error(e.message)); else for (const w of waiting) here().then(w.resolve, w.reject);
    };
    return read.finally(() => { started = true; });
  }

  cut(place: Place, plot: Rect, footprint: Rect, step?: number): Promise<HeightCut> {
    if (this.file) return this.file.then((f) => cutHeights(f, place, plot, footprint, step));
    return this.ask({ type: 'heights-cut', id: ++this.id, place, plot, footprint, step });
  }

  private ask<T>(m: ToWorker & { id: number }): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.worker) return reject(new Error('closed'));
      this.asked.set(m.id, { resolve, reject });
      this.worker.postMessage(m);
    });
  }

  close(): void { this.closed = true; this.worker?.terminate(); this.worker = null; this.file = null; this.asked.clear(); }
}
