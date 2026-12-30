// The searches of "Does it fit?" off the main thread: an island's place (#462) and layouts that reuse a room's furniture
// (#394) or furnish it anew (#977), a second or more in a furnished room. Each uses a build worker of its own (build-worker.ts, messages 'island'
// 'layouts' and 'furnish'), ended when a newer search replaces it or the panel closes. On the page only when no worker can start.
import { checkIsland, type IslandOptions, type IslandResult } from '../core/feasibility.ts';
import { suggestLayouts, type LayoutOptions, type LayoutResult } from '../core/layout-suggest.ts';
import type { FurnishOptions, FurnishResult } from '../core/furnish/plan.ts';
import type { ToWorker } from './build-worker.ts';

export interface Search<R = IslandResult> { done: Promise<{ result: R; engine: 'worker' | 'page' }>; cancel: () => void }

export const searchIsland = (source: string, options: IslandOptions, workerUrl?: string): Search =>
  inWorker({ type: 'island', id: 1, source, options }, 'islanded', () => checkIsland(source, options), workerUrl);
export const searchLayouts = (source: string, options: LayoutOptions, workerUrl?: string): Search<LayoutResult> =>
  inWorker({ type: 'layouts', id: 1, source, options }, 'laid-out', () => suggestLayouts(source, options), workerUrl);

/** Layouts with a home style's furniture (#977). */
export const searchFurnish = (source: string, options: FurnishOptions, workerUrl?: string): Search<FurnishResult> =>
  inWorker({ type: 'furnish', id: 1, source, options }, 'furnished', async () => (await import('../core/furnish/plan.ts')).planFurnish(source, options), workerUrl);

function inWorker<R>(ask: ToWorker, answer: string, here: () => R | Promise<R>, workerUrl = 'build-worker.js'): Search<R> {
  let worker: Worker | null = null, cancelled = false;
  const cancel = () => { cancelled = true; worker?.terminate(); worker = null; };
  const done = new Promise<{ result: R; engine: 'worker' | 'page' }>((resolve, reject) => {
    // a turn of the event loop first, so "Searching…" is on screen even when the page has to do the work
    const onPage = () => setTimeout(() => {
      if (cancelled) return;
      Promise.resolve().then(here).then((result) => resolve({ result, engine: 'page' }), reject);
    }, 30);
    try {
      worker = new Worker(new URL(workerUrl, location.href), { type: 'module' });
    } catch { onPage(); return; }
    worker.onerror = (e) => { e.preventDefault?.(); worker?.terminate(); worker = null; onPage(); };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type !== answer && m.type !== 'failed') return;
      cancel();
      if (m.type === answer) resolve({ result: m.result, engine: 'worker' });
      else reject(new Error(m.error));
    };
    worker.postMessage(ask);
  });
  return { done, cancel };
}
