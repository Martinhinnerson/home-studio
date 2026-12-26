// Building the GLB or IFC file for File > Export for other programs (#716) without holding up the page: in a build
// worker of its own (build-worker.ts, message 'model-file'), ended when done or no longer wanted. On the page only
// when no worker can start.
import type { House } from '../core/spec.ts';
import type { ModelFormat } from '../export/model-file.ts';
import type { ReadFile } from '../io/contracts.ts';
import type { ToWorker } from './build-worker.ts';

export interface ModelRun { done: Promise<{ bytes: Uint8Array; engine: 'worker' | 'page' }>; cancel: () => void }

/** A cancelled run never settles. */
export function runModelFile(house: House, format: ModelFormat, readFile: ReadFile, haNames = false, workerUrl = 'build-worker.js'): ModelRun {
  let worker: Worker | null = null, cancelled = false;
  const stop = () => { worker?.terminate(); worker = null; };
  const done = new Promise<{ bytes: Uint8Array; engine: 'worker' | 'page' }>((resolve, reject) => {
    const onPage = () => setTimeout(async () => {      // after the page has drawn that it is working
      if (cancelled) return;
      try {
        const bytes = await (await import('../export/model-file.ts')).houseModelFile(house, format, { readFile, haNames });
        if (!cancelled) resolve({ bytes, engine: 'page' });
      } catch (e) { if (!cancelled) reject(e); }
    }, 30);
    let w: Worker;
    try { w = worker = new Worker(new URL(workerUrl, location.href), { type: 'module' }); } catch { onPage(); return; }
    w.onerror = (e) => { e.preventDefault?.(); if (cancelled) return; stop(); onPage(); };
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'read') {
        const answer = (msg: ToWorker, move: Transferable[] = []) => { if (worker === w) w.postMessage(msg, move); };
        readFile(m.path).then(
          // a copy is handed over: an archive's source gives the same bytes again
          (data) => { const copy = new Uint8Array(data); answer({ type: 'file', rid: m.rid, data: copy }, [copy.buffer]); },
          (err) => answer({ type: 'file', rid: m.rid, error: (err as Error).message }));
      } else if (m.type === 'model-filed') { stop(); resolve({ bytes: m.bytes, engine: 'worker' }); }
      else if (m.type === 'failed') { stop(); reject(new Error(m.error)); }
    };
    w.postMessage({ type: 'model-file', id: 1, house, format, haNames } satisfies ToWorker);
  });
  return { done, cancel: () => { cancelled = true; stop(); } };
}
