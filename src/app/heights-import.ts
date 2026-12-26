// "Bring in heights from a file…" for the ground (#385): the files `terrain import` takes, placed by the house's survey
// points and shown on the plot before anything changes. The file is read in the page and sent nowhere; only contour
// lines and spot heights in the house's own metres go into the house, as one step of undo.
import { assertCertainty } from '../core/certainty.ts';
import { displayUnits, feetInches, fieldLength, fieldUnit, imperial, showLength } from '../core/display-units.ts';
import { HouseDocument } from '../core/document.ts';
import type { House } from '../core/spec.ts';
import { HEIGHT_FILES, MAX_FILE, type HeightSummary } from '../io/heights-file.ts';
import { extentOnPlan, groundNow, groundRound, heightsHint, heightsProblem, placeOf, planHeights, unitsOfFile, writeHeights, zeroOf, type HeightCut, type HeightPlan } from '../io/heights-place.ts';
import { conversion, fromSpec, MAX_RESIDUAL, residualsOf, type Registration, type Units } from '../io/registration.ts';
import { HeightFileError } from '../io/terrain-grid.ts';
import { askCareful } from './ask-dialog.ts';
import { inlineError, readNumber } from './controls.ts';
import { degreeWords, farWords, fileSystem, systemWords } from './coordinate-system.ts';
import { refusalWords, type Editor } from './editor.ts';
import { HeightSession } from './heights-read.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { groundPlot } from './parcel-plot.ts';
import { editSurveyPoints, scaleWords, unitOptions } from './survey-points.ts';

/** The ground this far from the garden's level at the house is more likely a wrong height than a slope. */
const ODD = 3;

const refuse = (why: string) => void askCareful(t('The file was not brought in'), [why, t('Nothing in the house has changed.')], null);
const length = (m: number) => (displayUnits() === 'ft-in' ? feetInches(m, 1) : showLength(m, (v) => `${v.toFixed(2)} m`));
/** A height from the house's zero, with its sign. */
const height = (m: number) => (Math.abs(m) < 0.005 ? length(0) : `${m > 0 ? '+' : '−'}${length(Math.abs(m))}`);
const side = (m: number) => (imperial() ? `${Math.round(m / 0.3048)} ft` : `${Math.round(m)} m`);

/** In plain words, why a file cannot be used. */
export function fileWords(e: unknown): string {
  const takes = t('Choose heights as a grid (.asc), a GeoTIFF (.tif), or contour lines in GeoJSON.');
  switch (e instanceof HeightFileError ? e.kind : 'format') {
    case 'truncated': return t('The file is cut off or damaged: part of its heights is missing. Download it again.');
    case 'size': return t('The file is too large (more than 64 MB or 10 million heights). Cut out the part round your plot, or choose a coarser grid.');
    case 'degrees': return degrees();
    case 'units': return t('The file is not in metres, or does not say so. Ask for it in metres.');
    case 'compression': return t('The GeoTIFF is packed in a way that cannot be read here. Save it without compression, or with LZW or Deflate.');
    case 'empty': return t('The file has no heights on the plot.');
    default: return `${t('The file could not be read.')} ${takes}`;
  }
}
const degrees = () => t('The file is in latitude and longitude, which cannot be placed on the plan. Ask for it in the survey system, in metres (in Sweden SWEREF 99).');

const open = (ed: Editor): boolean => {
  if (!ed.doc) return false;
  if (ed.alternative !== null) { ed.toast(t('Close the design alternative first.')); return false; }
  return true;
};

/** Ask for a file, show what it does to the ground, and add it when the person says so. */
export function bringInHeights(ed: Editor): void {
  if (!open(ed)) return;
  const input = h('input', { type: 'file', id: 'heights-file', accept: HEIGHT_FILES.join(','), hidden: '' }) as HTMLInputElement;
  const gone = () => input.remove();
  input.addEventListener('cancel', gone);
  input.onchange = async () => {
    const file = input.files?.[0], house = ed.opened;
    gone();
    if (!file) return;
    if (file.size > MAX_FILE) return refuse(fileWords(new HeightFileError('size', '')));
    const wait = dialogOf(t('Bring in ground heights'), file.name, [h('p', { role: 'status', 'data-heights-reading': '' }, t('Reading the file…'))], null);
    let session: HeightSession | null = null;
    wait.dialog.addEventListener('close', () => { if (!done) session?.close(); });
    let done = false;
    const end = () => { done = true; wait.dialog.close(); };
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!wait.dialog.open) return;
      session = new HeightSession(file.name, bytes);
      const summary = await session.read();
      if (!wait.dialog.open || ed.opened !== house) return session.close();
      end();
      preview(ed, session, file.name, summary);
    } catch (e) {
      if (!wait.dialog.open) return;
      end();
      session?.close();
      refuse(fileWords(e));
    }
  };
  document.body.append(input);     // in the page, so that a test can give it a file
  input.click();
}

/** A dialog like the property line's, shown; `ok` null: only Cancel. */
function dialogOf(title: string, fileName: string, body: Node[], ok: HTMLButtonElement | null): { dialog: HTMLDialogElement; form: HTMLFormElement } {
  const cancel = h('button', { type: 'button', 'data-ask': 'cancel' }, t('Cancel'));
  const form = h('form', {}, h('h3', { id: 'heights-title' }, title), h('p', { class: 'parcel-note' }, fileName), ...body,
    h('div', { class: 'actions' }, cancel, ...(ok ? [ok] : []))) as HTMLFormElement;
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog parcel-import', 'aria-labelledby': 'heights-title' }, form) as HTMLDialogElement;
  form.onsubmit = (e) => e.preventDefault();
  cancel.onclick = () => dialog.close();
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onkeyup = (e) => e.stopPropagation();
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, form };
}

interface Kept { units?: Units; text?: string; system?: string }

function preview(ed: Editor, session: HeightSession, fileName: string, summary: HeightSummary, was: Kept = {}): void {
  if (!open(ed)) return session.close();
  const text = ed.doc!.toString(), house: House = ed.doc!.house(), raw = ed.doc!.raw(), { site } = house;
  let reg: Registration | null;
  try { reg = site.registration ? fromSpec(site.registration) : null; } catch { session.close(); return refuse(t('The survey could not be read.')); }
  const surveyed = zeroOf(reg), known = surveyed ?? site.datum ?? null, now = groundNow(raw), hand = now.hand;
  let ownSystem = was.system;
  const system = summary.degrees && summary.kind === 'grid' ? null : fileSystem('heights-crs', reg, summary.crs, ownSystem);
  let from = system?.select.value ?? '';
  let units = was.units && !summary.metres ? was.units : unitsOfFile(summary, reg, site.plot);
  const place = () => placeOf(reg, units, from);
  let cut: HeightCut | null = null, plan: HeightPlan | null = null, asked = 0;

  const go = h('button', { type: 'submit', class: 'primary', 'data-ask': 'ok' }, now.imported ? t('Replace the heights') : t('Add the heights')) as HTMLButtonElement;
  const unit = h('select', { id: 'heights-units' }, ...unitOptions()) as HTMLSelectElement;
  unit.value = units;
  const unitField = h('label', {}, t('Units in the file'), unit);
  const facts = h('div'), result = h('div', { 'data-heights-result': '', role: 'status' });
  const note = (to: HTMLElement, words: string, attrs: Record<string, string> = {}) => to.append(h('p', { class: 'parcel-note', ...attrs }, words));
  const alert = (to: HTMLElement, words: string, attrs: Record<string, string> = {}) => to.append(h('p', { role: 'alert', ...attrs }, words));

  // the height that ties the file to the house
  const zero = h('input', { type: 'text', id: 'heights-zero', autocomplete: 'off', 'aria-describedby': 'heights-zero-help' }) as HTMLInputElement;
  zero.value = was.text ?? (known === null ? '' : fieldLength(known));
  const error = inlineError(zero);
  const first = [...house.floors].sort((a, b) => Math.abs(a.z) - Math.abs(b.z))[0];
  const guess = h('button', { type: 'button', 'data-heights-guess': '' }, t('I do not know: put the ground at the house at the garden\'s level')) as HTMLButtonElement;
  const level = h('div', { class: 'heights-zero' }, h('label', { for: zero.id }, t('Height above sea level of the house\'s zero')),
    h('span', { class: 'unit' }, zero, ...(fieldUnit() ? [h('i', {}, fieldUnit())] : [])), error.el,
    h('p', { class: 'parcel-note', id: 'heights-zero-help' }, [
      !first ? '' : Math.abs(first.z) < 0.005 ? t('Zero is the floor of {floor}.', { floor: first.name }) : t('The floor of {floor} is at {height} from zero.', { floor: first.name, height: height(first.z) }),
      t('The file\'s heights are above sea level, the house\'s are counted from its zero. The drawings often give this height beside the ground floor. It must be in the same height system as the file (in Sweden often RH 2000).'),
      known === null ? '' : surveyed !== null ? t('It comes from the survey points.') : t('It is written in the house file (site.datum).')].filter(Boolean).join(' ')), guess);

  const removeHand = h('input', { type: 'checkbox', id: 'heights-overwrite' }) as HTMLInputElement;
  const made = [hand.corners ? t('the heights of the plot\'s corners') : '', hand.points ? tn(hand.points, '{n} spot height', '{n} spot heights') : '',
    hand.lines ? tn(hand.lines, '{n} contour line', '{n} contour lines') : ''].filter(Boolean).join(', ');
  const replaces = h('div');
  if (now.imported) note(replaces, tn(now.imported, 'The height from an earlier file is replaced.', 'The {n} heights from an earlier file are replaced.'), { 'data-heights-replaces': '' });
  if (made) note(replaces, t('You have made this part of the ground by hand: {what}. It stays, and the new heights keep clear of it.', { what: made }), { 'data-heights-hand': '' });
  if (hand.sculpt) note(replaces, t('What you have sculpted stays, on top of the new ground.'), { 'data-heights-hand': '' });
  if (made || hand.sculpt) replaces.append(h('label', { class: 'parcel-check' }, removeHand, t('Remove what is made by hand')));
  if (hand.pads) note(replaces, tn(hand.pads, 'The flat area stays as it is.', 'The {n} flat areas stay as they are.'));

  const pointsButton = (label: string) => {
    const b = h('button', { type: 'button', 'data-heights-points': '' }, label) as HTMLButtonElement;
    // the points are entered in a dialog of their own; then this one is back with the same file
    b.onclick = () => {
      leaving = false;
      dialog.close();
      editSurveyPoints(ed, { units, done: () => preview(ed, session, fileName, summary, { ...(known === null ? { text: zero.value } : {}), system: ownSystem }) });
    };
    return b;
  };
  /** The height typed, in metres above the sea; undefined while there is none. */
  const typed = (): number | undefined => {
    if (known !== null && zero.value === fieldLength(known)) { error.set(''); return known; }      // feet and inches show it rounded
    const r = readNumber(zero.value, { unit: 'm', required: true });
    if (zero.value.trim()) error.set(r.ok ? '' : r.message); else error.set('');
    return r.ok ? Math.round(r.value! * 1000) / 1000 : undefined;
  };
  // the survey points keep the height, for the next file
  const keeps = () => { const z = typed(); return reg && z !== undefined && Math.abs(z - (known ?? reg.datum)) > 5e-4 ? z : undefined; };
  const write = (d: HouseDocument) => writeHeights(d, plan!, { removeHand: removeHand.checked, zero: keeps() });

  /** What the file does to the ground, with the height that is typed. */
  const work = () => {
    go.disabled = true;
    result.textContent = '';
    if (!cut) return;
    const at = typed(), mid = cut.house?.mid ?? cut.lo;
    try { plan = planHeights(cut, house, raw, { level: at === undefined ? mid : at + site.grade, removeHand: removeHand.checked }); } catch (e) { return alert(result, fileWords(e)); }
    facts.querySelector('svg')?.replaceWith(drawing());
    if (at === undefined) return note(result, t('Give the height to go on.'));
    const copy = HouseDocument.parse(text), before = copy.raw();
    let after: House;
    try { write(copy); after = copy.house(); assertCertainty(before, copy.raw()); } catch (e) { return alert(result, refusalWords(e)); }
    const round = groundRound(after);
    if (round) {
      result.append(h('p', { 'data-heights-ground': '' }, t('The ground round the house then lies from {low} to {high}, counted from the house\'s zero. The garden\'s level is {level}.', { low: height(round.lo), high: height(round.hi), level: height(site.grade) })));
      const off = (round.lo + round.hi) / 2 - site.grade;
      if (Math.abs(off) > ODD) alert(result, t('That is {length} from the garden\'s level. Check the height, the unit and the survey points.', { length: length(Math.abs(off)) }), { 'data-heights-odd': '' });
    }
    const lines = tn(plan.lines.length, '{n} contour line', '{n} contour lines'), spots = tn(plan.points.length, '{n} spot height', '{n} spot heights');
    const what = !plan.points.length ? lines : !plan.lines.length ? spots : t('{lines} and {spots}', { lines, spots });
    note(result, t('What is added: {what}.', { what }) + (plan.interval === null || plan.lines.length < 2 ? '' : ` ${t('The contour lines are {length} apart in height.', { length: showLength(plan.interval) })}`), { 'data-heights-kept': '' });
    if (keeps() !== undefined) note(result, t('The height is kept with the survey points.'));
    if (!Array.isArray(raw?.site?.plot)) note(result, t('The plot stays {width} × {depth} from now on, as the heights reach its edge.', { width: side(site.plot[2] - site.plot[0]), depth: side(site.plot[3] - site.plot[1]) }));
    if (copy.toString() === text) return note(result, t('These are the heights you already have.'));
    go.disabled = false;
  };
  const drawing = () => groundPlot(house, extentOnPlan(summary, place()), plan ? plan.lines : [], plan ? plan.points.map((p) => p.at) : []);

  /** Where the file lies, and what of it is on the plot. */
  const look = async () => {
    const mine = ++asked, at = place(), problem = heightsProblem(summary, at, site.plot);
    cut = plan = null;
    unitField.hidden = !!conversion(reg, from);       // a system that is converted is in metres
    facts.textContent = result.textContent = '';
    level.hidden = replaces.hidden = go.disabled = true;
    if (problem) {
      alert(facts, problem === 'degrees' ? (system && degreeWords(reg)) || degrees()
        : problem === 'unregistered' ? t('The file is in survey coordinates, and the house does not say where its plan lies in that system. Enter at least two survey points: spots known both on the plan and in the survey. Then the heights are placed by them.')
          : problem === 'misfit' ? `${t('With the house\'s survey points the file lands more than 5 km away.')} ${farWords(reg!, heightsHint(summary, reg!, units, from || null, site.plot))}`
            : t('The file does not reach the plot. Choose the file for the area where the house is.'), { 'data-heights-problem': problem });
      if (problem === 'beside') facts.append(drawing());
      if (problem !== 'degrees') facts.append(pointsButton(reg ? t('Survey points…') : t('Enter the survey points…')));
      return;
    }
    note(facts, t('Finding the plot in the file…'));
    let found: HeightCut;
    try { found = await session.cut(at, site.plot, site.footprint, site.terrain?.step); } catch (e) {
      if (mine !== asked || session.closed) return;
      facts.textContent = '';
      return alert(facts, fileWords(e), { 'data-heights-problem': 'empty' });
    }
    if (mine !== asked || session.closed) return;
    cut = found;
    facts.textContent = '';
    facts.append(drawing());
    note(facts, t('Thin lines are the new contour lines. The plot is dashed.'));
    facts.append(h('p', { 'data-heights-range': '' }, t('On the plot the ground lies from {low} to {high} above sea level.', { low: length(cut.lo), high: length(cut.hi) })));
    const covers = extentOnPlan(summary, at), n = covers.length / 4, along = (a: number, b: number) => Math.hypot(covers[b]![0] - covers[a]![0], covers[b]![1] - covers[a]![1]);
    const [w, d] = summary.degrees ? [along(0, n), along(n, 2 * n)] : [(summary.extent[2] - summary.extent[0]) * at.factor, (summary.extent[3] - summary.extent[1]) * at.factor];
    note(facts, t('The file covers {width} × {depth} and has {all} heights. {n} of them are on the plot, the others are left out.', { width: side(w), depth: side(d), all: cut.count.toLocaleString(document.documentElement.lang || 'en'), n: cut.inside.toLocaleString(document.documentElement.lang || 'en') }), { 'data-heights-clipped': '' });
    if (cut.covered < 0.98) alert(facts, t('The file has heights for only {n} % of the plot. The rest is shaped after what is nearest.', { n: Math.max(1, Math.round(cut.covered * 100)) }), { 'data-heights-part': '' });
    if (reg) {
      const off = Math.max(...residualsOf(reg)), size = scaleWords(reg);
      if (off > MAX_RESIDUAL) alert(facts, t('The survey points do not agree: the heights may lie {length} wrong or more.', { length: length(off) }));
      note(facts, t('Placed with the house\'s survey points.'));
      for (const w of systemWords(reg, from, summary.crs)) (w.alert ? alert : note)(facts, w.text, { 'data-heights-system': '' });
      if (conversion(reg, from)) note(facts, t('The heights themselves are not converted.'));
      if (size) note(facts, size);
    } else note(facts, t('The coordinates are taken as positions on this plan, measured from its origin.'));
    facts.append(pointsButton(reg ? t('Survey points…') : t('Enter the survey points…')));
    level.hidden = replaces.hidden = false;
    guess.hidden = known !== null || !cut.house;
    work();
  };

  const { dialog, form } = dialogOf(t('Bring in ground heights'), fileName, [...(summary.metres ? [] : [unitField]), ...(system ? [system.field] : []), facts, level, replaces, result], go);
  let leaving = true, timer: ReturnType<typeof setTimeout> | undefined;      // false while the survey points are entered
  dialog.addEventListener('close', () => { clearTimeout(timer); asked++; if (leaving) session.close(); });
  if (system) system.select.onchange = () => { ownSystem = from = system.select.value; void look(); };
  unit.onchange = () => { units = unit.value as Units; void look(); };
  removeHand.onchange = work;
  zero.oninput = () => { clearTimeout(timer); go.disabled = true; timer = setTimeout(work, 250); };
  zero.onchange = () => { clearTimeout(timer); work(); };
  guess.onclick = () => { zero.value = fieldLength(Math.round((cut!.house!.mid - site.grade) * 100) / 100); work(); zero.focus(); };
  form.onsubmit = (e) => {
    e.preventDefault();
    clearTimeout(timer);
    work();
    if (go.disabled || !plan || ed.alternative !== null) return;
    if (ed.doc?.toString() !== text) { dialog.close(); return void ed.toast(t('The house was changed meanwhile. The heights were not added.')); }
    if (!ed.edit(write)) return alert(result, ed.refusal);
    dialog.close();
    ed.toast(t('The ground heights were brought in.'));
  };
  void look();
}
