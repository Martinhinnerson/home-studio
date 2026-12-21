// The editor's "Export drawing" (File menu): a measured floor plan or site plan on an A4/A3 sheet
// (src/export/drawing.ts), downloaded as SVG, PNG (the SVG drawn on a canvas) or a vector PDF
// (src/export/pdf.ts). The sheet is in real millimetres: print it at 100 %.

import type { House } from '../core/spec.ts';
import { DEFAULT_LAYERS, drawingSvg, measurementCsv, measurementList, type Drawing, type DrawingLayer, type DrawingOptions, type Units } from '../export/drawing.ts';
import { svgToPdf } from '../export/pdf.ts';

export type DrawingFormat = 'svg' | 'png' | 'pdf';
export interface DrawingExportOptions extends DrawingOptions {
  format?: DrawingFormat;   // default pdf
  dpi?: number;             // PNG resolution (default 200; kept under 16 megapixels)
}
export { DrawingFitError } from '../export/drawing.ts';

/** The file for a drawing, without saving it. Throws DrawingFitError when the chosen scale does not fit
 *  (its message names the smallest scale that does; `fitsAt` has it). */
export async function drawingFile(house: House, opts: DrawingExportOptions = {}): Promise<{ drawing: Drawing; name: string; blob: Blob }> {
  const format = opts.format ?? 'pdf';
  const d = drawingSvg(house, opts);
  const name = `${d.fileName}.${format}`;
  if (format === 'svg') return { drawing: d, name, blob: new Blob([d.svg], { type: 'image/svg+xml' }) };
  if (format === 'pdf') return { drawing: d, name, blob: new Blob([svgToPdf(d.svg, { title: `${d.title} · ${d.floorName} · 1:${d.scale}` }) as BlobPart], { type: 'application/pdf' }) };
  let dpi = opts.dpi ?? 200;
  const mp = (d.width / 25.4) * (d.height / 25.4);
  dpi = Math.min(dpi, Math.sqrt(16e6 / mp));
  const w = Math.round(d.width / 25.4 * dpi), h = Math.round(d.height / 25.4 * dpi);
  const url = URL.createObjectURL(new Blob([d.svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, fail) => { img.onload = () => ok(); img.onerror = () => fail(Error('could not draw the sheet')); img.src = url; });
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob>((ok, fail) => c.toBlob((b) => b ? ok(b) : fail(Error('could not encode the PNG')), 'image/png'));
    return { drawing: d, name, blob };
  } finally { URL.revokeObjectURL(url); }
}

/** Build the drawing and download it. Returns what was drawn (scale, sheet, orientation, file name). */
export async function downloadDrawing(house: House, opts: DrawingExportOptions = {}): Promise<{ drawing: Drawing; name: string }> {
  const { drawing, name, blob } = await drawingFile(house, opts);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return { drawing, name };
}

const LAYER_LABELS: [DrawingLayer, string][] = [
  ['furniture', 'Furniture'], ['rooms', 'Room fills'], ['walls', 'Walls, doors and windows'], ['labels', 'Room names'], ['areas', 'Room areas'],
  ['dims', 'Outer dimensions'], ['openings', 'Opening widths'], ['codes', 'Door and window codes'], ['grid', 'Grid (1 m)'],
  ['north', 'North arrow'], ['scalebar', 'Scale bar'],
];
const KEY = 'home-studio.drawing-export';

/** The measurement list (CSV) for a floor, or all floors, as a download. */
export function downloadMeasurements(house: House, floor?: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([measurementCsv(measurementList(house, floor))], { type: 'text/csv' }));
  a.download = `${(house.name || 'house').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-measurements.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function drawingDialog(house: House, floor: string) {
  let saved: Record<string, unknown> = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { /* none saved */ }
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-dialog drawing-dialog';
  dialog.innerHTML = `<form><h2>Export drawing</h2>
    <div style="display:flex;gap:24px;align-items:flex-start;flex-wrap:wrap">
    <div style="min-width:17em">
    <label>Plan<select name="plan"></select></label>
    <label>Paper<select name="paper"><option>A3</option><option>A4</option></select></label>
    <label>Orientation<select name="orientation"><option value="">Automatic</option><option value="landscape">Landscape</option><option value="portrait">Portrait</option></select></label>
    <label>Scale<select name="ratio"><option value="">Best fit</option>${[50,100,200,500].map(n => '<option value="'+n+'">1:'+n+'</option>').join('')}</select></label>
    <label>Dimensions in<select name="units"><option value="mm">mm</option><option value="m">m</option></select></label>
    <label>Title<input name="title" placeholder="House name"></label>
    <label>Note<input name="note" placeholder="Shown in the title block"></label>
    <label><span>Level and height in the title block</span><input type="checkbox" name="levels"></label>
    <fieldset style="border:1px solid var(--line);border-radius:8px;margin:8px 0"><legend>Show</legend>
    ${LAYER_LABELS.map(([l, t]) => `<label><span>${t}</span><input type="checkbox" data-layer="${l}"></label>`).join('')}</fieldset>
    <label>Format<select name="format"><option>PDF</option><option>SVG</option><option>PNG</option></select></label>
    </div>
    <div style="flex:1 1 22em;min-width:16em"><img alt="Preview of the drawing" class="drawing-preview" style="width:100%;max-height:60vh;object-fit:contain;border:1px solid var(--line);background:#fff"><p class="drawing-info"></p></div></div>
    <p>Print at 100% for accurate measurements.</p><p role="alert"></p>
    <button type="button" data-cancel>Cancel</button> <button type="button" data-list>Measurement list (CSV)</button> <button type="submit" class="on">Download</button></form>`;
  const q = <T extends Element>(sel: string) => dialog.querySelector<T>(sel)!;
  const field = (n: string) => q<HTMLSelectElement | HTMLInputElement>(`[name=${n}]`);
  const boxes = [...dialog.querySelectorAll<HTMLInputElement>('[data-layer]')];
  const plan = field('plan') as HTMLSelectElement;
  for (const f of house.floors) plan.add(new Option(f.name || f.id, f.id));
  plan.add(new Option('Site plan', 'site'));
  plan.value = floor;
  const on = new Set<DrawingLayer>((saved.layers as DrawingLayer[] | undefined) ?? DEFAULT_LAYERS);
  for (const b of boxes) b.checked = on.has(b.dataset.layer as DrawingLayer);
  for (const n of ['paper', 'orientation', 'ratio', 'units', 'format', 'title', 'note']) if (typeof saved[n] === 'string') field(n).value = saved[n] as string;
  (field('levels') as HTMLInputElement).checked = !!saved.levels;

  const options = (): DrawingExportOptions => {
    const v = (n: string) => field(n).value;
    return { floor: plan.value, sheet: v('paper') as 'A3' | 'A4', orientation: (v('orientation') || undefined) as DrawingOptions['orientation'],
      scale: v('ratio') ? Number(v('ratio')) as DrawingOptions['scale'] : undefined, units: v('units') as Units,
      title: v('title') || undefined, note: v('note') || undefined, levels: (field('levels') as HTMLInputElement).checked,
      layers: boxes.filter((b) => b.checked).map((b) => b.dataset.layer as DrawingLayer), format: v('format').toLowerCase() as DrawingFormat };
  };
  const alert = q('[role=alert]'), img = q<HTMLImageElement>('.drawing-preview'), info = q('.drawing-info'), submit = q<HTMLButtonElement>('[type=submit]');
  let url = '';
  const preview = () => {          // the live preview: the same SVG that is downloaded
    const o = options();
    try { localStorage.setItem(KEY, JSON.stringify({ ...o, floor: undefined, ratio: field('ratio').value, paper: o.sheet, orientation: field('orientation').value, format: field('format').value })); } catch { /* private mode */ }
    try {
      const d = drawingSvg(house, o);
      if (url) URL.revokeObjectURL(url);
      img.src = url = URL.createObjectURL(new Blob([d.svg], { type: 'image/svg+xml' }));
      info.textContent = `${d.sheet} ${d.orientation}, 1:${d.scale}`;
      alert.textContent = '';
      submit.disabled = false;
    } catch (e) { alert.textContent = (e as Error).message; info.textContent = ''; submit.disabled = true; }
  };
  dialog.addEventListener('input', preview);
  dialog.addEventListener('change', preview);
  q('[data-cancel]').addEventListener('click', () => dialog.close());
  q('[data-list]').addEventListener('click', () => downloadMeasurements(house, plan.value));
  dialog.querySelector('form')!.onsubmit = async ev => {
    ev.preventDefault();
    submit.disabled = true;
    try {
      await downloadDrawing(house, options());
      dialog.close();
    } catch (e) { alert.textContent = (e as Error).message; }
    finally { submit.disabled = false; }
  };
  dialog.onkeydown = ev => ev.stopPropagation();
  dialog.onclose = () => { if (url) URL.revokeObjectURL(url); dialog.remove(); };
  document.body.append(dialog);
  preview();
  dialog.showModal();
}
