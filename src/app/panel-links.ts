// The wall, stair and room-area rules in the inspector (#213): keep a distance to a parallel wall, keep a stair by
// a wall or over another stair, and a room's wanted area with "Move this wall to reach it". What exists for the
// selected thing is listed with Remove, as under House, Rules.
import { readConstraints, runConstraintOp, takePulled, type Constraint } from '../core/constraints.ts';
import { areaOf, isLink, roomAt, stairOf, wallOf, type LinkConstraint, type WallState } from '../core/constraints-links.ts';
import { assertCertainty } from '../core/certainty.ts';
import { areaWord, fieldLength, fieldUnit, showLength } from '../core/display-units.ts';
import { backsEdge, roomRing } from '../core/ops/room-follow.ts';
import { HouseDocument } from './document.ts';
import { refusalWords, type Editor, type Selection } from './editor.ts';
import { t } from './i18n.ts';
import { lengthInput } from './length-input.ts';
import { capital } from './link-words.ts';
import { h } from './panel.ts';
import { area, blockedWords, floorName, lookingElsewhere, wallNameAt as wallAt, wordsOf } from './rule-words.ts';

const builtOf = (ed: Editor) => { try { return ed.doc!.house(); } catch { return null; } };

/** A rule change, tried on a copy first: a refusal is said in plain words, naming the rule that pulls a locked or
 *  confirmed thing. The selection stays: a rule gives what it names an id. */
function change(ed: Editor, cmd: Record<string, unknown>): boolean {
  const copy = HouseDocument.parse(ed.doc!.toString()), at = ed.selection;
  try {
    runConstraintOp(copy, cmd);
    ed.states.guard(copy.raw());
    assertCertainty(ed.raw, copy.raw());
  } catch (e) {
    ed.toast(blockedWords(e, copy, takePulled(copy)) ?? refusalWords(e));
    return false;
  }
  const ok = ed.edit((d) => { runConstraintOp(d, cmd); });
  if (ok) again(ed, at);
  return ok;
}
const again = (ed: Editor, at: Selection | null) => { if (at?.src) ed.select(ed.selectionFrom({ src: at.src })); };

/** The distance a rule keeps, to change where it is shown: one step of undo. */
function distanceField(ed: Editor, c: Constraint, words: string): HTMLElement | null {
  if (!(c.kind === 'gap' || c.kind === 'parallel' || (c.kind === 'stair' && c.wall !== undefined))) return null;
  const was = fieldLength(+c.distance!);
  const input = h('input', { type: 'text', name: 'rule-distance', inputmode: 'decimal', 'aria-label': t('Distance of the rule: {rule}', { rule: words }) }) as HTMLInputElement;
  input.value = was;
  input.onchange = () => {
    const typed = lengthInput(input.value, { signed: c.kind !== 'parallel' });
    if (!typed.ok) { ed.toast(typed.message); input.value = was; return; }
    if (!change(ed, { op: 'constraint.set', id: c.id, distance: typed.metres })) input.value = was;
  };
  return h('label', { class: 'rule-distance' }, h('span', {}, t('Distance')), input, h('span', {}, fieldUnit()));
}

/** One rule with its distance and Remove, in the inspector and under House, Rules. */
export function ruleRow(ed: Editor, c: Constraint, shown = true): HTMLElement {
  const words = wordsOf(ed.doc, ed.raw, c);
  const b = h('button', { type: 'button', 'aria-label': t('Remove the rule: {rule}', { rule: words }) }, t('Remove')) as HTMLButtonElement;
  b.onclick = () => { const at = ed.selection; if (ed.edit((d) => { runConstraintOp(d, { op: 'constraint.remove', id: c.id }); })) again(ed, at); };
  const distance = distanceField(ed, c, words);
  return h('div', { class: 'rule' }, ...(shown ? [h('span', {}, words)] : []), ...(distance ? [distance] : []), b);
}

function chooser(name: string, label: string, options: [string, string][], pick: (value: string) => void): HTMLElement {
  const select = h('select', { name }) as HTMLSelectElement;
  select.append(h('option', { value: '' }, t('Choose…')));
  for (const [value, text] of options) select.append(h('option', { value }, text));
  select.onchange = () => { if (select.value) pick(select.value); };
  return h('label', { class: 'rule-pick' }, h('span', {}, label), select);
}

/** How much two spans along a direction share. */
const shared = (w: WallState, pts: [number, number][]) => {
  const along = (p: [number, number]) => (p[0] - w.a[0]) * w.u[0] + (p[1] - w.a[1]) * w.u[1];
  const s = pts.map(along);
  return Math.min(Math.max(...s), along(w.b)) - Math.max(Math.min(...s), 0);
};

function wallRules(ed: Editor, s: Selection): HTMLElement | null {
  const raw = ed.raw, house = builtOf(ed), me = wallOf(raw, house, s.src);
  if (!me || me.curved) return null;
  const same = (ref: unknown) => { const w = wallOf(raw, null, ref); return !!w && w.fi === me.fi && w.wi === me.wi; };
  const rules = readConstraints(raw).filter(isLink).filter((c) => (c.kind === 'parallel' && (same(c.a) || same(c.b))) || (c.kind === 'stair' && same(c.wall)));
  const floor = raw.floors[me.fi], near: { ref: string; wi: number; d: number }[] = [];
  (floor.walls ?? []).forEach((_: unknown, wi: number) => {
    const ref = `${floor.id}.walls[${wi}]`, w = wi === me.wi ? null : wallOf(raw, house, ref);
    if (!w || w.curved || Math.abs(me.u[0] * w.u[1] - me.u[1] * w.u[0]) > 0.005 || shared(me, [w.a, w.b]) < 0.1) return;
    const d = Math.abs((w.a[0] - me.a[0]) * me.n[0] + (w.a[1] - me.a[1]) * me.n[1]) - (w.t + me.t) / 2;
    if (d > 0.01) near.push({ ref, wi, d });
  });
  if (!rules.length && !near.length) return null;
  const el = h('fieldset', { 'data-links': 'wall' }, h('legend', {}, t('Rules')));
  for (const c of rules) el.append(ruleRow(ed, c));
  if (near.length) el.append(chooser('keep-parallel', t('Keep the distance to'),
    near.sort((a, b) => a.d - b.d).slice(0, 12).map((n) => [n.ref, `${capital(wallAt(raw, me.fi, n.wi))} · ${showLength(n.d)}`]),
    (ref) => change(ed, { op: 'constraint.add', kind: 'parallel', a: s.src, b: ref })));
  return el;
}

function stairRules(ed: Editor, s: Selection): HTMLElement | null {
  const raw = ed.raw, house = builtOf(ed), me = stairOf(raw, s.src);
  if (!me) return null;
  const same = (ref: unknown) => { const x = stairOf(raw, ref); return !!x && x.fi === me.fi && x.k === me.k; };
  const rules = readConstraints(raw).filter(isLink).filter((c) => c.kind === 'stair' && (same(c.stair) || same(c.other)));
  const floor = raw.floors[me.fi], options: [string, string][] = [];
  const [x0, y0, x1, y1] = me.rect as [number, number, number, number];
  const walls: { ref: string; wi: number; d: number }[] = [];
  (floor.walls ?? []).forEach((_: unknown, wi: number) => {
    const ref = `${floor.id}.walls[${wi}]`, w = wallOf(raw, house, ref);
    if (!w || w.curved) return;
    const k = Math.abs(w.u[1]) < 0.002 ? 1 : Math.abs(w.u[0]) < 0.002 ? 0 : null;
    if (k === null || shared(w, [[x0, y0], [x1, y1]]) < 0.1) return;
    const [lo, hi] = k ? [y0, y1] : [x0, x1];
    const d = ((lo + hi) / 2 >= w.a[k]! ? lo - w.a[k]! : w.a[k]! - hi) - w.t / 2;
    if (d > -0.05 && d < 3) walls.push({ ref, wi, d });
  });
  for (const n of walls.sort((a, b) => a.d - b.d).slice(0, 8)) options.push([`wall ${n.ref}`, `${capital(wallAt(raw, me.fi, n.wi))} · ${showLength(n.d)}`]);
  (raw.floors ?? []).forEach((f: any, fi: number) => {
    if (fi !== me.fi) (f?.stairs ?? []).forEach((_: unknown, k: number) => options.push([`other ${f.id}.stairs[${k}]`, t('The stair on {floor}', { floor: floorName(raw, fi) })]));
  });
  if (!rules.length && !options.length) return null;
  const el = h('fieldset', { 'data-links': 'stair' }, h('legend', {}, t('Rules')));
  for (const c of rules) el.append(ruleRow(ed, c));
  if (options.length) el.append(chooser('keep-stair', t('Keep aligned with'), options, (value) => {
    const [key, ref] = value.split(' ') as ['wall' | 'other', string];
    change(ed, { op: 'constraint.add', kind: 'stair', stair: s.src, [key]: ref });
  }));
  return el;
}

const SQUARE_FOOT = 0.09290304;

function roomRules(ed: Editor, s: Selection): HTMLElement | null {
  const raw = ed.raw, fi = Number(s.path[1]), ri = Number(s.path[3]), room = raw.floors?.[fi]?.rooms?.[ri];
  if (s.path[0] !== 'floors' || !room) return null;
  const floor = raw.floors[fi], ref = String(room.id ?? room.key);
  const rule = readConstraints(raw).find((c): c is LinkConstraint & { kind: 'area' } => c.kind === 'area' && roomAt(raw, c.room)?.fi === fi && roomAt(raw, c.room)?.ri === ri);
  const now = areaOf(ed.doc!, ref);
  if (now === null) return null;
  const scale = areaWord() === 'ft²' ? SQUARE_FOOT : 1;
  const input = h('input', { type: 'number', name: 'wanted-area', min: '0', step: 'any', placeholder: (now / scale).toFixed(1) }) as HTMLInputElement;
  if (rule) input.value = String(Math.round(rule.area / scale * 100) / 100);
  input.onchange = () => {
    const wanted = input.value.trim() === '' ? null : Number(input.value) * scale;
    if (wanted !== null && !(wanted > 0)) { ed.toast(t('Type an area above 0.')); return; }
    if (wanted === null && !rule) return;
    const ok = ed.edit((d) => {
      if (rule) runConstraintOp(d, { op: 'constraint.remove', id: rule.id });
      if (wanted !== null) runConstraintOp(d, { op: 'constraint.add', ...(rule ? { id: rule.id } : {}), kind: 'area', room: ref, floor: String(floor.id), area: wanted });
    });
    if (ok) again(ed, s);
  };
  const el = h('fieldset', { 'data-links': 'room' }, h('legend', {}, t('Wanted area')),
    h('label', { class: 'rule-pick' }, h('span', {}, t('Wanted area ({unit})', { unit: areaWord() })), input));
  if (!rule) return el;
  const diff = now - rule.area;
  el.append(h('div', { class: 'sub', 'data-area-diff': '' }, Math.abs(diff) < 0.05 ? t('The room is {now}, as wanted.', { now: area(now) })
    : diff < 0 ? t('The room is {now}: {diff} too small.', { now: area(now), diff: area(-diff) })
      : t('The room is {now}: {diff} too big.', { now: area(now), diff: area(diff) })));
  el.append(ruleRow(ed, rule, false));   // the line above says it; under House, Rules it is in words
  if (Math.abs(diff) < 0.05) return el;
  const ring = roomRing(room), house = builtOf(ed), options: [number, string][] = [];
  (floor.walls ?? []).forEach((_: unknown, wi: number) => {
    const w = wallOf(raw, house, `${floor.id}.walls[${wi}]`);
    if (ring && w && !w.curved && ring.some((a, i) => backsEdge({ old: [w.a, w.b], thickness: w.t }, a, ring[(i + 1) % ring.length]!))) options.push([wi, capital(wallAt(raw, fi, wi, ri))]);   // seen from this room
  });
  if (!options.length) return el;
  const select = h('select', { name: 'reach-wall' }) as HTMLSelectElement;
  for (const [wi, text] of options) select.append(h('option', { value: `${floor.id}.walls[${wi}]` }, text));
  const go = h('button', { type: 'button', 'data-act': 'reach-area' }, t('Move this wall to reach {area}', { area: area(rule.area) })) as HTMLButtonElement;
  go.onclick = () => { change(ed, { op: 'room.reach-area', room: ref, floor: String(floor.id), wall: select.value }); };
  el.append(h('label', { class: 'rule-pick' }, h('span', {}, t('Wall to move')), select), go);
  return el;
}

/** The rules part of the inspector for a wall, stair or room; null for anything else. */
export function linkSection(ed: Editor, s: Selection): HTMLElement | null {
  if (lookingElsewhere(ed)) return null;
  return s.kind === 'wall' ? wallRules(ed, s) : s.kind === 'stair' ? stairRules(ed, s) : s.kind === 'room' ? roomRules(ed, s) : null;
}
