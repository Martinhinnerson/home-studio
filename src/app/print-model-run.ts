// An STL or 3MF file (#990) made into the .glb the house keeps, beside the page: in a build worker of its own (build-worker.ts,
// message 'print-model'), ended when done or no longer wanted. On the page only when no worker can start. Fetched
// with import() when such a file is chosen.
import { convertPrintModel, MAX_TRIANGLES, PrintModelError, type Converted, type PrintKind } from '../io/print-model.ts';
import type { OwnModel } from './own-model.ts';
import { modelTitle } from './own-model.ts';
import type { FromWorkerPrintModel, ToWorker } from './build-worker.ts';
import { lang, t } from './i18n.ts';

/** The model as a .glb. Rejects, in the editor's language, when the file cannot be used. An ended run never settles. */
export function readPrintModel(kind: PrintKind, fileName: string, bytes: Uint8Array, workerUrl = 'build-worker.js'): { done: Promise<OwnModel>; cancel: () => void } {
  let worker: Worker | null = null, cancelled = false;
  const stop = () => { worker?.terminate(); worker = null; };
  const made = new Promise<Converted>((resolve, reject) => {
    const onPage = () => setTimeout(() => { if (!cancelled) convertPrintModel(kind, bytes).then(resolve, reject); }, 30);
    try { worker = new Worker(new URL(workerUrl, location.href), { type: 'module' }); } catch { onPage(); return; }
    worker.onerror = (e) => { e.preventDefault?.(); stop(); if (!cancelled) onPage(); };
    worker.onmessage = (e: MessageEvent<FromWorkerPrintModel>) => {
      const m = e.data;
      stop();
      if (m.type === 'print-modelled') resolve(m.result);
      else reject(m.problem ? new PrintModelError(m.problem, m.more) : new Error(m.error));
    };
    worker.postMessage({ type: 'print-model', id: 1, kind, bytes } satisfies ToWorker);
  });
  return { done: made.then((c) => ownModel(fileName, c), (e) => { throw new Error(printProblem(fileName, e)); }), cancel: () => { cancelled = true; stop(); } };
}

export function ownModel(fileName: string, c: Converted): OwnModel {
  return { name: modelTitle(fileName), fileName: fileName.replace(/(\.[^.]*)?$/, '.glb'), bytes: c.glb, extent: c.extent, unit: c.unit, unitKnown: c.unitKnown, textures: c.textures, triangles: c.triangles, ...(c.paint ? { paint: c.paint } : {}) };
}

/** What a person is told about a file that cannot be used. */
export function printProblem(file: string, e: unknown): string {
  if (!(e instanceof PrintModelError)) return t('{file} could not be read: {why}', { file, why: (e as Error).message });
  const n = (v: number) => v.toLocaleString(lang === 'sv' ? 'sv-SE' : 'en-GB');
  switch (e.problem) {
    case 'empty': return t('{file} has nothing to draw in it.', { file });
    case 'triangles': return t('{file} is too detailed: {n} triangles, and at most {max} fit. Simplify it and export it again.', { file, n: n(e.more.n ?? 0), max: n(MAX_TRIANGLES) });
    case 'unpacked': return t('{file} is too big when it is unpacked. Simplify it and export it again.', { file });
    case 'zip': return t('{file} is not a 3MF model. Export the model as 3MF and try again.', { file });
    case 'nested': return t('{file} has too many parts inside each other to be read. Join its parts and export it again.', { file });
    case 'needs': return t('{file} uses an addition to 3MF that cannot be read yet ({what}). Export it without it, or as STL.', { file, what: e.more.what ?? '' });
    default: return t('{file} is damaged or not complete. Export it again and try once more.', { file });
  }
}
