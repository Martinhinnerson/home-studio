// "Bring in from a file…" for the property line (#653): the files `import-parcel` takes (GeoJSON, CSV or text), shown
// on the plan with their area and side lengths before anything changes. The file is read in the page and sent
// nowhere; only the corners in the house's metres go into the house, as one step of undo.
import { assertCertainty } from '../core/certainty.ts';
import { showArea } from '../core/display-units.ts';
import { HouseDocument } from '../core/document.ts';
import type { House, P2 } from '../core/spec.ts';
import { houseFootprints, outlineProblem, signedArea } from '../geom/setbacks.ts';
import { localCorners, placeProblem, writeImportedParcel } from '../io/parcel-import.ts';
import { detectUnits, fromSpec, importParcel, parseOutlines, type FileOutline, type Registration, type Units } from '../io/registration.ts';
import { askCareful } from './ask-dialog.ts';
import { refusalWords, type Editor } from './editor.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';
import { sideText } from './tool-parcel.ts';

const MAX_BYTES = 5_000_000, MAX_CORNERS = 2000, MAX_PARCELS = 500;

const refuse = (why: string) => void askCareful(t('The file was not brought in'), [why, t('Nothing in the house has changed.')], null);
const takes = () => t('Choose a GeoJSON file, or a CSV or text file with one corner on each row: x, y.');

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
    preview(ed, file.name, found);
  };
  document.body.append(input);     // in the page, so that a test can give it a file
  input.click();
}

const problemText = (p: 'degrees' | 'unregistered' | 'misfit'): string =>
  p === 'degrees' ? t('The corners are latitude and longitude, which cannot be placed on the plan. Ask for the file in the survey system, in metres (in Sweden SWEREF 99).')
    : p === 'unregistered' ? t('The corners are survey coordinates, and the house does not say where its plan lies in that system. It needs a survey registration: at least two points known both on the plan and in the survey, added with “home-studio register” on the command line.')
      : t('With the house\'s survey points the corners land more than 5 km away. The file is probably in another system or unit than the survey points.');

function preview(ed: Editor, fileName: string, outlines: FileOutline[]): void {
  const house = (): House => ed.doc!.house();
  const registered = house().site.registration;
  let reg: Registration | null = null;
  try { reg = registered ? fromSpec(registered) : null; } catch { return refuse(t('The survey could not be read.')); }

  let chosen = outlines.length === 1 ? 0 : -1;
  let units: Units | null = null;       // the person's choice; else read from the size of the outline
  const unitsOf = (o: FileOutline): Units => reg?.units ?? units ?? detectUnits(o.points).units;

  const pick = h('select', { id: 'parcel-pick' }, h('option', { value: '-1' }, t('Choose…'))) as HTMLSelectElement;
  outlines.forEach((o, i) => {
    const ring = localCorners(o.points, reg, unitsOf(o)), size = placeProblem(o.points, reg, unitsOf(o)) ? '' : `, ${areaText(ring)}`;
    pick.append(h('option', { value: String(i) }, `${o.name ?? t('Parcel {n}', { n: i + 1 })}${size}`));
  });
  pick.value = String(chosen);
  const unit = h('select', { id: 'parcel-units' }, ...(['m', 'mm', 'cm', 'ft'] as const).map((u) => h('option', { value: u }, { m: t('Metres'), mm: t('Millimetres'), cm: t('Centimetres'), ft: t('Feet') }[u]))) as HTMLSelectElement;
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
  const draw = () => {
    body.textContent = '';
    const had = house().site.parcel;
    go.textContent = had ? t('Replace the line') : t('Add the line');
    go.disabled = true;
    const alert = (text: string) => body.append(h('p', { role: 'alert', 'data-parcel-problem': '' }, text));
    const o = outlines[chosen];
    if (o) unit.value = unitsOf(o);
    if (!o) { body.append(plot(house(), outlines.filter((x) => !placeProblem(x.points, reg, unitsOf(x))).map((x) => localCorners(x.points, reg, unitsOf(x))), null)); return; }
    const problem = placeProblem(o.points, reg, unitsOf(o));
    if (problem) return alert(problemText(problem));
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
    if (reg) note(t('Placed with the house\'s survey points.'));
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
    body, h('div', { class: 'actions' }, cancel, go));
  const dialog = h('dialog', { class: 'sheet-dialog ask-dialog parcel-import', 'aria-labelledby': 'parcel-import-title' }, form) as HTMLDialogElement;
  pick.onchange = () => { chosen = Number(pick.value); replace.checked = false; draw(); };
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

/** The plot from above, north as on the plan: buildings, the line there is (dashed) and the file's line or lines. */
function plot(house: House, rings: P2[][], old: P2[] | null): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const buildings = houseFootprints(house).map((f) => f.poly ?? []).filter((p) => p.length > 2);
  const all = [...rings.flat(), ...(old ?? []), ...buildings.flat()];
  if (!all.length) return svg;
  const x0 = Math.min(...all.map((p) => p[0])), x1 = Math.max(...all.map((p) => p[0]));
  const y0 = Math.min(...all.map((p) => p[1])), y1 = Math.max(...all.map((p) => p[1]));
  const size = Math.max(x1 - x0, y1 - y0) || 1, pad = size * 0.08;
  svg.setAttribute('viewBox', `${x0 - pad} ${-y1 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('The property line on the plot'));
  const shape = (ring: P2[], cls: string) => {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', `M${ring.map((p) => `${p[0]} ${-p[1]}`).join('L')}Z`);
    path.setAttribute('class', cls);
    svg.append(path);
  };
  for (const b of buildings) shape(b, 'house');
  if (old) shape(old, 'old');
  for (const ring of rings) shape(ring, 'new');
  // side numbers, as in the list under the drawing
  if (rings.length === 1 && rings[0]!.length <= 30) rings[0]!.forEach((a, i, ring) => {
    const b = ring[(i + 1) % ring.length]!, text = document.createElementNS(NS, 'text');
    text.setAttribute('x', String((a[0] + b[0]) / 2));
    text.setAttribute('y', String(-(a[1] + b[1]) / 2));
    text.setAttribute('font-size', String(size * 0.055));
    text.textContent = String(i + 1);
    svg.append(text);
  });
  return svg;
}
