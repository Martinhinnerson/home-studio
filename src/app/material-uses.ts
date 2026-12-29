// The Materials tab's "where used" page and safe replace (#449). The places a material is on walls and floors come
// from a preview of material.replace itself, so what the list and the dialog say is what the command does; the other
// places that name it (furniture, roofs, the site …) are listed beside them.
import { showArea } from '../core/display-units.ts';
import type { HouseDocument, Path } from '../core/document.ts';
import { materialRefs } from '../core/material-catalogue.ts';
import { replaceMaterial, type ReplaceChange, type ReplaceResult, type ReplaceSkip } from '../core/ops/material-replace.ts';
import { uids } from '../core/normalize.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { materialField } from './materials-library.ts';
import type { Editor, Selection } from './editor.ts';
import { msg, t, tn } from './i18n.ts';

export interface Place {
  /** The path in the file, dotted. */
  path: string;
  /** The rooms it shows in (or the floor, or the part of the house): the list's heading. */
  where: string;
  /** What it is there: "Floor", "Wall, north side", an item's name. */
  what: string;
  /** m², for walls and floors. */
  area?: number;
  /** What choosing it selects: an element's src or an item's uid. Missing: nothing to select. */
  target?: { src?: string; uid?: string };
}
export interface Places {
  /** Walls, room floors and façades: what Replace changes. */
  surfaces: Place[];
  /** Everything else that names it: Replace leaves these. */
  others: Place[];
}

const SIDES: Record<string, string> = { n: msg('Wall, north side'), s: msg('Wall, south side'), e: msg('Wall, east side'), w: msg('Wall, west side') };

/** A path of the file as a row of the list. */
function placeAt(raw: any, path: string, change?: ReplaceChange): Place {
  const p = path.split('.');
  const floors: any[] = Array.isArray(raw?.floors) ? raw.floors : [];
  const floor = p[0] === 'floors' ? floors[Number(p[1])] : undefined;
  const sec = floor ? String(floor.id) : p[0]!;
  const [list, index] = floor ? [p[2], p[3]] : [p[1], p[2]];
  const level = floor && floors.length > 1 ? String(floor.name ?? floor.id) : '';
  const out: Place = { path, where: '', what: '' };
  const rooms = change?.rooms?.length ? change.rooms.join(', ') : '';
  const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');
  if (change?.area) out.area = change.area;
  if (floor && list === 'rooms' && index !== undefined) {
    const room = floor.rooms?.[Number(index)];
    out.where = join(String(room?.name || room?.key || index), level);
    out.what = p[4] === 'ceiling' ? t('Ceiling|surface') : t('Floor');
    out.target = { src: `${sec}.rooms[${index}]` };
  } else if (floor && list === 'walls' && index !== undefined) {
    const side = p[4] === 'finish' ? SIDES[p[5]!] : undefined;
    out.where = join(rooms || (change ? t('Not facing a room') : t('Walls')), level);
    out.what = p[4] === 'facade' ? t('Façade') : p[4] === 'plinth' ? t('Plinth') : p[4] === 'corner_boards' ? t('Corner boards') : side ? t(side) : t('Wall');
    out.target = { src: `${sec}.walls[${index}]` };
  } else if (floor && (list === 'facade' || list === 'plinth')) {
    out.where = level || String(floor.name ?? floor.id);
    out.what = list === 'facade' ? t('Façade') : t('Plinth');
  } else if (list === 'corner_boards' || p[0] === 'corner_boards') {   // #885
    out.where = floor ? level || String(floor.name ?? floor.id) : t('This house');
    out.what = t('Corner boards');
  } else if (p[0] === 'materials') {
    out.where = t('Materials');
    out.what = t('{id} is based on it', { id: p[1]! });
  } else {
    out.where = level || (floor ? t('Items') : p[0] === 'site' ? t('Whole plot') : p[0] === 'roofs' || p[0] === 'roof' ? t('Roof') : t('This house'));
    let node: any = raw;
    let named: any;
    for (const k of p.slice(0, -1)) { node = node?.[k]; if (node?.name || node?.type) named = node; }
    out.what = String(named?.name ?? named?.type ?? p.slice(floor ? 2 : 1).join(' ')) || path;
    if (list !== undefined && index !== undefined && /^\d+$/.test(index)) {
      const key = `${sec}|${list}|${index}`;
      const uid = [...uids(raw)].find(([k]) => k === key)?.[1];
      out.target = uid ? { uid } : { src: `${sec}.${list}[${index}]` };
    } else if (list !== undefined && /^\d+$/.test(list)) out.target = { src: `${sec}[${list}]` };
  }
  return out;
}

function preview(doc: HouseDocument, from: string, to: string, scope?: unknown): ReplaceResult {
  return replaceMaterial(doc, { from, to, scope, preview: true });
}

/** Every place that uses `id`. */
export function materialPlaces(doc: HouseDocument, id: string): Places {
  const raw = doc.raw();
  let changes: ReplaceChange[] = [];
  try { changes = preview(doc, id, id === '#000001' ? '#000002' : '#000001').changes; } catch { /* a house that cannot be built: the file's own places only */ }
  const surfaces = changes.map((c) => placeAt(raw, c.path, c));
  const seen = new Set(changes.map((c) => c.path));
  const others = materialRefs(raw, id).map((p: Path) => p.join('.')).filter((p) => !seen.has(p)).map((p) => placeAt(raw, p));
  return { surfaces, others };
}

export const selectionAt = (ed: Editor, p: Place): Selection | null => (p.target ? ed.selectionFrom(p.target) : null);

/** The command's reason for leaving a place, in the editor's language. */
function reason(s: ReplaceSkip): string {
  let m = /also faces (.*), outside the scope$/.exec(s.reason);
  if (m) return t('This face also faces {rooms}, outside the chosen part', { rooms: m[1]! });
  m = /^another paint: (.*), not (.*?) \(/.exec(s.reason);
  if (m) return t('Another paint ({a}, not {b}): different paint codes are never merged', { a: m[1]!, b: m[2]! });
  if (s.reason.startsWith('another material with the same name')) return t('Another material with the same name');
  if (s.reason.startsWith('another material with the same colour')) return t('Another material with the same colour');
  return s.reason;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const x = document.createElement(tag);
  if (cls) x.className = cls;
  if (text) x.textContent = text;
  return x;
};
const areaText = (a?: number) => (a ? showArea(a, (v) => `${v.toFixed(1)} m²`) : '');

/** Rows grouped under where they are; `choose` makes the selectable ones buttons; `note` adds a second line. */
export function placeList(places: Place[], choose?: (p: Place) => (() => void) | null, note?: (p: Place) => string): HTMLElement {
  const box = el('div', 'places');
  const groups = new Map<string, Place[]>();
  for (const p of places) groups.set(p.where, [...(groups.get(p.where) ?? []), p]);
  for (const [where, rows] of groups) {
    const ul = el('ul');
    for (const p of rows) {
      const li = el('li');
      li.dataset.path = p.path;
      const pick = choose?.(p);
      const row = pick ? el('button') : el('span');
      if (row instanceof HTMLButtonElement) { row.type = 'button'; row.onclick = pick!; row.setAttribute('aria-label', `${p.what}, ${where}`); }
      row.className = 'place';
      row.append(el('span', '', p.what), el('small', '', areaText(p.area)));
      li.append(row);
      const extra = note?.(p);
      if (extra) li.append(el('small', 'why', extra));
      ul.append(li);
    }
    box.append(el('h5', '', where), ul);
  }
  return box;
}

/** "Replace…": choose what takes `from`'s place and where; the dialog lists what would change, then one undo step does it. */
export function replaceDialog(ed: Editor, from: string, name: string, done: () => void): void {
  const doc = ed.doc!;
  const places = materialPlaces(doc, from);
  const dialog = el('dialog', 'sheet-dialog');
  dialog.id = 'replace-material';
  const form = el('form');
  form.method = 'dialog';
  let chosen = '';       // the field shows the material's name; the commit gives its id
  const field = materialField(ed, { id: 'replace-with', label: t('Replace with'), value: '', placeholder: t('Choose a material'), commit: (value) => { chosen = value; update(); } });
  const with_ = el('div', 'replace-with');
  const label = el('label', '', t('Replace with'));
  label.htmlFor = 'replace-with';
  with_.append(label, ...field.nodes);

  // where: the whole house, one floor, or one of the rooms it is in
  const scope = el('select');
  const scopes: unknown[] = [undefined];
  scope.append(new Option(t('Whole house'), '0'));
  const add = (text: string, value: unknown) => { scope.append(new Option(text, String(scopes.length))); scopes.push(value); };
  const raw = doc.raw() as any;
  const used = new Set(places.surfaces.map((p) => p.path.split('.')[1]));
  (raw.floors ?? []).forEach((f: any, i: number) => {
    if (!used.has(String(i))) return;
    if (raw.floors.length > 1) add(t('Floor: {name}', { name: f.name ?? f.id }), { floor: f.id });
    for (const r of f.rooms ?? []) {
      const room = r.name || r.key;
      if (room && places.surfaces.some((p) => p.path.startsWith(`floors.${i}.`) && p.where.split(' · ')[0]!.split(', ').includes(room))) add(t('Room: {name}', { name: room }), { floor: f.id, rooms: [room] });
    }
  });
  const scopeRow = el('label', '', t('Where'));
  scopeRow.append(scope);

  const result = el('div', 'replace-preview');
  result.setAttribute('aria-live', 'polite');
  const alert = el('p');
  alert.setAttribute('role', 'alert');
  const actions = el('div', 'actions');
  const cancel = el('button', '', t('Cancel'));
  cancel.type = 'button';
  cancel.onclick = () => dialog.close();
  const ok = el('button', 'primary', t('Replace'));
  ok.type = 'submit';
  actions.append(cancel, ok);

  let shown: ReplaceResult | null = null;
  const update = () => {
    const to = chosen, where = scopes[Number(scope.value)];
    result.replaceChildren();
    alert.textContent = '';
    ok.disabled = true;
    shown = null;
    if (!to) return;
    try { shown = preview(doc, from, to, where); }
    catch (e) { alert.textContent = to === from ? t('Choose another material than the one you replace.') : (e as Error).message; return; }
    const changes = shown.changes.map((c) => placeAt(raw, c.path, c));
    const head = el('h4', '', changes.length ? tn(changes.length, '{n} place changes', '{n} places change') : t('Nothing would change'));
    result.append(head, placeList(changes));
    const skipped = shown.skipped.map((s) => ({ place: places.surfaces.find((p) => p.path === s.path) ?? placeAt(raw, s.path), why: reason(s) }));
    const why = new Map(skipped.map((s) => [s.place.path, s.why]));
    const left = [...skipped.map((s) => s.place), ...(where ? [] : places.others.filter((p) => !why.has(p.path)))];
    if (left.length) {
      result.append(el('h4', '', tn(left.length, '{n} place stays as it is', '{n} places stay as they are')),
        placeList(left, undefined, (p) => why.get(p.path) ?? t('Replace changes walls, room floors and ceilings only')));
    }
    if (where) result.append(el('p', 'muted', t('Places outside the chosen part stay as they are.')));
    ok.disabled = !changes.length;
  };
  scope.onchange = update;
  form.onsubmit = (ev) => {
    ev.preventDefault();
    if (!shown?.changes.length) return;
    const command = { op: 'material.replace', from, to: shown.to, scope: scopes[Number(scope.value)] } as EditCommand;
    const n = shown.changed;
    if (ed.edit((d) => { applyCommands(d as unknown as HouseDocument, [command]); })) {
      dialog.close();
      done();
      ed.toast(tn(n, 'Replaced the material in {n} place', 'Replaced the material in {n} places'));
    } else alert.textContent = t('It could not be replaced.');
  };
  form.append(el('h3', '', t('Replace {name}', { name })), with_, scopeRow, result, alert, actions);
  dialog.append(form);
  dialog.onkeydown = (e) => e.stopPropagation();
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  update();
  dialog.showModal();
}
