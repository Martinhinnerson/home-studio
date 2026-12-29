// The editor's "Export drawing set" (File menu, #426): the current draft as one PDF, a page per floor
// (src/export/drawing-set.ts). Built in the page, so it needs no server and works in the static demo.

import { imperial } from '../core/display-units.ts';
import type { House } from '../core/spec.ts';
import type { Alternative } from '../core/alternatives.ts';
import type { PresetName } from '../export/presets.ts';
import { writePdf } from '../export/pdf-write.ts';
import { missingLetters, pdfFonts } from './pdf-fonts.ts';
import { plannedChoice } from './planned-choice.ts';
import { drawingSet, type SetPage } from '../export/drawing-set.ts';
import type { Renovation } from '../core/renovation.ts';
import { elevationChoices } from '../export/elevation.ts';
import { DrawingFitError, SCALES, type DrawingScale, type SheetSize } from '../export/drawing.ts';
import { presetLayers } from './drawing-choices.ts';
import { presetPicker } from './drawing-picker.ts';
import { downloadBytes, type Source } from './files.ts';
import { phasePlan } from './renovation-logic.ts';
import { readAlternatives } from './renovation-source.ts';
import { h } from './panel.ts';
import { facadeFiles } from './facade-files.ts';
import { looseChoice } from './loose-choice.ts';
import { lang, t, tn } from './i18n.ts';
import { wordsFor } from './swedish-file.ts';
import { languageSelect, sheetLanguage } from './sheet-names.ts';

const KEY = 'home-studio.drawing-set';
interface Choice { paper?: SheetSize; scale?: DrawingScale; site?: boolean; check?: boolean; schedules?: boolean; electrical?: boolean; sections?: boolean; elevations?: boolean; facades?: boolean; loose?: boolean; preset?: PresetName | ''; layers?: string }
const PAPERS: SheetSize[] = ['A4', 'A3', 'A2', 'A1'];

/** The house's name as a file name: only what file systems refuse is replaced. */
export const setFileName = (name: string): string => `${name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[\s.]+|\s+$/g, '') || 'house'}-drawings.pdf`;

const pageName = (p: SetPage) => p.kind === 'site' ? t('Site plan')
  : p.kind === 'demolition' ? `${p.place} · ${t('Demolition')}`
  : p.kind === 'proposed' ? `${p.place} · ${t('Proposed')}`
  : p.kind === 'electrical' ? `${p.place} · ${t('Electrical plan')}`
  : p.name;

/** `draft` gives the house, its raw data and its text as the document is now; it is asked again on every export.
 *  `source` is where the house's design alternatives are, for the renovation pages. */
export function drawingSetDialog(draft: () => { house: House; raw: any; text?: string }, done: (message: string) => void, source?: Source | null): void {
  let first: { house: House; raw: any };
  try { first = draft(); } catch (e) { done(t('Could not export: {n}', { n: (e as Error).message })); return; }
  const { house, raw } = first;
  let saved: Choice = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { /* none saved */ }

  // until facades were pages of their own (#874) the one tick held them and the walls inside
  if (saved.facades === undefined && saved.elevations) saved = { ...saved, facades: true, elevations: false };

  // only the extras this house has something for
  const extras: ['site' | 'schedules' | 'electrical' | 'sections' | 'elevations' | 'facades', string, boolean][] = [];
  if (house.floors.some((f) => f.electrical?.length || f.lamps.length)) {
    extras.push(['electrical', t('Electrical plans'), saved.electrical ?? (house.floors.some((f) => f.electrical?.length) || !!house.circuits?.length)]);
  }
  if (house.sections?.length) extras.push(['sections', t('Sections|drawing'), saved.sections ?? true]);
  if (house.floors.some((f) => f.walls.length)) extras.push(['facades', t('Facades'), !!saved.facades]);
  // the walls inside by name, to leave some out: a set of every wall with a socket can be many pages (#719)
  const walls = elevationChoices(house, raw, sheetLanguage(raw, lang, lang)).filter((c) => !c.facade).map((c) => {
    const box = h('input', { type: 'checkbox', name: 'wall', value: `${c.wall}:${c.face}` }) as HTMLInputElement;
    box.checked = true;
    return { ...c, box, row: h('label', {}, h('span', {}, c.name), box) };
  });
  if (walls.length) extras.push(['elevations', t('Walls inside, with sockets, switches or furniture'), !!saved.elevations]);
  if (raw.site) extras.push(['site', t('Site plan'), !!saved.site]);
  if (house.floors.some((f) => f.rooms.length || f.walls.length)) extras.push(['schedules', t('Schedules (rooms, finishes, openings, items)'), !!saved.schedules]);

  const paper = h('select', { name: 'paper' }, ...PAPERS.map((v) => h('option', { value: v }, v))) as HTMLSelectElement;
  const scale = h('select', { name: 'scale' }, ...SCALES.map((n) => h('option', { value: String(n) }, `1:${n}`))) as HTMLSelectElement;
  paper.value = PAPERS.includes(saved.paper!) ? saved.paper! : 'A3';
  scale.value = String(SCALES.includes(saved.scale!) ? saved.scale : 50);
  const boxes = extras.map(([name, label, checked]) => {
    const box = h('input', { type: 'checkbox', name }) as HTMLInputElement;
    box.checked = checked;
    return { name, box, row: h('label', {}, h('span', {}, label), box) };
  });
  const loose = looseChoice(house, !!saved.loose);
  const chosen = h('summary', {}), which = h('details', { class: 'set-walls' }, chosen,
    ...walls.map((w) => w.row));
  const showWalls = () => {
    loose.show(!!boxes.find((b) => b.name === 'facades')?.box.checked);
    which.hidden = !boxes.find((b) => b.name === 'elevations')?.box.checked;
    chosen.textContent = t('Walls to include: {n} of {total}', { n: walls.filter((w) => w.box.checked).length, total: walls.length });
  };
  showWalls();
  // a saved preset keeps its ticks; without one the set draws as it always has
  const check = h('input', { type: 'checkbox', name: 'check' }) as HTMLInputElement;
  check.checked = saved.check !== false;
  const language = languageSelect(sheetLanguage(raw, lang).language);
  const picker = presetPicker({ preset: saved.preset ?? '', layers: saved.layers?.split(',').filter(Boolean) as never, none: t('Standard'), hidden: ['north', 'scalebar'], fold: true,
    onChange: () => form.onchange?.(new Event('change')) });
  let alts: Alternative[] = [];
  const alternative = h('select', { name: 'renovation' }, h('option', { value: '' }, t('None'))) as HTMLSelectElement;
  const renovation = h('label', {}, t('Demolition and proposed pages for'), alternative);
  renovation.hidden = true;
  const planned = plannedChoice(house, 'drawing-set');      // off each time (#843)
  const alert = h('p', { role: 'alert' });
  const status = h('div', { role: 'status' });
  const cancel = h('button', { type: 'button' }, t('Cancel'));
  const go = h('button', { type: 'submit', class: 'on' }, t('Export')) as HTMLButtonElement;
  const form = h('form', {},
    h('h2', { id: 'drawing-set-title' }, t('Export drawing set')),
    h('p', {}, t('One PDF with a page per floor. Print at 100% for accurate measurements.')),
    h('label', {}, t('Paper'), paper),
    h('label', {}, t('Scale'), scale),
    h('label', {}, t('Language on the drawing'), language),
    picker.el,
    h('label', {}, h('span', {}, t('“Check measurements on site” line')), check),
    renovation,
    planned.row,
    ...(boxes.length ? [h('fieldset', {}, h('legend', {}, t('Also include')), ...boxes.flatMap((b) => (b.name === 'elevations' ? [b.row, which] : b.name === 'facades' ? [b.row, loose.row] : [b.row])))] : []),
    status, alert,
    h('div', { class: 'acts' }, cancel, go)) as HTMLFormElement;
  const dialog = h('dialog', { class: 'sheet-dialog drawing-set-dialog', 'aria-labelledby': 'drawing-set-title' }, form) as HTMLDialogElement;

  // a changed choice makes the last export's messages stale
  form.onchange = () => { showWalls(); alert.textContent = ''; status.replaceChildren(); cancel.textContent = t('Cancel'); };
  form.onsubmit = async (event) => {
    event.preventDefault();
    form.onchange!(event);
    const choice: Choice = { paper: paper.value as SheetSize, scale: Number(scale.value) as DrawingScale };
    for (const b of boxes) choice[b.name] = b.box.checked;
    choice.loose = loose.box.checked;
    choice.check = check.checked;
    choice.preset = picker.preset;
    // only a changed look is kept and sent: untouched, the set draws as it always has
    const layers = picker.layers(), standard = presetLayers('');
    const changed = picker.preset !== '' || layers.length !== standard.length || standard.some((l) => !layers.includes(l));
    choice.layers = changed ? layers.join(',') : undefined;
    try { localStorage.setItem(KEY, JSON.stringify({ ...saved, ...choice })); } catch { /* private mode */ }
    go.disabled = true;
    try {
      await wordsFor(language.value);
      const now = draft();
      let phases: Renovation | undefined;
      const alt = alternative.value ? alts[Number(alternative.value) - 1] : undefined;
      if (alt) {
        const plan = phasePlan(now.text ?? '', alt);
        if ('conflicts' in plan) { alert.textContent = t('This alternative and the house have both changed the same things ({n}), so it cannot be shown.', { n: plan.conflicts.join(', ') }); return; }
        if ('error' in plan) { alert.textContent = t('This alternative cannot be shown: {n}', { n: plan.error }); return; }
        phases = plan.renovation;
      }
      const models = choice.facades ? await facadeFiles(source)(now.house, choice.loose) : undefined;
      const set = drawingSet(now.house, { models, loose: choice.loose, ...(imperial() ? { units: 'ft-in' as const } : {}), paper: choice.paper, scale: choice.scale, site: !!choice.site, check: choice.check ? undefined : false, schedules: !!choice.schedules,
        // the electrical preset already is the electrical plan
        electrical: !!choice.electrical && choice.preset !== 'electrical', sections: !!choice.sections, facades: !!choice.facades, elevations: choice.elevations ? walls.filter((w) => w.box.checked).map((w) => w.box.value) : 'none', raw: now.raw, ...sheetLanguage(now.raw, lang, language.value),
        preset: choice.preset || undefined, layers: choice.layers, renovation: phases, planned: planned.on(now.house) });
      const name = setFileName(now.house.name ?? '');
      const { bytes, missing } = await writePdf(set.svgs, set.pdfTitle, pdfFonts);
      if (!dialog.isConnected) return;       // closed while the font was fetched: nothing is saved
      downloadBytes(name, bytes, 'application/pdf');
      const message = tn(set.pages.length, 'Exported {name} ({n} page)', 'Exported {name} ({n} pages)', { name });
      const fallbacks = set.pages.filter((p) => p.reason);
      const noPhases = phases && !set.pages.some((p) => p.kind === 'demolition' || p.kind === 'proposed');
      if (missing.length) status.append(h('p', {}, missingLetters(missing)));
      if (!fallbacks.length && !noPhases && !missing.length) { dialog.close(); done(message); return; }
      // stay open: the person should know which pages are not at the scale they asked for
      if (noPhases) status.append(h('p', {}, t('This alternative changes no walls, openings, rooms or furniture, so there are no demolition or proposed pages.')));
      status.append(h('p', {}, message)); if (fallbacks.length) status.append(h('ul', {}, ...fallbacks.map((p) => h('li', {},
        t('{page}: too large for {paper} at 1:{want}, so it is drawn at 1:{scale}.', { page: pageName(p), paper: choice.paper!, want: choice.scale!, scale: p.scale! })))));
      cancel.textContent = t('Close');
    } catch (e) {
      alert.textContent = e instanceof DrawingFitError
        ? t('A drawing is too large for {paper} at every scale, so nothing was exported.', { paper: choice.paper! })
        : t('Could not export: {n}', { n: (e as Error).message });
    } finally { go.disabled = false; }
  };
  cancel.onclick = () => dialog.close();
  dialog.onkeydown = (event) => event.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  // read after the dialog is up: a folder or a server answers when it answers
  if (source) void readAlternatives(source).then((read) => {
    alts = read.alts;
    alternative.append(...alts.map((a, i) => h('option', { value: String(i + 1) }, a.name)));
    renovation.hidden = !alts.length;
  }).catch(() => { /* none to offer */ });
}
