// Reading a PDF in the page (#477), for the underlay: its pages, their paper size and their picture. pdf.js is
// fetched the first time a PDF is opened (pdfjs/, see pdfjs-server.ts), never at start. A PDF is untrusted: its
// scripts are never run (the sandbox that would is not shipped), XFA forms are off, nothing it names is fetched,
// no links or forms are made, and size and page count are limited.
import { PDF_MAX_BYTES, PDF_MAX_PAGES, pdfRasterScale } from '../core/underlay.ts';
import { t } from './i18n.ts';

/** A message meant for the person. */
export class PdfError extends Error {}

let library: Promise<any> | null = null;
const folder = () => new URL('pdfjs/', document.baseURI).href;

function load(): Promise<any> {
  return library ??= import(folder() + 'pdf.min.mjs').then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = folder() + 'pdf.worker.min.mjs';
    return pdfjs;
  }).catch(() => {
    library = null;
    if (navigator.onLine === false) throw new PdfError(t('You are offline, and the PDF reader has not been downloaded yet. Open a PDF once while online and it also works offline.'));
    throw new PdfError(t('The PDF reader could not be loaded. Reload the page and try again.'));
  });
}

/** Whether the bytes are a PDF, whatever the file is called. */
export const isPdf = (b: Uint8Array): boolean => new TextDecoder('latin1').decode(b.subarray(0, 1024)).includes('%PDF-');

const explain = (e: unknown): Error => {
  if (e instanceof PdfError || (e as Error)?.name === 'AbortError') return e as Error;
  if ((e as Error)?.name === 'PasswordException') return new PdfError(t('This PDF is protected with a password. Save a copy without one and choose that.'));
  return new PdfError(t('This PDF cannot be read: the file is damaged or incomplete.'));
};

/** `work`, or an AbortError as soon as the person cancels. */
function unless<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new DOMException('cancelled', 'AbortError'));
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

export interface PdfFile {
  pages: number;
  /** Paper width and height of a page as it is shown (its rotation applied), in points (1/72 inch). */
  size(page: number): Promise<[number, number]>;
  /** The page drawn on a white canvas; `scale` is pixels per point for its size. */
  draw(page: number, scale: (w: number, h: number) => number): Promise<HTMLCanvasElement>;
  close(): void;
}

export async function openPdf(bytes: Uint8Array, signal: AbortSignal): Promise<PdfFile> {
  if (bytes.length > PDF_MAX_BYTES) throw new PdfError(t('This PDF is too large ({size} MB, at most {max} MB). Save only the pages you need and choose that file.', { size: Math.ceil(bytes.length / 1048576), max: PDF_MAX_BYTES / 1048576 }));
  const pdfjs = await unless(signal, load());
  const task = pdfjs.getDocument({
    data: bytes.slice(),                       // pdf.js takes the buffer it is given
    cMapUrl: folder() + 'cmaps/', cMapPacked: true, standardFontDataUrl: folder() + 'standard_fonts/', wasmUrl: folder() + 'wasm/', iccUrl: folder() + 'iccs/',
    enableXfa: false, isEvalSupported: false, useSystemFonts: false, maxImageSize: 80_000_000, verbosity: 0,
  });
  const close = () => { void task.destroy().catch(() => {}); };
  signal.addEventListener('abort', close, { once: true });
  let doc: any;
  try { doc = await unless<any>(signal, task.promise); } catch (e) { close(); throw explain(e); }
  if (!(doc.numPages >= 1)) { close(); throw explain(null); }
  if (doc.numPages > PDF_MAX_PAGES) { close(); throw new PdfError(t('This PDF has {n} pages, at most {max} can be opened. Save only the pages you need and choose that file.', { n: doc.numPages, max: PDF_MAX_PAGES })); }

  const page = async (n: number) => {
    const p: any = await unless(signal, doc.getPage(n));
    const { width, height } = p.getViewport({ scale: 1 });
    if (!(width >= 1 && height >= 1 && width < 1e6 && height < 1e6)) throw new PdfError(t('This PDF page has a paper size that cannot be drawn.'));
    return { p, width, height };
  };
  return {
    pages: doc.numPages,
    close,
    async size(n) {
      try { const { width, height } = await page(n); return [width, height]; } catch (e) { throw explain(e); }
    },
    async draw(n, scale) {
      try {
        const { p, width, height } = await page(n), k = scale(width, height);
        const viewport = p.getViewport({ scale: k }), canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const render = p.render({ canvas, viewport, background: '#ffffff' });
        try { await unless(signal, render.promise); } catch (e) { render.cancel(); throw e; }
        return canvas;
      } catch (e) { throw explain(e); }
    },
  };
}

/** The picture kept beside the house: about 200 dpi, the longest side capped. */
export async function pagePng(pdf: PdfFile, page: number): Promise<Uint8Array> {
  const canvas = await pdf.draw(page, pdfRasterScale);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  canvas.width = canvas.height = 0;            // give the memory back now
  if (!blob) throw new PdfError(t('This PDF page is too large for the browser to draw.'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** The paper size of one page, for a scale the person states. */
export async function paperSize(bytes: Uint8Array, page: number): Promise<[number, number]> {
  const stop = new AbortController(), pdf = await openPdf(bytes, stop.signal);
  try {
    if (page > pdf.pages) throw new PdfError(t('The PDF has no page {n}.', { n: page }));
    return await pdf.size(page);
  } finally { pdf.close(); }
}
