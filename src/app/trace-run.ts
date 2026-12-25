// Reading and tracing an underlay's picture (#590) without holding up the page: the browser reduces the picture to at
// most TRACE_MAX_SIDE pixels, and the tracing runs in a build worker of its own (build-worker.ts, message 'trace'),
// ended when it is no longer wanted. On the page only when no worker can start.
import { TRACE_MAX_MPP, TRACE_MAX_SIDE, tracePlan, type PlanTrace, type Raster } from '../core/trace-plan.ts';
import { greyOf, tracedPart, tracedScale, type TracedPicture } from '../core/trace-suggest.ts';
import type { Underlay } from '../core/spec.ts';
import type { ToWorker } from './build-worker.ts';
import { showLength } from '../core/display-units.ts';
import { t } from './i18n.ts';

export interface Traced { trace: PlanTrace; picture: TracedPicture; engine: 'worker' | 'page' }
export interface TraceRun { done: Promise<Traced>; cancel: () => void }

/** Traces the kept part of `u`'s picture, at the scale it is set to. A cancelled run never settles. */
export function runTrace(u: Underlay, url: string, workerUrl = 'build-worker.js'): TraceRun {
  let worker: Worker | null = null, cancelled = false;
  const cancel = () => { cancelled = true; worker?.terminate(); worker = null; };
  const never = new Promise<never>(() => {});
  const done = read(u, url).then(({ raster, picture }) => {
    if (cancelled) return never;
    const mpp = tracedScale(u, picture);
    if (mpp > TRACE_MAX_MPP) throw new Error(t('The picture is too coarse to trace: one pixel is {size} at this scale. Check the scale, crop to the house, or use a larger picture.', { size: showLength(mpp) }));
    return new Promise<Traced>((resolve, reject) => {
      const onPage = () => setTimeout(() => {
        if (cancelled) return;
        try { resolve({ trace: tracePlan(raster, mpp), picture, engine: 'page' }); } catch (e) { reject(e); }
      }, 30);
      try { worker = new Worker(new URL(workerUrl, location.href), { type: 'module' }); } catch { onPage(); return; }
      worker.onerror = (e) => { e.preventDefault?.(); worker?.terminate(); worker = null; onPage(); };
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type !== 'traced' && m.type !== 'failed') return;
        worker?.terminate(); worker = null;
        if (cancelled) return;
        if (m.type === 'traced') resolve({ trace: m.result, picture, engine: 'worker' }); else reject(new Error(m.error));
      };
      worker.postMessage({ type: 'trace', id: 1, raster, mpp } satisfies ToWorker);
    });
  });
  return { done, cancel };
}

async function read(u: Underlay, url: string): Promise<{ raster: Raster; picture: TracedPicture }> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = img.naturalWidth, h = img.naturalHeight, part = tracedPart(w, h, u.crop);
  // from the file itself the browser decodes and reduces beside the page; from the shown picture it would stop it
  const file: Blob | HTMLImageElement = await fetch(url).then((r) => r.blob()).catch(() => img);
  const small = await createImageBitmap(file, part.x, part.y, part.w, part.h, { resizeWidth: part.width, resizeHeight: part.height, resizeQuality: 'medium' });
  const canvas = document.createElement('canvas');
  canvas.width = part.width; canvas.height = part.height;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g || Math.max(part.width, part.height) > TRACE_MAX_SIDE) throw new Error(t('Could not read that image.'));
  g.drawImage(small, 0, 0);
  small.close();
  const raster = greyOf(g.getImageData(0, 0, part.width, part.height).data, part.width, part.height);
  return { raster, picture: { width: part.width, height: part.height, aspect: h / w, ...(u.crop ? { crop: u.crop } : {}) } };
}
