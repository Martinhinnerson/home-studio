// The island search (#462) off the main thread: seconds on a furnished room. It uses a build worker of its own
// (build-worker.ts, message 'island'), ended when a newer search replaces it or the panel closes. On the page only
// when no worker can start.
import { checkIsland, type IslandOptions, type IslandResult } from '../core/feasibility.ts';
import type { ToWorker } from './build-worker.ts';

export interface Search { done: Promise<{ result: IslandResult; engine: 'worker' | 'page' }>; cancel: () => void }

export function searchIsland(source: string, options: IslandOptions, workerUrl = 'build-worker.js'): Search {
  let worker: Worker | null = null, cancelled = false;
  const cancel = () => { cancelled = true; worker?.terminate(); worker = null; };
  const done = new Promise<{ result: IslandResult; engine: 'worker' | 'page' }>((resolve, reject) => {
    // a turn of the event loop first, so "Searching…" is on screen even when the page has to do the work
    const onPage = () => setTimeout(() => {
      if (cancelled) return;
      try { resolve({ result: checkIsland(source, options), engine: 'page' }); } catch (e) { reject(e); }
    }, 30);
    try {
      worker = new Worker(new URL(workerUrl, location.href), { type: 'module' });
    } catch { onPage(); return; }
    worker.onerror = (e) => { e.preventDefault?.(); worker?.terminate(); worker = null; onPage(); };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type !== 'islanded' && m.type !== 'failed') return;
      cancel();
      if (m.type === 'islanded') resolve({ result: m.result, engine: 'worker' });
      else reject(new Error(m.error));
    };
    worker.postMessage({ type: 'island', id: 1, source, options } satisfies ToWorker);
  });
  return { done, cancel };
}
