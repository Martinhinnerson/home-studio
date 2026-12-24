// The editor's "Export drawing set" (File menu, #426): the current draft as one PDF, a page per floor
// (src/export/drawing-set.ts). Built in the page, so it needs no server and works in the static demo.

import type { House } from '../core/spec.ts';
import { drawingSet, type SetPage } from '../export/drawing-set.ts';
import { elevationFaces } from '../export/elevation.ts';
import { DrawingFitError, SCALES, type DrawingScale, type SheetSize } from '../export/drawing.ts';
import { downloadBytes } from './files.ts';
import { h } from './panel.ts';
import { t, tn } from './i18n.ts';

const KEY = 'home-studio.drawing-set';
interface Choice { paper?: SheetSize; scale?: DrawingScale; site?: boolean; schedules?: boolean; electrical?: boolean; sections?: boolean }

/** The house's name as a file name: only what file systems refuse is replaced. */
export const setFileName = (name: string): string => `${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[\s.]+|\s+$/g, '') || 'house'}-drawings.pdf`;

const pageName = (p: SetPage) => p.kind === 'site' ? t('Site plan') : p.name.replace(/ · Electrical$/, ` · ${t('Electrical plan')}`);

/** `draft` gives the house and its raw data as the document is now; it is asked again on every export. */
export function drawingSetDialog(draft: () => { house: House; raw: any }, done: (message: string) => void): void {
  let first: { house: House; raw: any };
  try { first = draft(); } catch (e) { done(t('Could not export: {n}', { n: (e as Error).message })); return; }
  const { house, raw } = first;
  let saved: Choice = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { /* none saved */ }

  // only the extras this house has something for
  const extras: ['site' | 'schedules' | 'electrical' | 'sections', string, boolean][] = [];
  if (house.floors.some((f) => f.electrical?.length || f.lamps.length)) {
    extras.push(['electrical', t('Electrical plans'), saved.electrical ?? (house.floors.some((f) => f.electrical?.length) || !!house.circuits?.length)]);
  }
  if (house.sections?.length || elevationFaces(house, raw).length) extras.push(['sections', t('Sections and wall elevations'), saved.sections ?? !!house.sections?.length]);
  if (raw.site) extras.push(['site', t('Site plan'), !!saved.site]);
  if (house.floors.some((f) => f.rooms.length || f.walls.length)) extras.push(['schedules', t('Schedules (rooms, finishes, openings, items)'), !!saved.schedules]);

  const paper = h('select', { name: 'paper' }, ...['A3', 'A4'].map((v) => h('option', { value: v }, v))) as HTMLSelectElement;
  const scale = h('select', { name: 'scale' }, ...SCALES.map((n) => h('option', { value: String(n) }, `1:${n}`))) as HTMLSelectElement;
  paper.value = saved.paper === 'A4' ? 'A4' : 'A3';
  scale.value = String(SCALES.includes(saved.scale!) ? saved.scale : 50);
  const boxes = extras.map(([name, label, checked]) => {
    const box = h('input', { type: 'checkbox', name }) as HTMLInputElement;
    box.checked = checked;
    return { name, box, row: h('label', {}, h('span', {}, label), box) };
  });
  const alert = h('p', { role: 'alert' });
  const status = h('div', { role: 'status' });
  const cancel = h('button', { type: 'button' }, t('Cancel'));
  const go = h('button', { type: 'submit', class: 'on' }, t('Export')) as HTMLButtonElement;
  const form = h('form', {},
    h('h2', { id: 'drawing-set-title' }, t('Export drawing set')),
    h('p', {}, t('One PDF with a page per floor. Print at 100% for accurate measurements.')),
    h('label', {}, t('Paper'), paper),
    h('label', {}, t('Scale'), scale),
    ...(boxes.length ? [h('fieldset', {}, h('legend', {}, t('Also include')), ...boxes.map((b) => b.row))] : []),
    status, alert,
    h('div', { class: 'acts' }, cancel, go)) as HTMLFormElement;
  const dialog = h('dialog', { class: 'sheet-dialog drawing-set-dialog', 'aria-labelledby': 'drawing-set-title' }, form) as HTMLDialogElement;

  // a changed choice makes the last export's messages stale
  form.onchange = () => { alert.textContent = ''; status.replaceChildren(); cancel.textContent = t('Cancel'); };
  form.onsubmit = (event) => {
    event.preventDefault();
    form.onchange!(event);
    const choice: Choice = { paper: paper.value as SheetSize, scale: Number(scale.value) as DrawingScale };
    for (const b of boxes) choice[b.name] = b.box.checked;
    try { localStorage.setItem(KEY, JSON.stringify({ ...saved, ...choice })); } catch { /* private mode */ }
    try {
      const now = draft();
      const set = drawingSet(now.house, { paper: choice.paper, scale: choice.scale, site: !!choice.site, schedules: !!choice.schedules, electrical: !!choice.electrical, sections: !!choice.sections, raw: now.raw });
      const name = setFileName(now.house.name ?? '');
      downloadBytes(name, set.pdf, 'application/pdf');
      const message = tn(set.pages.length, 'Exported {name} ({n} page)', 'Exported {name} ({n} pages)', { name });
      const fallbacks = set.pages.filter((p) => p.reason);
      if (!fallbacks.length) { dialog.close(); done(message); return; }
      // stay open: the person should know which pages are not at the scale they asked for
      status.append(h('p', {}, message), h('ul', {}, ...fallbacks.map((p) => h('li', {},
        t('{page}: too large for {paper} at 1:{want}, so it is drawn at 1:{scale}.', { page: pageName(p), paper: choice.paper!, want: choice.scale!, scale: p.scale! })))));
      cancel.textContent = t('Close');
    } catch (e) {
      alert.textContent = e instanceof DrawingFitError
        ? t('A drawing is too large for {paper} at every scale, so nothing was exported.', { paper: choice.paper! })
        : t('Could not export: {n}', { n: (e as Error).message });
    }
  };
  cancel.onclick = () => dialog.close();
  dialog.onkeydown = (event) => event.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
