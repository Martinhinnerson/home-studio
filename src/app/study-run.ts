// Runs a study's sums (study-work.ts) in a build worker of its own, so that drawing goes on meanwhile, and ends it when
// it is no longer wanted. On the page only when no worker can start. As trace-run.ts.
import type { ToWorker } from './build-worker.ts';
import type { StudyAnswer, StudyAsk } from './study-work.ts';

type Answer<K> = Extract<StudyAnswer, { kind: K }>;
export interface StudyRun<K> { done: Promise<Answer<K>>; cancel: () => void }

/** A cancelled run never settles. */
export function runStudy<A extends StudyAsk>(ask: A, workerUrl = 'build-worker.js'): StudyRun<A['kind']> {
  let worker: Worker | null = null, cancelled = false;
  const end = () => { worker?.terminate(); worker = null; };
  const done = new Promise<Answer<A['kind']>>((resolve, reject) => {
    const onPage = () => void import('./study-work.ts').then(({ studyAnswer }) => { if (!cancelled) resolve(studyAnswer(ask) as Answer<A['kind']>); }).catch(reject);
    try { worker = new Worker(new URL(workerUrl, location.href), { type: 'module' }); } catch { onPage(); return; }
    worker.onerror = (e) => { e.preventDefault?.(); end(); if (!cancelled) onPage(); };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type !== 'studied' && m.type !== 'failed') return;
      end();
      if (cancelled) return;
      if (m.type === 'studied') resolve(m.result); else reject(new Error(m.error));
    };
    worker.postMessage({ type: 'study', id: 1, ask } satisfies ToWorker);
  });
  return { done, cancel: () => { cancelled = true; end(); } };
}
