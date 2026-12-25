// "Does it fit?" (#462), the UI for the feasibility checks (#266, #394): a room's "Fit an island…", a door's "Make it
// wider…", House's "Check the layout" and the table beside a design alternative. Read only until "Place it here" or
// "Widen the door", each one undo step of the core's own proposed ops. Plain words: fits-logic.ts.
import { saidIn } from '../core/display-units.ts';
import { collapsible } from './panel-layout.ts';
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { loadHouse } from '../core/index.ts';
import { checkWidenDoor, type IslandResult, type WidenResult } from '../core/feasibility.ts';
import { confirmedRefusal } from '../core/certainty.ts';
import { uids } from '../core/normalize.ts';
import type { Alternative } from '../core/alternatives.ts';
import { takeOnto } from '../core/adopt.ts';
import type { Renovation } from '../core/renovation.ts';
import type { House, P2 } from '../core/spec.ts';
import { floorScene, rotatedRect, type Poly } from '../geom/clearance.ts';
import { applyCommands, stageCommands, type EditCommand } from './commands.ts';
import { numberField } from './controls.ts';
import { refusalWords, type Editor, type Selection } from './editor.ts';
import { hooks } from './find-select.ts';
import { compareRows, clearanceCount, cm, DEFAULT_WALKING, findings, gapLines, ISLAND_SIZE, islandShortfall, limiterName, metres, outside, things, wallStretch, type Finding, type Thing } from './fits-logic.ts';
import { searchIsland, type Search } from './fits-search.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import { altHouseText } from './renovation-logic.ts';
import { byRef } from './selection-actions.ts';
import { refOf } from './selection-set.ts';

const disclaimer = () => h('p', { class: 'fits-note' }, t('Geometric checks only: not building regulations or structural advice.'));
/** Beside suggested layouts, which people may take for more than they are (#394). */
const limits = () => h('p', { class: 'fits-note' }, t('It goes by the measurements in the drawing. It does not know which walls carry load, or the building rules.'));
export const readText = (text: string): House => loadHouse(text, { lenient: true }).house;

// ---- what is drawn on the plan -------------------------------------------------------------------------------

export const BLUE = '#1769e0', RED = '#d32f2f', GREY = '#6b7771';

export function line(points: P2[], z: number, color: string, o: { width?: number; dashed?: boolean; closed?: boolean } = {}): THREE.Object3D {
  const pts = o.closed ? [...points, points[0]!] : points;
  const geometry = new LineGeometry().setPositions(pts.flatMap((p) => [p[0], p[1], z]));
  const material = new LineMaterial({ color, linewidth: o.width ?? 2, dashed: !!o.dashed, dashSize: 0.12, gapSize: 0.08, depthTest: false, depthWrite: false, transparent: true, toneMapped: false });
  const l = new Line2(geometry, material);
  l.computeLineDistances();
  return l;
}
export const fill = (poly: Poly, z: number, color: string, opacity: number): THREE.Object3D => {
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, y)))),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  mesh.position.z = z;
  return mesh;
};
/** The things in the way, outlined and tinted red. */
const inTheWay = (g: THREE.Group, z: number, m: Map<string, Thing>, ids: string[]) => {
  for (const id of ids) for (const p of m.get(id)?.polys ?? []) g.add(fill(p, z, RED, 0.28), line(p, z, RED, { width: 3, closed: true }));
};

export function show(ed: Editor, group: THREE.Group | null): void {
  ed.overlay.clearLabels('fits:');
  ed.overlay.set('fits', group);
}

// ---- the card ------------------------------------------------------------------------------------------------

export interface Card { root: HTMLElement; body: HTMLElement; out: HTMLElement; close: () => void }
let current: Card | null = null;
export const isOpen = (c: Card): boolean => current === c;

/** A small floating panel for one question about the selected thing. It goes when the selection or the house changes. */
export function card(ed: Editor, kind: string, title: string, closing?: () => void): Card {
  current?.close();
  const anchor = ed.selection ? refOf(ed.selection) : '', revision = ed.revision;
  const x = h('button', { type: 'button', class: 'fits-close', 'aria-label': t('Close') }, '×');
  const body = h('div', { class: 'fits-fields' }), out = h('div', { class: 'fits-out', 'aria-live': 'polite' });
  const root = h('div', { id: 'fits', role: 'dialog', 'aria-label': title, 'data-kind': kind, tabindex: '-1' },
    h('header', {}, h('h3', {}, title), x), h('div', { class: 'fits-scroll' }, body, out, kind === 'layouts' ? limits() : disclaimer()));
  const watch = () => { if (ed.revision !== revision || ed.alternative !== null || !ed.selection || refOf(ed.selection) !== anchor) c.close(); };
  const c: Card = {
    root, body, out,
    close: () => {
      if (current !== c) return;
      current = null;
      ed.off(watch);
      closing?.();
      show(ed, null);
      root.remove();
    },
  };
  x.onclick = () => c.close();
  root.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey) return;                 // undo and save stay the editor's
    e.stopPropagation();                                // letters and Delete never reach the house from here
    if (e.key === 'Escape' && !e.defaultPrevented) c.close();
  });
  ed.on(watch);
  current = c;
  document.body.append(root);
  root.focus({ preventScroll: true });
  return c;
}

function field(label: string, name: string, value: number, min: number, commit: (v: number) => void): HTMLElement {
  const f = numberField({ id: `fits-${name}`, name, label, value: value.toFixed(2), unit: 'm', required: true, min, max: 20, commit: (v) => { commit(v!); } });
  const l = h('label', { for: `fits-${name}` }, label);
  return h('div', { class: 'fits-row' }, l, h('div', {}, ...f.nodes));
}

export const button = (text: string, act: string, fn: () => void, primary = false): HTMLButtonElement => {
  const b = h('button', { type: 'button', 'data-act': act, ...(primary ? { class: 'on' } : {}) }, text) as HTMLButtonElement;
  b.onclick = fn;
  return b;
};

// ---- fit an island -------------------------------------------------------------------------------------------

export function openIsland(ed: Editor, s: Selection): void {
  if (!ed.doc) return;
  const source = ed.doc.toString();
  let house: House;
  try { house = readText(source); } catch { return ed.toast(t('The house cannot be read. Fix or undo the last change first.')); }
  const floor = house.floors[Number(s.path[1])], room = floor?.rooms[Number(s.path[3])];
  if (!floor || !room) return ed.toast(t('That room cannot be checked.'));
  const want = { width: ISLAND_SIZE[0], depth: ISLAND_SIZE[1], walking: DEFAULT_WALKING };
  let search: Search | null = null;
  const c = card(ed, 'island', t('Fit an island in {room}', { room: room.name }), () => search?.cancel());
  const z = floor.z + 0.05;
  c.body.append(
    field(t('Island width'), 'width', want.width, 0.2, (v) => { want.width = v; run(); }),
    field(t('Island depth'), 'depth', want.depth, 0.2, (v) => { want.depth = v; run(); }),
    field(t('Walking space'), 'walking', want.walking, 0, (v) => { want.walking = v; run(); }),
  );

  function run(): void {
    search?.cancel();
    show(ed, null);
    delete c.out.dataset.engine;
    c.out.replaceChildren(h('p', { class: 'fits-busy' }, t('Searching…')));
    const mine = search = searchIsland(source, { room: room!.key, floor: floor!.id, size: [want.width, want.depth], clearance: want.walking });
    mine.done.then(({ result, engine }) => {
      if (search !== mine || current !== c) return;
      c.out.dataset.engine = engine;
      if (result.feasible) places(result); else none(result);
    }, (e) => {
      if (search !== mine || current !== c) return;
      console.warn(e);
      c.out.replaceChildren(h('p', { role: 'alert' }, t('This room cannot be searched. Check the sizes and the room outline.')));
    });
  }

  function places(r: IslandResult): void {
    const m = things(house, floor!.id);
    let at = 0;
    const head = h('strong', {}), spare = h('p', {}), gaps = h('ul', { class: 'fits-gaps' });
    const prev = button('‹', 'previous', () => step(-1)), next = button('›', 'next', () => step(1));
    prev.setAttribute('aria-label', t('Previous place'));
    next.setAttribute('aria-label', t('Next place'));
    const place = button(t('Place it here'), 'place', () => put(r, at), true);
    c.out.replaceChildren(h('p', {}, t('It fits.')), h('div', { class: 'fits-step' }, prev, head, next), spare, gaps, h('div', { class: 'fits-actions' }, place));
    const step = (by: number) => { at = (at + by + r.placements.length) % r.placements.length; draw(); };
    const draw = () => {
      const p = r.placements[at]!, [w, d] = r.island.size, foot = rotatedRect(p.at, w, d, p.rot);
      head.textContent = t('Place {n} of {total}', { n: at + 1, total: r.placements.length });
      spare.textContent = p.margin >= 0.5 ? t('At least {more} more walking space than asked for, all round.', { more: cm(p.margin) })
        : t('{more} more walking space than asked for, all round.', { more: cm(p.margin) });
      const lines = gapLines(foot, p.nearest, m);
      gaps.replaceChildren(...lines.map((g) => h('li', {}, t('{gap} to {thing}', { gap: metres(g.gap), thing: g.name }))));
      const group = new THREE.Group();
      r.placements.forEach((o, i) => { if (i !== at) group.add(line(rotatedRect(o.at, w, d, o.rot), z, GREY, { width: 1.5, closed: true })); });
      group.add(fill(foot, z, BLUE, 0.3), line(foot, z, BLUE, { width: 3, closed: true }),
        line(rotatedRect(p.at, w + 2 * r.island.endClearance, d + 2 * r.island.clearance, p.rot), z, BLUE, { dashed: true, closed: true }));
      for (const g of lines) group.add(line([g.from, g.to], z, '#111111', { width: 1.5 }));
      show(ed, group);
      lines.forEach((g, i) => ed.overlay.label(`fits:gap${i}`, metres(g.gap), [(g.from[0] + g.to[0]) / 2, (g.from[1] + g.to[1]) / 2, z], { className: 'dim' }));
    };
    draw();
  }

  function none(r: IslandResult): void {
    const m = things(house, floor!.id), short = islandShortfall(r, m), best = r.evidence.bestAchievable;
    c.out.replaceChildren(h('p', {}, h('strong', {}, t('It does not fit.'))), ...short.text.map((s) => h('p', {}, s)));
    const group = new THREE.Group();
    inTheWay(group, z, m, short.inWay);
    if (best && best.clearance >= 0.01) {
      const [w, d] = r.island.size;
      group.add(line(rotatedRect(best.at, w, d, best.rot), z, BLUE, { dashed: true, width: 2, closed: true }));
      c.out.append(h('p', { class: 'sub' }, t('The dashed outline is where it comes closest.')));
    }
    show(ed, group);
  }

  function put(r: IslandResult, i: number): void {
    const p = r.placements[i]!, op = { ...r.ops[0]!, at: p.at, rot: p.rot } as EditCommand;
    const had = new Set(uids(ed.raw).values());
    c.close();
    if (!ed.edit((d) => { applyCommands(d, [op]); })) return;
    const added = [...uids(ed.raw).values()].find((u) => !had.has(u));
    if (added) ed.select(ed.selectionFrom({ uid: added }));
    ed.toast(t('Island placed. One undo takes it away.'));
  }

  run();
}

// ---- make a door wider ---------------------------------------------------------------------------------------

export function openWiden(ed: Editor, s: Selection): void {
  if (!ed.doc || !s.wall) return;
  const source = ed.doc.toString(), opening = `${s.wall}.openings[${s.index}]`;
  let house: House, now: WidenResult;
  try { house = readText(source); now = checkWidenDoor(source, { opening, width: 100 }); }   // too wide on purpose: the cheap way to the width now
  catch (e) { console.warn(e); return ed.toast(t('That door cannot be checked.')); }
  const floor = house.floors.find((f) => s.wall!.startsWith(`${f.id}.walls[`));
  if (!floor) return ed.toast(t('That door cannot be checked.'));
  const c = card(ed, 'widen', t('Make the door wider'));
  const z = floor.z + 0.05;
  let width = Math.round((now.width.current + 0.1) * 100) / 100;
  c.body.append(h('p', { class: 'sub' }, t('Now {width} wide.', { width: metres(now.width.current) })), field(t('New width'), 'width', width, 0.3, (v) => { width = v; run(); }));

  function run(): void {
    show(ed, null);
    let r: WidenResult;
    try { r = checkWidenDoor(source, { opening, width }); }
    catch (e) { console.warn(e); return void c.out.replaceChildren(h('p', { role: 'alert' }, t('That door cannot be checked.'))); }
    if (width <= r.width.current + 1e-6) return void c.out.replaceChildren(h('p', {}, t('That is not wider than it is now.')));
    if (r.feasible) wider(r); else tooWide(r);
  }

  function tooWide(r: WidenResult): void {
    const [a, b] = r.evidence.limiters, between = { a: limiterName(a), b: limiterName(b), jamb: cm(r.evidence.jamb) };
    const can = r.width.max > r.width.current + 0.005;
    c.out.replaceChildren(
      h('p', {}, h('strong', {}, t('{width} does not fit.', { width: metres(width) }))),
      h('p', {}, can ? t('The widest that fits is {max}, between {a} and {b}, leaving {jamb} of wall at each side.', { max: metres(r.width.max), ...between })
        : t('This door cannot be made wider here: it is already as wide as fits between {a} and {b}.', between)),
      h('p', {}, t('{short} is missing.', { short: cm(width - r.width.max) })));
    const m = things(house, floor!.id), group = new THREE.Group();
    // what stops it: the wall or opening on each side, marked where it stands
    for (const l of r.evidence.limiters) {
      const at = l.side === 'start' ? r.evidence.span[0] - l.gap : r.evidence.span[1] + l.gap;
      const stop = wallStretch(house, floor!.id, r.wall, Math.max(0, at - 0.06), Math.min(r.evidence.wallLength, at + 0.06));
      if (l.kind === 't-junction' || l.kind === 'crossing') inTheWay(group, z, m, [l.id]);
      if (stop) group.add(fill(stop, z, RED, 0.8), line(stop, z, RED, { width: 3, closed: true }));
    }
    show(ed, group);
  }

  function wider(r: WidenResult): void {
    const q = r.quantities!, span = r.evidence.span, to = r.move!.newSpan;
    let refused = '', after: House | null = null;
    try { after = readText(stageCommands(source, r.ops).document.toString()); }
    catch (e) { refused = confirmedRefusal((e as Error).message) !== null ? t('This would change a measurement marked confirmed (✓). It stays locked.') : refusalWords(e); }
    const group = new THREE.Group(), m = things(after ?? house, floor!.id), stretch = (p: [number, number]) => wallStretch(house, floor!.id, r.wall, p[0], p[1]);
    for (const part of outside(to, span)) { const p = stretch(part); if (p) group.add(fill(p, z, RED, 0.6), line(p, z, RED, { width: 3, closed: true })); }
    for (const part of outside(span, to)) { const p = stretch(part); if (p) group.add(fill(p, z, GREY, 0.6), line(p, z, GREY, { width: 2, dashed: true, closed: true })); }
    const door = stretch(to);
    if (door) group.add(line(door, z, BLUE, { width: 2.5, closed: true }));
    const leaf = after && floorScene(after.floors.find((f) => f.id === floor!.id)!).doors.find((d) => d.id === opening);
    if (leaf) group.add(fill(leaf.swing, z, BLUE, 0.18), line(leaf.swing, z, BLUE, { width: 2, closed: true }));
    const hits = [...new Set(r.swing?.conflicts.map((x) => x.by.id) ?? [])];
    inTheWay(group, z, m, hits);
    show(ed, group);
    if (q.removeLength > 0.001) {
      const part = outside(to, span)[0], p = part && stretch(part);
      if (p) ed.overlay.label('fits:remove', t('Remove {length}', { length: metres(q.removeLength) }), [(p[0]![0] + p[2]![0]) / 2, (p[0]![1] + p[2]![1]) / 2, z], { className: 'dim' });
    }

    const shift = r.move!.by;
    const facts = [
      saidIn(t('Wall taken out: {length} ({area} m²).', { length: metres(q.removeLength), area: q.removeArea.toFixed(2) }), [[q.removeArea.toFixed(2), q.removeArea, 'm²']]),
      ...(q.infillLength > 0.001 ? [t('Part of the old opening to build up: {length}.', { length: metres(q.infillLength) })] : []),
      ...(Math.abs(shift) > 0.001 ? [t('The door moves {length} along the wall to make room.', { length: metres(Math.abs(shift)) })] : []),
      t('Lintel: about {length} long. An assumption: the new opening plus 20 cm of bearing on each side.', { length: metres(q.lintelLength) }),
    ];
    const outer = floor!.walls.find((_, i) => s.wall === `${floor!.id}.walls[${i}]`)?.outer;
    const apply = button(t('Widen the door'), 'apply', () => {
      c.close();
      if (ed.edit((d) => { applyCommands(d, r.ops); })) ed.toast(t('Door widened. One undo takes it back.'));
    }, true);
    apply.disabled = !!refused;
    c.out.replaceChildren(
      h('p', {}, h('strong', {}, t('{width} fits in this wall.', { width: metres(width) }))),
      ...(refused ? [h('p', { role: 'alert', class: 'fits-warn' }, refused)] : []),
      h('ul', { class: 'fits-gaps' }, ...facts.map((f) => h('li', {}, f))),
      ...(hits.length ? [h('p', { class: 'fits-warn' }, t('The wider door would hit: {what}. Move it, or hang the door on the other side.', { what: [...new Set(hits.map((id) => m.get(id)?.name ?? t('something')))].join(', ') }))] : []),
      ...(!hits.length && leaf ? [h('p', {}, t('The new swing hits nothing that the old one did not.'))] : []),
      h('p', { class: 'sub' }, outer ? t('This is an outer wall. Whether a wall carries load is not checked: ask someone who knows before cutting.')
        : t('Whether the wall carries load is not checked: ask someone who knows before cutting.')),
      h('div', { class: 'fits-actions' }, apply));
  }

  run();
}

// ---- check the layout (House) --------------------------------------------------------------------------------

/** the last answer: the House tab is drawn again far more often than the house changes */
let checked: { text: string; list: Finding[] } | null = null;
const HEADINGS: Record<Finding['check'], () => string> = {
  doors: () => t('Door swings'), seating: () => t('Room to pull out chairs'), appliances: () => t('Appliance doors'), windows: () => t('Windows'),
};

function showFinding(ed: Editor, f: Finding): void {
  hooks.goTo(f.floor);
  hooks.setTool('select');
  const sel = f.pick.kind === 'opening' ? ed.openingSel(f.pick.wall, f.pick.index) : f.pick.kind === 'item' ? ed.selectionFrom({ uid: f.pick.uid }) : byRef(ed, f.pick.src);
  if (!sel) return ed.toast(t('That cannot be selected on screen.'));
  ed.select(sel);
  if (!f.at) return;
  const z = ed.vp.floorZ(), [x, y] = f.at;
  ed.vp.frame(new THREE.Box3(new THREE.Vector3(x - 3, y - 3, z), new THREE.Vector3(x + 3, y + 3, z + 1)));
}

export function layoutSection(ed: Editor, rerender: () => void): HTMLElement | null {
  if (!ed.doc) return null;
  const box = h('details', { class: 'layout-check' }) as HTMLDetailsElement;
  const open = collapsible(box, 'layout-check').open;
  const summary = h('summary', {}, t('Check the layout'));
  box.append(summary);
  box.ontoggle = () => { if (box.open !== open) rerender(); };
  if (!open) return box;
  let list: Finding[];
  try {
    const text = ed.doc.toString();
    if (checked?.text !== text) checked = { text, list: findings(readText(text)) };
    list = checked.list;
  } catch (e) { console.warn(e); box.append(h('p', { class: 'sub' }, t('The house cannot be read. Fix or undo the last change first.'))); return box; }
  summary.textContent = t('Check the layout · {n}', { n: list.length });
  box.append(disclaimer());
  if (!list.length) box.append(h('p', { class: 'sub' }, t('Nothing found.')));
  for (const check of Object.keys(HEADINGS) as Finding['check'][]) {
    const rows = list.filter((f) => f.check === check);
    if (!rows.length) continue;
    box.append(h('div', { class: 'missing-cat', 'data-check': check }, h('h5', {}, HEADINGS[check]()), ...rows.map((f) => {
      const b = h('button', { type: 'button', class: 'rel-row' }, h('span', {}, f.text), h('small', {}, f.where));
      b.onclick = () => showFinding(ed, f);
      return b;
    })));
  }
  return box;
}

// ---- beside a design alternative (the renovation view) -------------------------------------------------------

export function comparisonTable(text: string, a: Alternative, r: Renovation): HTMLElement | null {
  try {
    const altText = takeOnto(a, altHouseText(a), text).text!;
    const read = (s: string) => ({ house: readText(s), clearance: clearanceCount(s) });
    const rows = compareRows(read(text), read(altText), { wallsDemolished: r.totals.wallsDemolished.length, wallsNew: r.totals.wallsNew.length, openingsRemoved: r.totals.openingsRemoved, openingsAdded: r.totals.openingsAdded });
    return h('div', { class: 'fits-compare' }, h('h3', {}, t('Layout checks')),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}), h('th', { scope: 'col' }, t('Now')), h('th', { scope: 'col' }, a.name))),
        h('tbody', {}, ...rows.map((x) => h('tr', {}, h('th', { scope: 'row' }, x.label), ...x.values.map((v) => h('td', {}, v)))))), disclaimer());
  } catch (e) { console.warn(e); return null; }
}
