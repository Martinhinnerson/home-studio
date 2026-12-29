// The editor's "Export drawing" (File menu): a measured floor plan or site plan on an A4/A3 sheet
// (src/export/drawing.ts), downloaded as SVG, PNG (the SVG drawn on a canvas) or a vector PDF
// (src/export/pdf.ts). The sheet is in real millimetres: print it at 100 %.

import { imperial } from '../core/display-units.ts';
import type { House } from '../core/spec.ts';
import { DrawingFitError, drawingSvg, measurementCsv, measurementList, scaleLabel, type Drawing, type DrawingLayer, type DrawingOptions, type Units } from '../export/drawing.ts';
import { facadeSvg, type FacadeDrawing, type FacadeSide } from '../export/facade.ts';
import type { SheetLanguage } from '../export/sheet-words.ts';
import { writePdf } from '../export/pdf-write.ts';
import { addFacades, checkPlanned, chosenFacade } from './facade-options.ts';
import { missingLetters, pdfFonts } from './pdf-fonts.ts';
import { plannedChoice } from './planned-choice.ts';
import type { PlannedOption } from '../core/house-parts.ts';
import { presetOptions, PRESET_NAMES, type PresetName } from '../export/presets.ts';
import { presetPicker } from './drawing-picker.ts';
import { facadeFiles } from './facade-files.ts';
import { looseChoice } from './loose-choice.ts';
import type { Source } from './files.ts';
import type { FacadeModels } from '../export/facade-things.ts';
import { lang, t } from './i18n.ts';
import { swedishComing } from './lang/pack.ts';
import { wordsFor } from './swedish-file.ts';
import { languageSelect, sheetLanguage } from './sheet-names.ts';

export type DrawingFormat = 'svg' | 'png' | 'pdf';
export interface DrawingExportOptions extends DrawingOptions {
  format?: DrawingFormat;   // default pdf
  facade?: { side: FacadeSide; building: string | null } | null;   // a whole side of a building (#874) instead of `floor`
  models?: FacadeModels;    // for a facade: the model files of what stands outside (#907)
  loose?: boolean;          // and garden furniture and other loose things on it
  dpi?: number;             // PNG resolution (default 200; kept under 16 megapixels)
}
export { DrawingFitError } from '../export/drawing.ts';

function drawn(house: House, o: DrawingExportOptions): Drawing | FacadeDrawing {
  if (!o.facade) return drawingSvg(house, o);
  checkPlanned(house, o.facade.building, o.planned);
  return facadeSvg(house, o.facade.side, { ...o, building: o.facade.building });
}
const subject = (d: Drawing | FacadeDrawing) => ('floorName' in d ? d.floorName : d.name);

/** The file for a drawing, without saving it. Throws DrawingFitError when the chosen scale does not fit
 *  (its message names the smallest scale that does; `fitsAt` has it). */
export async function drawingFile(house: House, opts: DrawingExportOptions = {}): Promise<{ drawing: Drawing | FacadeDrawing; name: string; blob: Blob; missing?: string[] }> {
  const format = opts.format ?? 'pdf';
  const d = drawn(house, opts);
  const name = `${d.fileName}.${format}`;
  if (format === 'svg') return { drawing: d, name, blob: new Blob([d.svg], { type: 'image/svg+xml' }) };
  if (format === 'pdf') {
    const { bytes, missing } = await writePdf([d.svg], `${d.title} · ${subject(d)} · 1:${d.scale}`, pdfFonts);
    return { drawing: d, name, blob: new Blob([bytes as BlobPart], { type: 'application/pdf' }), missing };
  }
  let dpi = opts.dpi ?? 200;
  const mp = (d.width / 25.4) * (d.height / 25.4);
  dpi = Math.min(dpi, Math.sqrt(16e6 / mp));
  const w = Math.round(d.width / 25.4 * dpi), h = Math.round(d.height / 25.4 * dpi);
  const url = URL.createObjectURL(new Blob([d.svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, fail) => { img.onload = () => ok(); img.onerror = () => fail(Error(t('could not draw the sheet'))); img.src = url; });
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob>((ok, fail) => c.toBlob((b) => b ? ok(b) : fail(Error(t('could not encode the PNG'))), 'image/png'));
    return { drawing: d, name, blob };
  } finally { URL.revokeObjectURL(url); }
}

/** Build the drawing and download it. Returns what was drawn (scale, sheet, orientation, file name) and the letters
 *  a PDF could not write. */
export async function downloadDrawing(house: House, opts: DrawingExportOptions = {}): Promise<{ drawing: Drawing | FacadeDrawing; name: string; missing: string[] }> {
  const { drawing, name, blob, missing = [] } = await drawingFile(house, opts);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return { drawing, name, missing };
}

const KEY = 'home-studio.drawing-export';

/** Why the sheet cannot be drawn, in the editor's language. */
function tooLarge(e: unknown, paper: string): string {
  if (!(e instanceof DrawingFitError)) return (e as Error).message;
  return e.fitsAt ? t('The drawing does not fit {paper} at {want}. The largest scale that fits is {scale}.', { paper, want: scaleLabel(e.scale), scale: scaleLabel(e.fitsAt.scale) })
    : t('The drawing does not fit {paper} at any scale. Choose larger paper.', { paper });
}

/** The measurement list (CSV) for a floor, or all floors, as a download. */
export function downloadMeasurements(house: House, floor?: string, words: SheetLanguage & PlannedOption = {}) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([measurementCsv(measurementList(house, floor, words), words)], { type: 'text/csv' }));
  a.download = `${(house.name || 'house').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-measurements.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** `raw` is the house file's data: its own `language` counts before the editor's. */
export function drawingDialog(house: House, floor: string, raw?: { language?: unknown }, source?: Source | null) {
  let saved: Record<string, unknown> = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { /* none saved */ }
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-dialog drawing-dialog';
  dialog.setAttribute('aria-labelledby', 'drawing-export-title');      // a screen reader says which dialog opened (#729)
  dialog.innerHTML = `<form><h2 id="drawing-export-title">${t('Export drawing')}</h2>
    <div style="display:flex;gap:24px;align-items:flex-start;flex-wrap:wrap">
    <div style="min-width:17em">
    <label>${t('Plan')}<select name="plan"></select></label>
    <label>${t('Paper')}<select name="paper"><option>A4</option><option selected>A3</option><option>A2</option><option>A1</option></select></label>
    <label>${t('Orientation')}<select name="orientation"><option value="">${t('Automatic')}</option><option value="landscape">${t('Landscape')}</option><option value="portrait">${t('Portrait')}</option></select></label>
    <label>${t('Scale')}<select name="ratio"><option value="">${t('Best fit')}</option>${[50,100,200,500].map(n => '<option value="'+n+'">1:'+n+'</option>').join('')}</select></label>
    <label>${t('Dimensions in')}<select name="units"><option value="mm">mm</option><option value="m">m</option><option value="ft-in">${t('Feet and inches')}</option></select></label>
    <label data-language>${t('Language on the drawing')}</label>
    <label>${t('Title')}<input name="title" placeholder="${t('House name')}"></label>
    <label>${t('Note')}<input name="note" placeholder="${t('Shown in the title block')}"></label>
    <label><span>${t('“Check measurements on site” line')}</span><input type="checkbox" name="check" checked></label>
    <label><span>${t('Level and height in the title block')}</span><input type="checkbox" name="levels"></label>
    <div data-picker></div>
    <label>${t('Format')}<select name="format"><option>PDF</option><option>SVG</option><option>PNG</option></select></label>
    </div>
    <div style="flex:1 1 22em;min-width:16em"><img alt="${t('Preview of the drawing')}" class="drawing-preview" style="width:100%;max-height:60vh;object-fit:contain;border:1px solid var(--line);background:#fff"><p class="drawing-info"></p></div></div>
    <p>${t('Print at 100% for accurate measurements.')}</p><p role="alert"></p>
    <button type="button" data-cancel>${t('Cancel')}</button> <button type="button" data-list>${t('Measurement list (CSV)')}</button> <button type="submit" class="on">${t('Download')}</button></form>`;
  const q = <T extends Element>(sel: string) => dialog.querySelector<T>(sel)!;
  const field = (n: string) => q<HTMLSelectElement | HTMLInputElement>(`[name=${n}]`);
  const plan = field('plan') as HTMLSelectElement;
  for (const f of house.floors) plan.add(new Option(f.name || f.id, f.id));
  plan.add(new Option(t('Site plan'), 'site'));
  addFacades(plan, house);
  plan.value = floor;
  // what was saved before presets existed is the measured drawing with its ticks
  const wanted = PRESET_NAMES.includes(saved.preset as PresetName) ? saved.preset as PresetName : 'drawing';
  const picker = presetPicker({ preset: wanted, layers: saved.layers as DrawingLayer[] | undefined, onChange: () => preview() });
  q('[data-picker]').replaceWith(picker.el);
  if (imperial()) field('units').value = 'ft-in';                 // #474: the editor's units, until a choice was saved
  for (const n of ['paper', 'orientation', 'ratio', 'units', 'format', 'title', 'note']) if (typeof saved[n] === 'string') field(n).value = saved[n] as string;
  (field('levels') as HTMLInputElement).checked = !!saved.levels;
  const language = languageSelect(sheetLanguage(raw, lang).language);
  q('[data-language]').append(language);
  const words = () => sheetLanguage(raw, lang, language.value);
  const check = field('check') as HTMLInputElement;
  check.checked = saved.check !== false;
  const planned = plannedChoice(house, 'drawing-export');      // off each time (#843)
  field('format').closest('label')!.after(planned.row);
  const loose = looseChoice(house, saved.loose === true);
  check.closest('label')!.after(loose.row);

  const look = () => {
    const { preset, style, electrical } = presetOptions(picker.preset || 'drawing');
    return { preset, style, electrical: !!electrical && plan.value !== 'site' };
  };
  const files = facadeFiles(source);
  let models: FacadeModels | undefined, read: Promise<void> | undefined, readLoose = false;      // read when a facade is first asked for, and when its loose things are; it has boxes until then (#907)
  const options = (): DrawingExportOptions => {
    const v = (n: string) => field(n).value;
    return { floor: plan.value, facade: chosenFacade(house, plan.value), sheet: v('paper') as DrawingOptions['sheet'], orientation: (v('orientation') || undefined) as DrawingOptions['orientation'],
      scale: v('ratio') ? Number(v('ratio')) as DrawingOptions['scale'] : undefined, units: v('units') as Units,
      title: v('title') || undefined, note: v('note') || undefined, levels: (field('levels') as HTMLInputElement).checked,
      check: check.checked ? undefined : false, ...words(), planned: planned.on(), models, loose: loose.box.checked,
      ...look(), layers: picker.layers(), format: v('format').toLowerCase() as DrawingFormat };
  };
  const alert = q('[role=alert]'), img = q<HTMLImageElement>('.drawing-preview'), info = q('.drawing-info'), submit = q<HTMLButtonElement>('[type=submit]');
  let url = '';
  const preview = () => {          // the live preview: the same SVG that is downloaded
    const o = options();
    if (o.facade && (!read || (o.loose && !readLoose))) {
      readLoose = !!o.loose;
      const mine: Promise<void> = files(house, readLoose).then((m) => { if (read !== mine) return; models = m; if (dialog.isConnected) preview(); });
      read = mine;
    }
    loose.show(!!o.facade);
    if (o.language === 'sv') swedishComing(dialog, () => { if (dialog.isConnected) preview(); });      // names of things in it (#910)
    // a facade has no layers, no level of its own and no list of doors to measure
    picker.el.hidden = field('levels').closest('label')!.hidden = q<HTMLElement>('[data-list]').hidden = !!o.facade;
    check.disabled = !!o.note;                              // a note of one's own takes the line's place
    try { localStorage.setItem(KEY, JSON.stringify({ ...o, models: undefined, planned: undefined, language: undefined, check: check.checked, style: undefined, electrical: undefined, floor: undefined, facade: undefined, ratio: field('ratio').value, paper: o.sheet, orientation: field('orientation').value, format: field('format').value })); } catch { /* private mode */ }
    try {
      const d = drawn(house, o);
      if (url) URL.revokeObjectURL(url);
      img.src = url = URL.createObjectURL(new Blob([d.svg], { type: 'image/svg+xml' }));
      const size = { paper: d.sheet, scale: scaleLabel(d.scale) };
      info.textContent = d.orientation === 'landscape' ? t('{paper} landscape, {scale}', size) : t('{paper} portrait, {scale}', size);
      alert.textContent = '';
      submit.disabled = false;
    } catch (e) { alert.textContent = tooLarge(e, o.sheet!); info.textContent = ''; submit.disabled = true; }
  };
  dialog.addEventListener('input', preview);
  dialog.addEventListener('change', preview);
  q('[data-cancel]').addEventListener('click', () => dialog.close());
  q('[data-list]').addEventListener('click', () => void wordsFor(language.value)
    .then(() => downloadMeasurements(house, plan.value, { ...words(), planned: planned.on() })).catch((e) => { alert.textContent = (e as Error).message; }));
  dialog.querySelector('form')!.onsubmit = async ev => {
    ev.preventDefault();
    submit.disabled = true;
    try {
      await read;
      await wordsFor(language.value);
      const { missing } = await downloadDrawing(house, options());
      if (missing.length) alert.textContent = missingLetters(missing);
      else dialog.close();
    } catch (e) { alert.textContent = (e as Error).message; }
    finally { submit.disabled = false; }
  };
  dialog.onkeydown = ev => ev.stopPropagation();
  dialog.onclose = () => { if (url) URL.revokeObjectURL(url); dialog.remove(); };
  document.body.append(dialog);
  preview();
  dialog.showModal();
}
