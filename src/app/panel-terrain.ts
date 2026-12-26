// The terrain in the inspector (#154, docs/terrain-plan.md): a selected spot height, contour line or pad in the
// Properties tab (name, height, where, closed and flat), and the House tab's Ground section at the Site level
// (the plot's corner heights, the "falls X m towards ..." slope helper and the list of controls). Every change
// is one terrain.* command (src/core/ops/terrain.ts) through applyCommands: one undo step.

import { fieldUnit, showLength, saidIn } from '../core/display-units.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import { editRefusal, numberField, readNumber, type Refusal } from './controls.ts';
import type { Editor, Selection } from './editor.ts';
import { fmt } from './inspector.ts';
import { h } from './panel.ts';
import { bringInHeights } from './heights-import.ts';
import type { SiteUi } from './panel-site.ts';
import { cornersSlope, DIR_NAMES, DIRS, slopeCorners, type Dir } from './terrain-edit.ts';
import { suggestRetaining } from './tool-retaining.ts';
import { msg, t } from './i18n.ts';

const CORNERS = ['SW', 'SE', 'NE', 'NW'];
const CORNER: Record<string, [string, string]> = {
  SW: [msg('SW'), msg('SW corner height')], SE: [msg('SE'), msg('SE corner height')], NE: [msg('NE'), msg('NE corner height')], NW: [msg('NW'), msg('NW corner height')],
};

/** Run one command: one undo step (a refusal shows as the editor's toast and changes nothing). */
const run = (ed: Editor, c: Record<string, unknown>): boolean => ed.edit((d) => { applyCommands(d, [c as EditCommand]); });

/** A shared number field in metres (controls.ts) that runs `apply` with the new number, rounded to mm. A
 *  coordinate may be over 50 m, so only a unit says cm. */
function numField(value: number | undefined, label: string, id: string, apply: (n: number) => Refusal | undefined, placeholder = ''): HTMLElement[] {
  const shown = value === undefined || !Number.isFinite(value) ? '' : fmt(value);
  const field = numberField({
    unit: 'm', id, label, value: shown, placeholder, required: true, ambiguousAbove: 1000,
    commit: (v) => {
      const n = Math.round(v! * 1000) / 1000;
      return n === value ? undefined : apply(n);
    },
  });
  return [h('span', { class: 'unit' }, field.input, h('i', {}, fieldUnit())), field.nodes[field.nodes.length - 1]!];
}

/** The sections of a selected terrain control (site.terrain.points[i] or lines[i]). */
export function terrainSections(ui: SiteUi, s: Selection, v: any): boolean {
  const ed = ui.ed, point = s.path[2] === 'points', src = `site.terrain.${s.path[2]}[${s.path[3]}]`;
  const set = (fields: Record<string, unknown>) => run(ed, point ? { op: 'terrain.point.set', point: src, ...fields } : { op: 'terrain.line.set', line: src, ...fields });
  const typed = (fields: Record<string, unknown>) => editRefusal(ed, set(fields));
  const built = point ? ed.house?.site.terrain?.points[Number(s.path[3])] : ed.house?.site.terrain?.lines[Number(s.path[3])];
  const name = h('input', { type: 'text', value: typeof v.name === 'string' ? v.name : '', placeholder: built?.name ?? (point ? t('Point {n}', { n: Number(s.path[3]) + 1 }) : v.flat ? t('Pad {n}', { n: Number(s.path[3]) + 1 }) : t('Line {n}', { n: Number(s.path[3]) + 1 })), 'data-terrain-name': '' }) as HTMLInputElement;
  name.onchange = () => { const x = name.value.trim(); if (x !== (v.name ?? '')) set({ name: x || null }); };
  const what = point ? t('Spot height') : v.flat ? t('Pad') : t('Contour line');
  ui.add(what,
    ui.row(t('Name'), name),
    ui.row(t('Height'), ...numField(Number(v.h), t('Height above the garden\'s level'), `${src}-h`, (n) => typed({ h: n }))),
    h('div', { class: 'sub' }, saidIn(t('Metres above the garden\'s level (grade {g} m).', { g: fmt(ed.house?.site.grade ?? 0) }), [[fmt(ed.house?.site.grade ?? 0), ed.house?.site.grade ?? 0]]) + (point ? '' : t(' Every point on the line is at this height.'))));
  if (point) {
    const at: number[] = Array.isArray(v.at) ? v.at.map(Number) : [0, 0];
    ui.add(t('Where'),
      ui.row(t('At'), ...numField(at[0], 'x', `${src}-x`, (n) => typed({ at: [n, at[1]] })), ...numField(at[1], 'y', `${src}-y`, (n) => typed({ at: [at[0], n] }))));
    return true;
  }
  const closed = v.closed === true, flat = v.flat === true, pts: number[][] = Array.isArray(v.points) ? v.points : [];
  ui.add(t('Shape'),
    ui.row(t('Line'), ui.seg([['open', t('Open|line')], ['closed', t('Closed')]], closed ? 'closed' : 'open', (k) => {
      if ((k === 'closed') === closed) return;
      if (k === 'closed' && pts.length < 3) return void ed.toast(t('A closed line needs at least three points.'));
      set(k === 'closed' ? { closed: true } : { closed: null, flat: null });
    })),
    closed && ui.row(t('Inside'), ui.seg([['slope', t('Slopes')], ['flat', t('Flat')]], flat ? 'flat' : 'slope', (k) => {
      if ((k === 'flat') !== flat) set({ flat: k === 'flat' ? true : null });
    })),
    ui.row(t('Points'), h('span', { class: 'ro' }, String(pts.length))),
    h('div', { class: 'sub' }, t('On the plan, with Select or the Terrain tool: drag a vertex, Alt-click a vertex to remove it, Alt-click the line to add one.')));
  // #771: each point typed; an imported line edited here is the owner's own from then on (a new file leaves it)
  const list = h('div', { class: 'oplist', 'data-terrain-points': '' });
  if (pts.length <= 40) pts.forEach((q, k) => {     // a long traced line is edited on the plan only
    const x = h('button', { title: t('Remove this point'), 'aria-label': t('Remove point {n}', { n: k + 1 }) }, '×') as HTMLButtonElement;
    x.disabled = pts.length <= (closed ? 3 : 2);
    x.onclick = () => void set({ points: pts.filter((_, j) => j !== k) });
    const move = (axis: 0 | 1) => (n: number) => typed({ points: pts.map((p, j) => (j === k ? (axis ? [p[0], n] : [n, p[1]]) : p)) });
    list.append(ui.row(t('Point {n}', { n: k + 1 }), ...numField(Number(q[0]), t('x of point {n}', { n: k + 1 }), `${src}-x${k}`, move(0)), ...numField(Number(q[1]), t('y of point {n}', { n: k + 1 }), `${src}-y${k}`, move(1)), x));
  });
  ui.add(t('Points'), list, v.source === 'import' ? h('div', { class: 'sub', 'data-terrain-imported': '' }, t('From a heights file. Change it and it is yours: bringing in a new file leaves it as you made it.')) : null);
  return true;
}

/** The House tab at the Site level: the ground's shape (corners, the slope helper, the controls). */
export function terrainOverview(el: HTMLElement, ed: Editor): void {
  const site = ed.house?.site, raw = ed.raw?.site?.terrain;
  if (!site) return;
  const sec = h('section', { class: 'room-list terrain-ground', 'aria-label': t('Ground') });
  sec.append(h('h4', {}, t('Ground')));
  const corners: number[] | null = Array.isArray(raw?.corners) && raw.corners.length === 4 ? raw.corners.map(Number) : null;
  sec.append(h('div', { class: 'sub' }, saidIn(t('Heights in metres above the garden\'s level (grade {g} m) at the plot\'s corners: a plain slope. Points, contour lines and pads: the Terrain tool.', { g: fmt(site.grade) }), [[fmt(site.grade), site.grade]])));
  const file = h('button', { 'data-terrain-act': 'import', title: t('Heights from a survey or a map agency, placed on the plot by the survey points') }, t('Bring in heights from a file…')) as HTMLButtonElement;
  file.onclick = () => bringInHeights(ed);
  sec.append(file);
  // the four corners, laid out as the plot is: north above south
  const cornerField = (k: number) => {
    const [box, error] = numField(corners?.[k], t(CORNER[CORNERS[k]!]![1]), `terrain-corner-${CORNERS[k].toLowerCase()}`, (n) => {
      const next = (corners ?? [0, 0, 0, 0]).slice();
      next[k] = n;
      return editRefusal(ed, run(ed, { op: 'terrain.set', corners: next }));
    }, '0');
    box!.querySelector('input')!.setAttribute('data-corner', CORNERS[k].toLowerCase());
    return h('label', { class: 'corner' }, h('span', {}, t(CORNER[CORNERS[k]!]![0])), box!, error!);
  };
  const grid = h('div', { class: 'terrain-corners', style: 'display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;margin:4px 0' },
    cornerField(3), cornerField(2), cornerField(0), cornerField(1));
  sec.append(grid);
  // the slope helper: falls X m towards a side, level at the house
  const now = cornersSlope(corners);
  const fallRule = { unit: 'm', required: true } as const;
  const fallField = numberField({ ...fallRule, id: 'terrain-fall', label: t('Fall across the plot'), value: now ? fmt(now.fall) : '', placeholder: '1', commit: () => {} });
  const fall = fallField.input, fallError = fallField.nodes[fallField.nodes.length - 1]!;
  fall.style.width = '4em';
  const dir = h('select', { 'aria-label': t('Towards'), id: 'terrain-towards' }) as HTMLSelectElement;
  for (const d of DIRS) dir.append(new Option(t(DIR_NAMES[d]), d));
  dir.value = now?.dir ?? 's';
  const apply = h('button', { id: 'terrain-slope-apply', title: t('Set the corners to this slope; the ground stays level with the garden at the house') }, t('Apply')) as HTMLButtonElement;
  apply.onclick = () => {
    const r = readNumber(fall.value, fallRule);
    if (!r.ok) return fallField.error(t('Give the fall in metres, for example 1.5.'));
    const n = r.value!;
    const fp = site.footprint, anchor: [number, number] = [(fp[0] + fp[2]) / 2, (fp[1] + fp[3]) / 2];
    run(ed, { op: 'terrain.set', corners: slopeCorners(site.plot, n, dir.value as Dir, anchor) });
  };
  sec.append(h('div', { class: 'terrain-slope', style: 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:6px 0' },
    h('span', {}, t('Falls')), h('span', { class: 'unit' }, fall, h('i', {}, fieldUnit())), h('span', {}, t('towards')), dir, apply, fallError));
  if (corners) {
    const flat = h('button', { id: 'terrain-flat', title: t('Remove the corner heights') }, t('Level the corners')) as HTMLButtonElement;
    flat.onclick = () => run(ed, { op: 'terrain.set', corners: null });
    sec.append(flat);
  }
  if (raw?.sculpt) {
    const clear = h('button', { id: 'terrain-unsculpt', title: t('Take away what the brushes added to the ground') }, t('Remove sculpting')) as HTMLButtonElement;
    clear.onclick = () => run(ed, { op: 'terrain.set', sculpt: null });
    sec.append(clear);
  }
  if (raw) {
    const walls = h('button', { id: 'suggest-retaining', title: t('Look for steep ground beside flat pads, paths, decks and ramps, and choose which walls to add') }, t('Suggest retaining walls')) as HTMLButtonElement;
    walls.onclick = () => suggestRetaining(ed);
    sec.append(walls);
  }
  // the controls
  const ground = site.terrain;
  const controls = [...(ground?.points ?? []).map((c, i) => ({ src: `site.terrain.points[${i}]`, name: c.name, what: 'point', h: c.h })),
    ...(ground?.lines ?? []).map((c, i) => ({ src: `site.terrain.lines[${i}]`, name: c.name, what: c.flat ? 'pad' : 'line', h: c.h }))];
  sec.append(h('h4', {}, t('Points and lines · ') + controls.length));
  if (!controls.length) sec.append(h('div', { class: 'sub' }, t('None yet. Choose Terrain and click on the plan.')));
  for (const c of controls) {
    const b = h('button', { 'data-terrain-src': c.src }) as HTMLButtonElement;
    b.onclick = () => ed.select(ed.selectionFrom({ src: c.src }));
    b.append(h('span', {}, c.name), h('span', {}, `${c.what} · ${c.h > 0 ? '+' : ''}${showLength(c.h, (m) => `${fmt(m)} m`)}`));
    sec.append(b);
  }
  el.append(sec);
}
