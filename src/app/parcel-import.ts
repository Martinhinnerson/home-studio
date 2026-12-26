// "Bring in from a file…" for the property line (#653): the files `import-parcel` takes (GeoJSON, CSV or text), shown
// on the plan with their area and side lengths before anything changes. The file is read in the page and sent
// nowhere; only the corners in the house's metres go into the house, as one step of undo.
import { assertCertainty } from '../core/certainty.ts';
import { showArea, showLength } from '../core/display-units.ts';
import { HouseDocument } from '../core/document.ts';
import type { House, P2 } from '../core/spec.ts';
import { outlineProblem, signedArea } from '../geom/setbacks.ts';
import { swapped, type CsvRead } from '../io/outline-csv.ts';
import { gapToPlot, localCorners, outlineSystem, parcelHint, placeProblem, writeImportedParcel } from '../io/parcel-import.ts';
import { detectUnits, fromSpec, importParcel, inSurvey, MAX_RESIDUAL, parseOutlines, residualsOf, type FileOutline, type Registration, type Units } from '../io/registration.ts';
import { askCareful } from './ask-dialog.ts';
import { degreeWords, farWords, fileSystem, systemWords } from './coordinate-system.ts';
import { refusalWords, type Editor } from './editor.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { plot } from './parcel-plot.ts';
import { editSurveyPoints, scaleWords, unitOptions } from './survey-points.ts';
import { sideText } from './tool-parcel.ts';

const MAX_BYTES = 5_000_000, MAX_CORNERS = 2000, MAX_PARCELS = 500;

const refuse = (why: string) => void askCareful(t('The file was not brought in'), [why, t('Nothing in the house has changed.')], null);
const takes = () => t('Choose a GeoJSON file, or a CSV or text file with one corner on each row: x, y, or a header row that names north and east.');

/** The outlines of a file, or in plain words why there are none. */
export function readOutlines(name: string, text: string): FileOutline[] | string {
  if (text.includes('\0')) return `${t('This is not a text file.')} ${takes()}`;
  let found: FileOutline[];
  try { found = parseOutlines(text, name); } catch (e) {
    const row = /^line (\d+):/.exec((e as Error).message)?.[1];
    return `${row ? t('Row {n} of the file has no x and y.', { n: row }) : t('The file could not be read.')} ${takes()}`;
  }
  if (found.length > MAX_PARCELS || found.some((o) => o.points.length > MAX_CORNERS)) return t('The file holds too much: cut it down to the parcel you want.');
  found = found.filter((o) => o.points.length >= 3);
  return found.length ? found : `${t('The file has no outline with at least 3 corners.')} ${takes()}`;
}

/** Ask for a file, show what is in it, and add it when the person says so. */
export function bringInParcel(ed: Editor): void {
  if (!ed.doc) return;
  if (ed.alternative !== null) return void ed.toast(t('Close the design alternative first.'));
  const input = h('input', { type: 'file', id: 'parcel-file', accept: '.geojson,.json,.csv,.txt', hidden: '' }) as HTMLInputElement;
  const gone = () => input.remove();
  input.addEventListener('cancel', gone);
  input.onchange = async () => {
    const file = input.files?.[0];
    gone();
    if (!file) return;
    if (file.size > MAX_BYTES) return refuse(t('The file is too large to be a property line (more than 5 MB).'));
    let text: string;
    try { text = await file.text(); } catch { return refuse(t('The file could not be read.')); }
    const found = readOutlines(file.name, text);
    if (typeof found === 'string') return refuse(found);
    preview(ed, file.name, found, outlineSystem(text, found.flatMap((o) => o.points)));
  };
  document.body.append(input);     // in the page, so that a test can give it a file
  input.click();
}

const problemText = (p: 'degrees' | 'unregistered'): string =>
  p === 'degrees' ? t('The corners are latitude and longitude, which cannot be placed on the plan. Ask for the file in the survey system, in metres (in Sweden SWEREF 99).')
    : t('The corners are survey coordinates, and the house does not say where its plan lies in that system. Enter at least two survey points: spots known both on the plan and in the survey. Then the line is placed by them.');

/** `named`: the coordinate system the file names. `was`: the parcel and the system chosen before the survey points were
 *  entered. */
function preview(ed: Editor, fileName: string, file: FileOutline[], named: string | undefined, was: { parcel: number; system?: string; swapped?: boolean } = { parcel: -1 }): void {
  if (!ed.doc || ed.alternative !== null) return;
  const house = (): House => ed.doc!.house();
  const registered = house().site.registration;
  let reg: Registration | null = null;
  try { reg = registered ? fromSpec(registered) : null; } catch { return refuse(t('The survey could not be read.')); }

  let chosen = file.length === 1 ? 0 : was.parcel;
  let ownSystem = was.system;
  const system = fileSystem('parcel-crs', reg, named, ownSystem);
  // the file's corners in the survey points' system
  // east and north of a text file the other way round, when the person says they were read wrong (#708)
  let turned = was.swapped ?? false, read = file;
  let from = system?.select.value ?? '', outlines = file;
  const convert = () => {
    from = system?.select.value ?? '';
    read = turned ? file.map(swapped) : file;
    outlines = read.map((o) => ({ ...o, points: inSurvey(o.points, reg, from) }));
  };
  convert();
  let units: Units | null = null;       // the person's choice; else read from the size of the outline
  const unitsOf = (o: FileOutline): Units => reg?.units ?? units ?? detectUnits(o.points).units;

  const pick = h('select', { id: 'parcel-pick' }, h('option', { value: '-1' }, t('Choose…'))) as HTMLSelectElement;
  const names = () => {
    pick.replaceChildren(pick.options[0]!, ...outlines.map((o, i) => {
      const size = placeProblem(o.points, reg, unitsOf(o)) ? '' : `, ${areaText(localCorners(o.points, reg, unitsOf(o)))}`;
      return h('option', { value: String(i) }, `${o.name ?? t('Parcel {n}', { n: i + 1 })}${size}`);
    }));
    pick.value = String(chosen);
  };
  names();
  const unit = h('select', { id: 'parcel-units' }, ...unitOptions()) as HTMLSelectElement;
  const replace = h('input', { type: 'checkbox', id: 'parcel-overwrite' }) as HTMLInputElement;
  const body = h('div', { 'data-parcel-preview': '' });
  const cancel = h('button', { type: 'button', 'data-ask': 'cancel' }, t('Cancel'));
  const go = h('button', { type: 'submit', class: 'primary', 'data-ask': 'ok' }) as HTMLButtonElement;

  /** The line as it would be written, and whether the house takes it. */
  const planned = () => {
    const o = outlines[chosen]!, had = house().site.parcel;
    const r = importParcel(had, o.points, reg, { units: unitsOf(o), replace: replace.checked });
    const write = (d: HouseDocument) => writeImportedParcel(d, had, r.parcel);
    return { r, had, write };
  };
  /** Which column of a text file is which, what told, and a way to turn them round. */
  const columns = ({ east, north, by }: CsvRead) => {
    const words = { e: east, n: north };
    const said = reg ? t('East read from column {e}, north from column {n}.', words) : t('x read from column {e}, y from column {n}.', words);
    const why = turned ? t('Swapped by you.') : by === 'header' ? t('The header row says so.') : by === 'size' ? t('The size of the numbers shows it.') : t('This is assumed: check the shape.');
    const b = h('button', { type: 'button', 'data-parcel-swap': '', 'aria-pressed': String(turned) }, reg ? t('Swap east and north') : t('Swap x and y')) as HTMLButtonElement;
    b.onclick = () => { turned = !turned; convert(); names(); replace.checked = false; draw(); body.querySelector<HTMLElement>('[data-parcel-swap]')?.focus(); };
    body.append(h('p', { class: 'parcel-note', 'data-parcel-columns': by }, `${said} ${why}`), b);
  };
  const draw = () => {
    body.textContent = '';
    const had = house().site.parcel;
    go.textContent = had ? t('Replace the line') : t('Add the line');
    go.disabled = true;
    const alert = (text: string) => body.append(h('p', { role: 'alert', 'data-parcel-problem': '' }, text));
    // the points are entered in a dialog of their own; then this one is back with the same file
    const points = (o: FileOutline, text: string) => {
      const b = h('button', { type: 'button', 'data-parcel-points': '' }, text) as HTMLButtonElement;
      b.onclick = () => { dialog.close(); editSurveyPoints(ed, { units: unitsOf(o), done: () => preview(ed, fileName, file, named, { parcel: chosen, system: ownSystem, swapped: turned }) }); };
      body.append(b);
    };
    // when no parcel of the file can be placed yet, that is said before one is chosen
    const o = outlines[chosen] ?? (outlines.every((x) => placeProblem(x.points, reg, unitsOf(x))) ? outlines[0] : undefined);
    if (o) unit.value = unitsOf(o);
    if (o?.read) columns(o.read);
    if (!o) { body.append(plot(house(), outlines.filter((x) => !placeProblem(x.points, reg, unitsOf(x))).map((x) => localCorners(x.points, reg, unitsOf(x))), null)); return; }
    const problem = placeProblem(o.points, reg, unitsOf(o));
    if (problem) {
      const hint = problem === 'misfit' ? farWords(reg!, parcelHint(read[outlines.indexOf(o)]!.points, reg!, from || null, named)) : problem === 'degrees' ? degreeWords(reg) : '';
      if (problem === 'misfit') alert(`${t('With the house\'s survey points the corners land more than 5 km away.')} ${hint}`);
      else alert(hint || problemText(problem));
      if (problem !== 'degrees') points(o, reg ? t('Survey points…') : t('Enter the survey points…'));
      return;
    }
    const why = outlineProblem(localCorners(o.points, reg, unitsOf(o)));
    if (why) return alert(why === 'crosses itself' ? t('The outline crosses itself.') : t('The outline has no area.'));

    let plan: ReturnType<typeof planned>;
    try { plan = planned(); } catch { return alert(t('The outline has no area.')); }
    const { r, write } = plan, ring = r.parcel.outline;
    const moved = replace.checked ? importParcel(had, o.points, reg, { units: unitsOf(o) }).kept.length : r.kept.length;
    body.append(plot(house(), [ring], had?.outline ?? null));
    body.append(h('p', { 'data-parcel-area': '' }, t('Area {area}', { area: areaText(ring) })));
    body.append(h('ol', { class: 'parcel-sides' }, ...ring.map((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      return h('li', {}, sideText(Math.hypot(b[0] - a[0], b[1] - a[1]), 0));
    })));
    body.append(h('p', { 'data-parcel-replaces': '' }, had ? t('It replaces the property line you have (area {area}, dashed). Setbacks stay.', { area: areaText(had.outline) })
      : t('The house has no property line yet. No setback is set on the new one.')));
    const note = (text: string) => body.append(h('p', { class: 'parcel-note' }, text));
    if (reg) {
      const off = Math.max(...residualsOf(reg)), size = scaleWords(reg);
      if (off > MAX_RESIDUAL) alert(t('The survey points do not agree: the line may lie {length} wrong or more.', { length: showLength(off, (m) => `${m.toFixed(2)} m`) }));
      note(t('Placed with the house\'s survey points.'));
      for (const w of systemWords(reg, from, named)) if (w.alert) alert(w.text); else body.append(h('p', { class: 'parcel-note', 'data-parcel-system': '' }, w.text));
      const gap = gapToPlot(ring, house().site.plot);
      if (reg.crs && gap > 0) alert(t('The line does not reach the plot: {length} lie between them. Check the coordinate systems and the survey points.', { length: showLength(gap, (m) => `${Math.round(m)} m`) }));
      if (size) note(size);
      points(o, t('Survey points…'));
    }
    else note(t('The coordinates are taken as positions on this plan, measured from its origin. Check that the line lies where it should.'));
    if (moved) {
      body.append(h('label', { class: 'parcel-check' }, replace, tn(moved, 'Also replace the corner you have moved by hand', 'Also replace the {n} corners you have moved by hand')));
      if (!replace.checked) note(tn(moved, 'The corner you have moved by hand stays where you put it.', 'The {n} corners you have moved by hand stay where you put them.'));
    }
    if (had && had.outline.length !== ring.length && Object.keys(had.setbacks.edges).length) note(t('The number of corners changes: check that each side\'s own setback is still on the right side.'));

    const copy = HouseDocument.parse(ed.doc!.toString()), before = copy.raw();
    try { write(copy); copy.house(); } catch (e) { return alert(refusalWords(e)); }
    try { assertCertainty(before, copy.raw()); } catch {
      return alert(t('The line you have is marked confirmed, so it is kept. To replace it, first untick what is confirmed with the Property line tool.'));
    }
    if (copy.toString() === ed.doc!.toString()) return void note(t('This is the line you already have.'));
    go.disabled = false;
  };

  const form = h('form', {}, h('h3', { id: 'parcel-import-title' }, t('Bring in the property line')),
    h('p', { class: 'parcel-note' }, fileName),
    ...(outlines.length > 1 ? [h('label', {}, t('Parcel in the file'), pick)] : []),
    ...(reg ? [] : [h('label', {}, t('Units in the file'), unit)]),
    ...(system ? [system.field] : []), body, h('div', { class: 'actions' }, cancel, go));
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog parcel-import', 'aria-labelledby': 'parcel-import-title' }, form) as HTMLDialogElement;
  pick.onchange = () => { chosen = Number(pick.value); replace.checked = false; draw(); };
  if (system) system.select.onchange = () => { ownSystem = system.select.value; convert(); names(); replace.checked = false; draw(); };
  unit.onchange = () => { units = unit.value as Units; draw(); };
  replace.onchange = () => { draw(); replace.focus(); };
  form.onsubmit = (e) => {
    e.preventDefault();
    if (go.disabled || ed.alternative !== null) return;
    const { write } = planned();
    dialog.close();
    if (ed.edit(write)) ed.toast(t('The property line was brought in.'));
  };
  cancel.onclick = () => dialog.close();
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onkeyup = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  draw();
  dialog.showModal();
}

const areaText = (ring: P2[]) => showArea(Math.abs(signedArea(ring)), (a) => `${Math.round(a)} m²`);
