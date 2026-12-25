// The "Slope" section of a selected path, driveway or road (#380): its length, steepest slope and height difference,
// a drawing of the ground and the path's line, and "Shape along its length" (#460), the inspector's side view. Distance along it
// runs sideways and height (or width) upwards, with the ground behind. Points are dragged in the graph or typed in the
// list; each drag or value is one step of undo. Slopes, the limit and the "too steep" words are those of the health
// check (geom/path-profile.ts, #380). The logic is in path-shape-logic.ts.

import { displayUnits, saidIn, showLength } from '../core/display-units.ts';
import * as THREE from 'three';
import type { Site, SiteFeature } from '../core/spec.ts';
import { centreLine, pathProfile, pointAt, widthAt, type GroundFn, type PathProfileReport } from '../geom/path-profile.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
import { editRefusal, numberField } from './controls.ts';
import type { Path } from './document.ts';
import type { Editor } from './editor.ts';
import { fmt } from './inspector.ts';
import { msg, t } from './i18n.ts';
import { houseNow } from './planting-logic.ts';
import { ACCENT, marker, polyline } from './overlay.ts';
import { h } from './panel.ts';
import { addLanding, addPoint, clampAt, figures, freeSpot, GAP, MIN_WIDTH, newLanding, removeLanding, setLanding, lengthIn, partsOf, pointsOf, preview, removePoint, round, setPoint, startShape, valueAt, type Doc, type Mode, type ShapePoint } from './path-shape-logic.ts';

interface State { uid: string; open: boolean; mode: Mode; sel: number | null }
const states = new WeakMap<Editor, State>();
const LAYER = 'path-shape';
/** The way's name in a sentence. */
const TYPE_NAMES: Record<string, string> = { path: msg('Path'), driveway: msg('Driveway'), road: msg('Road') };

export const hasShape = (type: string) => type in TYPE_NAMES;

function stateFor(ed: Editor, uid: string): State {
  let st = states.get(ed);
  if (!st) {
    st = { uid, open: false, mode: 'height', sel: null };
    states.set(ed, st);
    const s = st;
    ed.on((what) => { if ((what === 'selection' || what === 'doc') && ed.selection?.uid !== s.uid) ed.overlay.set(LAYER, null); });
  }
  if (st.uid !== uid) Object.assign(st, { uid, open: false, mode: 'height', sel: null });
  return st;
}

/** The ground the check uses (the solved terrain), and the ground as it is without this path's own heights. */
function grounds(site: Site, f: SiteFeature): { check?: GroundFn; natural: GroundFn } {
  const of = (s: typeof site): GroundFn | undefined => {
    const grid = s.terrain ? solveTerrain(s) : null;
    return grid ? (x, y) => groundAt(grid, x, y) - site.grade : undefined;
  };
  const bare = f.profile ? { ...site, features: site.features!.map((g) => (g.uid === f.uid ? { ...g, profile: null } : g)) } : site;
  return { check: of(site), natural: of(bare) ?? (() => 0) };
}

/** The point being edited, marked on the plan and in 3D: a dot, and a line across the way at its width there. */
function mark(ed: Editor, f: SiteFeature | null, s: number | null): void {
  if (s === null || !f) return ed.overlay.set(LAYER, null);
  const line = centreLine(f), { p, dir } = pointAt(line, s), half = widthAt(f, line, s) / 2, site = houseNow(ed)!.site;
  const grid = ed.vp.mode !== 'plan' && site.terrain ? solveTerrain(site) : null;
  const z = (grid ? groundAt(grid, p[0], p[1]) : site.grade) + 0.15;
  const group = new THREE.Group();
  group.add(marker([p[0], p[1], z], ACCENT, 0.18));
  group.add(polyline([[p[0] + dir[1] * half, p[1] - dir[0] * half, z], [p[0] - dir[1] * half, p[1] + dir[0] * half, z]], ACCENT, false));
  ed.overlay.set(LAYER, group);
}

const NS = 'http://www.w3.org/2000/svg';
function s_(tag: string, attrs: Record<string, string | number> = {}, text?: string): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

const W = 320, H = 170, L = 36, R = 10, T = 14, B = 20;
interface Scale { x(s: number): number; y(v: number): number; s(x: number): number; v(y: number): number; lo: number; hi: number; length: number }

function scaleOf(length: number, values: number[], mode: Mode): Scale {
  let lo = Math.min(...values), hi = Math.max(...values);
  if (mode === 'width') { lo = 0; hi = Math.max(hi * 1.3, 2); }
  else {
    const pad = Math.max((hi - lo) * 0.15, 0.2), mid = (hi + lo) / 2, span = Math.max(hi - lo + 2 * pad, 1);
    lo = mid - span / 2; hi = mid + span / 2;
  }
  return {
    lo, hi, length,
    x: (s) => L + (s / length) * (W - L - R), y: (v) => T + ((hi - v) / (hi - lo)) * (H - T - B),
    s: (x) => ((x - L) / (W - L - R)) * length, v: (y) => hi - ((y - T) / (H - T - B)) * (hi - lo),
  };
}

const path = (sc: Scale, pts: [number, number][]) => pts.map(([s, v], i) => `${i ? 'L' : 'M'}${sc.x(s).toFixed(1)} ${sc.y(v).toFixed(1)}`).join('');

interface Data { f: SiteFeature; report: PathProfileReport; ground: [number, number][]; line: [number, number][]; points: ShapePoint[] }

function dataOf(f: SiteFeature, mode: Mode, g: { check?: GroundFn; natural: GroundFn }): Data {
  const line = centreLine(f), report = pathProfile(f, g.check, 0.25);
  const points = pointsOf(f, mode, line);
  return {
    f, report, points,
    ground: mode === 'height' ? report.rows.map((r) => [r.s, g.natural(r.x, r.y)]) : [],
    line: report.rows.map((r) => [r.s, mode === 'height' ? r.z : widthAt(f, line, r.s)]),
  };
}

const valuesOf = (d: Data) => [...d.line.map((p) => p[1]), ...d.ground.map((p) => p[1]), ...d.points.map((p) => p.value)];

let hatches = 0;

/** The graph's insides (the svg element stays, so a drag keeps its pointer). `points`: draw the draggable points. */
function drawGraph(svg: SVGSVGElement, d: Data, mode: Mode, sc: Scale, sel: number | null, points = true): void {
  const out: SVGElement[] = [];
  const hatch = svg.dataset.hatch ??= `shape-hatch-${++hatches}`;
  if (mode === 'height' && d.report.violations.length) {
    const defs = s_('defs'), pattern = s_('pattern', { id: hatch, width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
    pattern.append(s_('line', { class: 'hatch', x1: 0, y1: 0, x2: 0, y2: 6 }));
    defs.append(pattern);
    out.push(defs);
  }
  const ticks = [sc.lo, sc.hi, ...(mode === 'height' && sc.lo < 0 && sc.hi > 0 && Math.min(-sc.lo, sc.hi) > (sc.hi - sc.lo) * 0.12 ? [0] : [])];
  for (const v of ticks) {
    out.push(s_('line', { class: 'grid', x1: L, x2: W - R, y1: sc.y(v), y2: sc.y(v) }));
    out.push(s_('text', { x: L - 4, y: sc.y(v) + 3, 'text-anchor': 'end' }, showLength(v, () => v.toFixed(1))));
  }
  for (const s of [0, sc.length / 2, sc.length]) out.push(s_('text', { x: sc.x(s), y: H - 6, 'text-anchor': s === 0 ? 'start' : s === sc.length ? 'end' : 'middle' }, showLength(s, () => `${round(s, 0.1)} m`)));
  if (d.ground.length) {
    out.push(s_('path', { class: 'soil', d: `${path(sc, d.ground)}L${sc.x(sc.length)} ${H - B}L${sc.x(0)} ${H - B}Z` }));
    out.push(s_('path', { class: 'ground', d: path(sc, d.ground) }));
  }
  if (mode === 'width') out.push(s_('path', { class: 'soil', d: `${path(sc, d.line)}L${sc.x(sc.length)} ${sc.y(0)}L${sc.x(0)} ${sc.y(0)}Z` }));
  if (mode === 'height') for (const v of d.report.violations) {
    const under = d.line.filter(([s]) => s >= v.from - 1e-6 && s <= v.to + 1e-6);
    out.push(s_('path', { class: 'steep-area', style: `fill: url(#${hatch})`, d: `${path(sc, under)}L${sc.x(v.to)} ${H - B}L${sc.x(v.from)} ${H - B}Z` }));
  }
  out.push(s_('path', { class: 'way', d: path(sc, d.line) }));
  if (mode === 'height') {
    for (const v of d.report.violations) out.push(s_('path', { class: 'steep', d: path(sc, d.line.filter(([s]) => s >= v.from - 1e-6 && s <= v.to + 1e-6)) }));
    if (d.f.profile) for (const p of partsOf(d.f, d.report)) {
      if (sc.x(p.to) - sc.x(p.from) < 34) continue;
      const mid = (p.from + p.to) / 2, at = d.line.find(([s]) => s >= mid)!;
      const word = p.tooSteep && sc.x(p.to) - sc.x(p.from) >= 90 ? ` ${t('too steep')}` : '';
      out.push(s_('text', { class: p.tooSteep ? 'slope steep' : 'slope', x: sc.x(mid), y: Math.max(10, sc.y(at[1]) - 7), 'text-anchor': 'middle' }, `${Math.abs(p.slope).toFixed(1)} %${word}`));
    }
  }
  for (const p of points ? d.points : []) {
    const g = s_('g', { class: p.k === sel ? 'pt on' : 'pt', 'data-point': p.k, transform: `translate(${sc.x(p.s).toFixed(1)} ${sc.y(p.value).toFixed(1)})` });
    g.append(s_('circle', { class: 'hit', r: 13 }), s_('circle', { class: 'dot', r: 5 }));
    out.push(g);
  }
  svg.replaceChildren(...out);
}

const percent = (v: number) => Math.abs(v).toFixed(1);
const metres = (v: number) => showLength(v, () => `${fmt(Math.round(v * 100) / 100)} m`);
const slopeWords = (v: number) => (v > 0.05 ? t('{slope} % uphill', { slope: percent(v) }) : v < -0.05 ? t('{slope} % downhill', { slope: percent(v) }) : t('level|slope'));

/** Length, steepest slope (with "too steep" where it passes the limit) and height difference. */
function figureList(d: Data): HTMLElement {
  const f = figures(d.report), steep = d.report.violations.length > 0;
  const row = (id: string, label: string, value: string, cls = '') => [h('dt', {}, label), h('dd', { 'data-figure': id, class: cls }, value)];
  return h('dl', { class: 'shape-figures' },
    ...row('length', t('Length'), metres(f.length)),
    ...row('steepest', t('Steepest slope'), slopeWords(f.steepest) + (steep ? ' · ' + t('too steep') : ''), steep ? 'steep' : ''),
    ...row('difference', t('Height difference'), metres(f.difference)));
}

/** The drawing's text alternative. */
function described(d: Data): string {
  const z = d.report.rows.map((r) => r.z), f = figures(d.report), steep = d.report.violations.length;
  return t('Profile of {name}, {length} long: from {from} at the start to {to} at the end, steepest {slope}.', { name: d.f.name, length: metres(f.length), from: metres(z[0]), to: metres(z[z.length - 1]), slope: slopeWords(f.steepest) })
    + ' ' + (steep ? t('Stretches steeper than the limit: {n}.', { n: steep }) : '');
}

/** The section's content for the feature at `at` (site.features[i]), read from the file as it is now (the built
 *  house lags an edit by a moment). */
export function pathShape(ed: Editor, at: Path): HTMLElement | null {
  const house = houseNow(ed), now = house?.site.features?.[at[2] as number];
  if (!house || !now) return null;
  const f: SiteFeature = now, site = house.site;
  const st = stateFor(ed, f.uid), box = h('div', { class: 'path-shape' });
  render();
  return box;

  function keyFor(d: Data): string {
    const base = t('Line: the way. Shaded: the ground without it. Heights in metres above the garden\'s level.');
    return d.report.violations.length ? `${base} ${t('Hatched: steeper than the limit.')}` : base;
  }

  function render(): void {
    const heights = f.type !== 'road';
    if (!heights) st.mode = 'width';
    const toggle = h('button', { id: 'shape-toggle', 'aria-expanded': String(st.open) }, st.open ? t('Close the side view') : t('Shape along its length')) as HTMLButtonElement;
    toggle.onclick = () => { st.open = !st.open; st.sel = null; box.replaceChildren(); render(); box.querySelector<HTMLElement>('#shape-toggle')!.focus(); };
    const g = grounds(site, f), whole = dataOf(f, 'height', g);
    box.replaceChildren(figureList(whole));
    if (!st.open) {
      // closed: the profile to read, without points
      const still = s_('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': described(whole) }) as SVGSVGElement;
      drawGraph(still, whole, 'height', scaleOf(whole.report.length, valuesOf(whole), 'height'), null, false);
      box.append(still, h('div', { class: 'sub key' }, keyFor(whole)));
      if (!heights) box.append(h('div', { class: 'sub' }, t('A road follows the ground: heights cannot be set on it.')));
      box.append(toggle);
      return mark(ed, f, null);
    }
    box.append(toggle);
    const mode = st.mode, d = mode === 'height' ? whole : dataOf(f, mode, g), length = d.report.length;
    if (heights) {
      const tabs = h('span', { class: 'seg', role: 'group', 'aria-label': t('What to shape') });
      for (const [m, label] of [['height', t('Heights')], ['width', t('Widths')]] as [Mode, string][]) {
        const b = h('button', { id: `shape-mode-${m}`, 'aria-pressed': String(m === mode), class: m === mode ? 'on' : '' }, label) as HTMLButtonElement;
        b.onclick = () => { st.mode = m; st.sel = null; box.replaceChildren(); render(); box.querySelector<HTMLElement>(`#shape-mode-${m}`)!.focus(); };
        tabs.append(b);
      }
      box.append(tabs);
    }
    if (st.sel !== null && !d.points.some((p) => p.k === st.sel)) st.sel = null;
    const sc = scaleOf(length, valuesOf(d), mode);
    const svg = s_('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': mode === 'height' ? `${described(d)} ${t('The points are listed below.')}` : t('Width along its length. The points are listed below.') }) as SVGSVGElement;
    drawGraph(svg, d, mode, sc, st.sel);
    box.append(svg, h('div', { class: 'sub key' }, mode === 'height' ? keyFor(d) : t('Width in metres along its length.')));
    if (mode === 'height' && !site.terrain) box.append(h('div', { class: 'sub' }, t('This plot has no terrain, so the 3D view keeps the way flat. The heights are still saved and checked.')));

    const change = (fn: (doc: Doc) => void) => ed.edit((doc) => { fn(doc); doc.house(); });
    const select = (k: number | null) => {
      st.sel = k;
      mark(ed, f, d.points.find((p) => p.k === k)?.s ?? null);
      for (const row of box.querySelectorAll<HTMLElement>('.shape-point')) row.classList.toggle('on', row.dataset.point === String(k));
      for (const pt of svg.querySelectorAll('.pt')) pt.classList.toggle('on', pt.getAttribute('data-point') === String(k));
    };

    // ---- dragging ----
    const toGraph = (e: { clientX: number; clientY: number }) => { const r = svg.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]; };
    let drag: { p: ShapePoint; from: number[]; s: number | null; value: number; moved: boolean; sideways: boolean; id: number } | null = null;
    const abort = () => { if (!drag) return; drag = null; drawGraph(svg, d, mode, sc, st.sel); select(st.sel); removeEventListener('keydown', escape, true); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); abort(); } };
    svg.addEventListener('pointerdown', (e) => {
      const hit = (e.target as Element).closest('[data-point]');
      if (!hit || e.button !== 0) return;
      e.preventDefault();
      const p = d.points.find((q) => q.k === Number(hit.getAttribute('data-point')))!;
      svg.setPointerCapture(e.pointerId);
      drag = { p, from: toGraph(e), s: null, value: p.value, moved: false, sideways: false, id: e.pointerId };
      addEventListener('keydown', escape, true);
      select(p.k);
    });
    svg.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const [x, y] = toGraph(e), dx = x - drag.from[0], dy = y - drag.from[1];
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      // a mostly upward drag does not move the point along the way
      drag.sideways ||= Math.abs(dx) > 8;
      drag.s = drag.sideways ? clampAt(d.points, drag.p.k, round(sc.s(sc.x(drag.p.s) + dx), 0.1), length) : null;
      const value = round(sc.v(sc.y(drag.p.value) + dy), 0.05);
      drag.value = Math.abs(dy) < 2 ? drag.p.value : mode === 'width' ? Math.max(MIN_WIDTH, value) : value;
      const next = preview(f, mode, drag.p.k, drag.s, drag.value);
      drawGraph(svg, dataOf(next, mode, g), mode, sc, drag.p.k);
      mark(ed, next, drag.s ?? drag.p.s);
      readout.textContent = saidIn(t('{at} m along it: {value} m', { at: fmt(round(drag.s ?? drag.p.s)), value: fmt(drag.value) }), [[fmt(round(drag.s ?? drag.p.s)), drag.s ?? drag.p.s], [fmt(drag.value), drag.value]]);
    });
    svg.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { p, s, value, moved } = drag;
      drag = null;
      removeEventListener('keydown', escape, true);
      readout.textContent = '';
      const along = s === null || Math.abs(s - p.s) < 1e-6 ? null : s, up = Math.abs(value - p.value) < 1e-6 ? null : value;
      if (moved && (along !== null || up !== null) && change((doc) => setPoint(doc, at, mode, p.k, along, up))) return;
      drawGraph(svg, d, mode, sc, st.sel);
      select(p.k);
    });
    svg.addEventListener('pointercancel', () => { readout.textContent = ''; abort(); });
    const add = (s: number) => {
      if (d.points.some((p) => Math.abs(p.s - s) < 0.1)) return;
      const value = valueAt(f, mode, s, g.check);
      const after = d.points.find((p) => p.s > s);
      st.sel = after ? after.k : d.points.length;       // its place in the list, before the panel is drawn again
      change((doc) => addPoint(doc, at, mode, f, s, value));
    };
    svg.addEventListener('dblclick', (e) => {
      if (!d.points.length || (e.target as Element).closest('[data-point]')) return;
      const s = round(sc.s(toGraph(e)[0]), 0.1);
      if (s >= 0 && s <= length) add(Math.min(s, lengthIn(length)));
    });
    const readout = h('div', { class: 'sub readout', 'aria-live': 'polite' });
    box.append(readout);

    // ---- the slopes, in the check's words ----
    const report = d.report;
    if (mode === 'height' && report.violations.length) {
      const r = (x: number) => Math.round(x * 10) / 10;
      const parts = report.violations.map((v) => saidIn(t(v.slope > 0 ? msg('{slope} % uphill from {from} to {to} m along it') : msg('{slope} % downhill from {from} to {to} m along it'), { slope: r(Math.abs(v.slope)), from: displayUnits() === 'm' ? r(v.from) : showLength(v.from), to: r(v.to) }), [[r(v.to), v.to]]));
      box.append(h('div', { class: 'err too-steep', role: 'status' }, t('{type} {name} is steeper than its {limit} % limit: {parts}', { type: t(TYPE_NAMES[f.type]), name: f.name, limit: report.violations[0].limit, parts: parts.join('; ') })));
    }

    // ---- the points, typed ----
    if (!d.points.length) {
      box.append(h('div', { class: 'sub' }, mode === 'height' ? t('No heights set: the way follows the ground.') : t('The same width all along: {w} m.', { w: fmt(f.width ?? 0) })));
      const start = h('button', { id: 'shape-start' }, mode === 'height' ? t('Set heights') : t('Set widths')) as HTMLButtonElement;
      start.onclick = () => { st.sel = 0; change((doc) => startShape(doc, at, mode, f, g.check)); };
      box.append(start, h('div', { class: 'sub' }, mode === 'height' ? t('Adds a point at each end at the ground\'s height, so the way runs evenly between them. Then add and move points.') : t('Adds a point at each end with today\'s width. Then add and move points.')));
    } else {
      const list = h('ol', { class: 'shape-points' });
      d.points.forEach((p, i) => {
        const n = i + 1;
        const lo = i > 0 ? round(d.points[i - 1].s + 0.05, 0.001) : 0, hi = i < d.points.length - 1 ? round(d.points[i + 1].s - 0.05, 0.001) : lengthIn(length);
        const field = (id: string, label: string, value: number, rule: { min?: number; max?: number }, along: boolean) => {
          const fl = numberField({
            id: `shape-${id}-${p.k}`, label: t('Point {n}: {what}', { n, what: label }), value: fmt(round(value, 0.001)), unit: 'm', required: true, ambiguousAbove: 1000, ...rule,
            commit: (v) => { if (v === null) return; st.sel = p.k; return editRefusal(ed, change((doc) => setPoint(doc, at, mode, p.k, along ? v : null, along ? null : v))); },
          });
          fl.input.addEventListener('focus', () => select(p.k));
          return h('label', {}, h('span', {}, label), ...fl.nodes);
        };
        const del = h('button', { id: `shape-remove-${p.k}`, title: t('Remove this point'), 'aria-label': t('Remove point {n}', { n }) }, '×') as HTMLButtonElement;
        del.onclick = () => { st.sel = null; change((doc) => removePoint(doc, at, mode, f, p.k)); };
        const row = h('li', { class: p.k === st.sel ? 'shape-point on' : 'shape-point', 'data-point': String(p.k) },
          field('at', t('Along'), p.s, { min: lo, max: hi }, true),
          field(mode, mode === 'height' ? t('Height') : t('Width'), p.value, mode === 'width' ? { min: MIN_WIDTH } : {}, false), del);
        list.append(row);
      });
      const more = h('button', { id: 'shape-add' }, t('Add a point')) as HTMLButtonElement;
      more.onclick = () => add(freeSpot(d.points, length));
      const clear = h('button', { id: 'shape-clear' }, mode === 'height' ? t('Follow the ground') : t('Same width all along')) as HTMLButtonElement;
      clear.onclick = () => { st.sel = null; change((doc) => doc.remove([...at, mode === 'height' ? 'profile' : 'widths'])); };
      box.append(list, h('div', { class: 'shape-actions' }, more, clear));
    }

    // ---- landings: flat stretches ----
    if (mode === 'height' && f.profile) {
      const list = h('ol', { class: 'shape-points shape-landings' });
      f.profile.landings.forEach((l, k) => {
        const n = k + 1;
        const field = (key: 'at' | 'length' | 'z', label: string, value: number | undefined, rule: { min?: number; max?: number; required?: boolean; placeholder?: string }) => {
          const fl = numberField({
            id: `shape-landing-${key}-${k}`, label: t('Landing {n}: {what}', { n, what: label }), value: value === undefined ? '' : fmt(round(value, 0.001)), unit: 'm', ambiguousAbove: 1000, ...rule,
            commit: (v) => editRefusal(ed, change((doc) => setLanding(doc, at, k, key, v))),
          });
          return h('label', {}, h('span', {}, label), ...fl.nodes);
        };
        const del = h('button', { id: `shape-landing-remove-${k}`, title: t('Remove this landing'), 'aria-label': t('Remove landing {n}', { n }) }, '×') as HTMLButtonElement;
        del.onclick = () => change((doc) => removeLanding(doc, at, f, k));
        const end = lengthIn(length);
        list.append(h('li', { class: 'shape-point' },
          field('at', t('Along'), l.at, { min: 0, max: round(Math.max(0, end - l.length), 0.001), required: true }),
          field('length', t('Length'), l.length, { min: GAP, max: round(Math.max(GAP, end - l.at), 0.001), required: true }),
          field('z', t('Height'), l.z, { placeholder: t('auto') }), del));
      });
      const more = h('button', { id: 'shape-landing-add' }, t('Add a landing')) as HTMLButtonElement;
      more.onclick = () => change((doc) => addLanding(doc, at, f, newLanding(f)));
      box.append(h('h5', {}, t('Landings')), f.profile.landings.length ? list : h('div', { class: 'sub' }, t('No landings. A landing is a flat stretch.')), more);
    }

    // ---- each part's slope, and the limit ----
    if (mode === 'height' && f.profile) {
      const parts = h('ul', { class: 'shape-parts', 'aria-label': t('Slope of each part') });
      for (const p of partsOf(f, report)) {
        const from = round(p.from, 0.1), to = round(p.to, 0.1);
        const text = t(p.slope > 0.05 ? msg('{from}–{to} m: {slope} % uphill') : p.slope < -0.05 ? msg('{from}–{to} m: {slope} % downhill') : msg('{from}–{to} m: level'), { from: displayUnits() === 'm' ? from : showLength(from), to, slope: Math.abs(p.slope).toFixed(1) });
        parts.append(h('li', { class: p.tooSteep ? 'steep' : '' }, saidIn(text, [[to, to]]) + (p.tooSteep ? ' · ' + t('too steep') : '')));
      }
      const limit = numberField({
        id: 'shape-limit', label: t('Steepest allowed'), value: report.maxSlope === null ? '' : String(report.maxSlope), unit: '%', min: 0.1, placeholder: t('no limit'),
        commit: (v) => editRefusal(ed, change((doc) => { if (v !== null) doc.set([...at, 'profile', 'max_slope'], v); else if (report.maxSlope !== null) doc.remove([...at, 'profile', 'max_slope']); })),
      });
      box.append(h('h5', {}, t('Slope of each part')), parts, h('label', { class: 'shape-limit' }, h('span', {}, t('Steepest allowed')), ...limit.nodes));
    }
    select(st.sel);
  }
}
