// A selected ramp (site.ramps[i], #122) in the Properties tab (#771): its name, length, drop and slope; its centre
// line as a list of points, each with x, y and its level (the surface's height above the garden's level), and
// the slope of each stretch; its width and surface; its walls (which sides, height, thickness, material). Every
// change is one ramp.set (src/core/ops/ramp.ts) through applyCommands: one undo step, the op `home-studio edit` runs.
// The points are also dragged on the plan with the Select tool (tool-site.ts), and the levels in the ground profile.

import { fieldUnit, showLength } from '../core/display-units.ts';
import { rampLength, rampSlope } from '../core/outbuild.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, type Refusal } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import { h } from './panel.ts';
import type { SiteUi } from './panel-site.ts';
import { pointRows } from './panel-points.ts';
import { removeRampPoint, segmentSlopes } from './ramp-logic.ts';
import { groundProfile } from './ground-profile.ts';
import { t } from './i18n.ts';

type P = [number, number];
const pct = (n: number) => String(Math.round(n * 10) / 10);
export const isRampPath = (path: readonly (string | number)[]): boolean => path[0] === 'site' && path[1] === 'ramps' && typeof path[2] === 'number' && path.length === 3;

/** One ramp.set: one undo step; a refusal comes back for the field to show. */
const run = (ed: Editor, i: number, fields: Record<string, unknown>): Refusal | undefined =>
  editRefusal(ed, ed.edit((d) => { applyCommands(d, [{ op: 'ramp.set', ramp: `site.ramps[${i}]`, ...fields } as EditCommand]); }));

/** A metres field (signed when `signed`), committing through `apply` when the number changed. */
function metres(id: string, label: string, value: number | undefined, apply: (n: number) => Refusal | undefined, placeholder = '', tag = ''): HTMLElement {
  const field = numberField({ unit: 'm', id, label, value: value === undefined ? '' : fmt(value), placeholder, required: true, ambiguousAbove: 1000,
    commit: (v) => { const n = Math.round(v! * 1000) / 1000; return n === value ? undefined : apply(n); } });
  field.input.style.width = '4.2em';
  const box = h('span', { class: 'unit' }, field.input, h('i', {}, fieldUnit()), field.nodes[field.nodes.length - 1]!);
  return tag ? h('span', { class: 'ramp-field', style: 'display:inline-flex;align-items:center;gap:3px;margin-right:4px' }, h('small', {}, tag), box) : box;
}

export function rampSections(ui: SiteUi, s: Selection, v: any): boolean {
  const ed = ui.ed, i = Number(s.path[2]), built = ed.house?.site.ramps?.[i];
  if (!built) return false;
  // the file's own points and levels (the built house may lag an edit by a build)
  const fresh = Array.isArray(v.points) && Array.isArray(v.levels) && v.points.length === v.levels.length;
  const pts: P[] = (fresh ? v.points : built.points).map((p: number[]) => [+p[0]!, +p[1]!] as P), levels: number[] = (fresh ? v.levels : built.levels).map(Number);
  const w = v.walls && typeof v.walls === 'object' ? v.walls : {};
  const walls = v.walls === false ? null : { ...(built.walls ?? { height: 0.3, thickness: 0.2, material: 'concrete', sides: 'both' as const }), ...w };
  const r = { ...built, points: pts, levels, width: typeof v.width === 'number' ? v.width : built.width, walls };
  const set = (fields: Record<string, unknown>) => run(ed, i, fields);
  const name = h('input', { type: 'text', value: typeof v.name === 'string' ? v.name : '', placeholder: t('Ramp'), 'data-ramp-name': '' }) as HTMLInputElement;
  name.onchange = () => { const x = name.value.trim(); if (x && x !== v.name) set({ name: x }); };
  const drop = Math.round((levels[0]! - levels[levels.length - 1]!) * 100) / 100;
  ui.add(t('Ramp'),
    ui.row(t('Name'), name),
    ui.row(t('Length'), h('span', { class: 'ro' }, showLength(Math.round(rampLength(r) * 100) / 100))),
    ui.row(t('Drop'), h('span', { class: 'ro', 'data-ramp-drop': '' }, `${showLength(drop)} · ${t('{n} % steepest', { n: pct(rampSlope(r)) })}`)));
  // the centre line: a row per point, from the top end down
  const slopes = segmentSlopes(pts, levels);
  const list = h('div', { class: 'oplist', 'data-ramp-points': '' });
  pts.forEach((p, k) => {
    const x = h('button', { title: t('Remove this point'), 'aria-label': t('Remove point {n}', { n: k + 1 }), 'data-ramp-remove': String(k) }, '×') as HTMLButtonElement;
    x.disabled = pts.length <= 2;
    x.onclick = () => { const r = removeRampPoint(pts, levels, k); if (r) set({ points: r.points, levels: r.levels }); };
    const at = (axis: 0 | 1) => (n: number) => set({ points: pts.map((q, j) => (j === k ? (axis ? [q[0], n] : [n, q[1]]) : q)) });
    const row = ui.row(t('Point {n}', { n: k + 1 }),
      metres(`ramp-${i}-x${k}`, t('x of point {n}', { n: k + 1 }), p[0], at(0), '', 'x'),
      metres(`ramp-${i}-y${k}`, t('y of point {n}', { n: k + 1 }), p[1], at(1), '', 'y'),
      metres(`ramp-${i}-level${k}`, t('Level at point {n}', { n: k + 1 }), levels[k], (n) => set({ levels: levels.map((l, j) => (j === k ? n : l)) }), '', t('level')),
      x);
    row.dataset.rampPoint = String(k);
    list.append(row);
    if (k < slopes.length) list.append(h('div', { class: 'sub', 'data-ramp-slope': String(k) }, t('{n} % down to point {m}', { n: pct(slopes[k]!), m: k + 2 })));
  });
  const profile = h('button', { 'data-ramp-profile': '', title: t('The ground along the ramp, with a handle at each point to drag its level') }, t('Ground profile along it')) as HTMLButtonElement;
  profile.onclick = () => groundProfile(ed).open(pts);
  ui.add(t('Centre line'), h('div', { class: 'sub' }, t('x, y and the level (above the garden\'s level) of each point, from the top end down. On the plan: drag a point to move it.')), list, ...pointRows(ui), profile);
  ui.add(t('Size'),
    ui.row(t('Width'), metres(`ramp-${i}-width`, t('Width'), r.width, (n) => set({ width: n }))),
    ui.row(t('Surface'), ...ui.mat([...s.path, 'material'], v.material, 'pavers')));
  const sides = walls ? walls.sides ?? 'both' : '';
  ui.add(t('Walls'),
    ui.row(t('Walls'), ui.seg([['', t('None')], ['both', t('Both sides')], ['left', t('Left|side')], ['right', t('Right|side')]], sides, (k) => void set(k ? (walls ? { wall_sides: k === 'both' ? null : k } : { walls: true, ...(k === 'both' ? {} : { wall_sides: k }) }) : { walls: false }))),
    walls && ui.row(t('Wall height'), metres(`ramp-${i}-wall-height`, t('Wall height'), walls.height, (n) => set({ wall_height: n }))),
    walls && ui.row(t('Wall thickness'), metres(`ramp-${i}-wall-thickness`, t('Wall thickness'), walls.thickness, (n) => set({ wall_thickness: n }))),
    walls && ui.row(t('Wall material'), ...ui.mat([...s.path, 'walls', 'material'], v.walls?.material, 'concrete')),
    walls && h('div', { class: 'sub' }, t('Left and right looking down the ramp. The height is above the ground beside it.')));
  return true;
}
