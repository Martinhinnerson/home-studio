// The editor's "Export drawing" (File menu): a measured floor plan or site plan on an A4/A3 sheet
// (src/export/drawing.ts), downloaded as SVG, PNG (the SVG drawn on a canvas) or a vector PDF
// (src/export/pdf.ts). The sheet is in real millimetres: print it at 100 %.

import type { House } from '../core/spec.ts';
import { drawingSvg, type Drawing, type DrawingOptions } from '../export/drawing.ts';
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

export function drawingDialog(house: House, floor: string) {
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-dialog';
  dialog.innerHTML = `<form><h2>Export drawing</h2>
    <label>Plan<select name="plan"></select></label>
    <label>Paper<select name="paper"><option>A3</option><option>A4</option></select></label>
    <label>Scale<select name="ratio"><option value="">Best fit</option>${[50,100,200,500].map(n => '<option value="'+n+'">1:'+n+'</option>').join('')}</select></label>
    <label>Format<select name="format"><option>PDF</option><option>SVG</option><option>PNG</option></select></label>
    <p>Print at 100% for accurate measurements.</p><p role="alert"></p>
    <button type="button">Cancel</button> <button type="submit" class="on">Download</button></form>`;
  const [plan, paper, ratio, format] = dialog.querySelectorAll('select');
  for (const f of house.floors) plan.add(new Option(f.name || f.id, f.id));
  plan.add(new Option('Site plan', 'site'));
  plan.value = floor;
  const [cancel, submit] = dialog.querySelectorAll('button');
  cancel.onclick = () => dialog.close();
  dialog.querySelector('form')!.onsubmit = async ev => {
    ev.preventDefault();
    submit.disabled = true;
    try {
      await downloadDrawing(house, { floor: plan.value, sheet: paper.value as 'A3'|'A4',
        scale: ratio.value ? Number(ratio.value) as DrawingOptions['scale'] : undefined,
        format: format.value.toLowerCase() as DrawingFormat });
      dialog.close();
    } catch (e) { dialog.querySelector('[role=alert]')!.textContent = (e as Error).message; }
    finally { submit.disabled = false; }
  };
  dialog.onkeydown = ev => ev.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
