// "Suggest layouts…" on a room (#394): up to three ways to stand the furniture that is already there
// (core/layout-suggest.ts, in a worker), drawn on the plan one at a time. Read only until "Use this layout", which is one
// undo step of the core's own move and turn operations, or "Keep as an alternative…". The card is that of fits.ts.
import * as THREE from 'three';
import { stageWithConstraints } from '../core/constraints-stage.ts';
import { LAYOUT_OPS, type LayoutResult, type LayoutSuggestion, type StayWhy } from '../core/layout-suggest.ts';
import type { House, P2 } from '../core/spec.ts';
import type { Poly } from '../geom/clearance.ts';
import { roomGeometry, type RoomGeometry } from '../geom/room-geometry.ts';
import { keepDesign } from './alternatives-panel.ts';
import { applyCommands } from './commands.ts';
import { refusalWords, type Editor, type Selection } from './editor.ts';
import { BLUE, button, card, fill, GREY, isOpen, line, readText, RED, show } from './fits.ts';
import { layoutProblem, layoutWords, metres, thingName } from './fits-logic.ts';
import { searchLayouts, type Search } from './fits-search.ts';
import { t, tn } from './i18n.ts';
import { h } from './panel.ts';

const STAYS: Record<StayWhy, () => string> = {
  'built-in': () => t('Built in'), plumbing: () => t('Connected to water'), hung: () => t('Hung up'), connected: () => t('Lamps and devices'),
  confirmed: () => t('Place confirmed'), rule: () => t('Held by a rule'), covering: () => t('Rugs'),
};
const PROBLEMS = 4;

export function openLayouts(ed: Editor, s: Selection): void {
  if (!ed.doc || ed.lookOnly()) return;
  const source = ed.doc.toString();
  let house: House;
  try { house = readText(source); } catch { return ed.toast(t('The house cannot be read. Fix or undo the last change first.')); }
  const floor = house.floors[Number(s.path[1])], room = floor?.rooms[Number(s.path[3])];
  if (!floor || !room) return ed.toast(t('That room cannot be checked.'));
  let search: Search<LayoutResult> | null = null;
  const c = card(ed, 'layouts', t('Layouts for {room}', { room: room.name }), () => search?.cancel());
  const z = floor.z + 0.05;
  c.body.append(h('p', { class: 'sub' }, t('Other ways to place the furniture that is already here. Nothing is added or resized.')));
  c.out.replaceChildren(h('p', { class: 'fits-busy' }, t('Searching…')));
  search = searchLayouts(source, { room: room.key, floor: floor.id });
  search.done.then(({ result, engine }) => {
    if (!isOpen(c)) return;
    c.out.dataset.engine = engine;
    if (result.feasible) { layouts(result); inSight(); } else c.out.replaceChildren(h('p', {}, h('strong', {}, none(result))), ...now(result), ...staying(result));
  }, (e) => {
    if (!isOpen(c)) return;
    console.warn(e);
    c.out.replaceChildren(h('p', { role: 'alert' }, t('This room cannot be searched. Check the sizes and the room outline.')));
  });

  const none = (r: LayoutResult) => (r.why === 'nothing-to-move' ? t('There is nothing to move here.') : r.why === 'no-room' ? t('No layout was found where everything has the room it needs.') : t('No other layout was found. The one it has passes the checks.'));

  /** What the checks find in the room as it is. */
  function now(r: LayoutResult): HTMLElement[] {
    if (!r.problems.length) return [];
    const rows = [...new Set(r.problems.map((p) => layoutProblem(p, house, floor!.id)))], more = rows.length - PROBLEMS;
    return [h('p', {}, t('In the way now:')), h('ul', { class: 'fits-gaps' }, ...rows.slice(0, more === 1 ? rows.length : PROBLEMS).map((x) => h('li', {}, x)), ...(more > 1 ? [h('li', {}, t('and {n} more', { n: more }))] : []))];
  }
  /** What the suggestions leave alone, and why. */
  function staying(r: LayoutResult): HTMLElement[] {
    if (!r.stays.length) return [];
    const by = new Map<StayWhy, string[]>();
    for (const x of r.stays) by.set(x.why, [...(by.get(x.why) ?? []), thingName(x)]);
    return [h('details', { class: 'fits-stays' }, h('summary', {}, t('Stays where it is · {n}', { n: r.stays.length })),
      h('ul', { class: 'fits-gaps' }, ...[...by].map(([why, names]) => h('li', {}, `${STAYS[why]()}: ${names.join(', ')}`))))];
  }

  function layouts(r: LayoutResult): void {
    let at = 0;
    const total = r.suggestions.length, head = h('strong', { tabindex: '-1' }), about = h('div', { class: 'fits-layout' });
    const prev = button('‹', 'previous', () => step(-1)), next = button('›', 'next', () => step(1));
    prev.setAttribute('aria-label', t('Previous layout'));
    next.setAttribute('aria-label', t('Next layout'));
    prev.disabled = next.disabled = total < 2;
    const keep = button(t('Keep as an alternative…'), 'keep', () => void keepIt(r.suggestions[at]!, at));
    c.out.replaceChildren(h('div', { class: 'fits-step' }, prev, head, next), about,
      h('div', { class: 'fits-actions' }, button(t('Use this layout'), 'use', () => use(r.suggestions[at]!), true), keep), ...now(r), ...staying(r));
    const step = (by: number) => { at = (at + by + total) % total; draw(); };
    c.root.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || total < 2) return;
      e.preventDefault();
      step(e.key === 'ArrowLeft' ? -1 : 1);
    });
    const draw = () => {
      const x = r.suggestions[at]!, words = layoutWords(x, r);
      head.textContent = t('Layout {n} of {total}', { n: at + 1, total });
      about.replaceChildren(h('p', {}, words.why), h('ul', { class: 'fits-gaps' }, ...words.moves.map((m) => h('li', {}, m))),
        ...(words.left ? [h('p', { class: 'fits-warn' }, words.left)] : []), ...words.notes.map((n) => h('p', { class: 'sub' }, n)));
      preview(x);
    };
    draw();
  }

  /** On a phone the card and the sheet cover the lower half: bring the room into what is left of the plan. */
  function inSight(): void {
    if (!matchMedia('(max-width: 640px)').matches || ed.vp.mode !== 'plan') return;
    const el = ed.vp.el.getBoundingClientRect(), panel = document.getElementById('panel')?.getBoundingClientRect();
    const top = 64, bottom = Math.min(c.root.getBoundingClientRect().top, panel?.height ? panel.top : Infinity) - el.top - 8;   // below the view buttons
    if (bottom - top < 80 || !el.width) return;
    let geom: RoomGeometry;
    try { geom = roomGeometry(room!); } catch { return; }
    const [x0, y0, x1, y1] = geom.bounds, scale = 1.05 * Math.max((y1 - y0) / (bottom - top), (x1 - x0) / el.width);      // metres in a pixel
    const mid = (y0 + y1) / 2 - (el.height / 2 - (top + bottom) / 2) * scale, half = (scale * el.height) / 2 / 1.1 - 0.15, fz = ed.vp.floorZ();
    ed.vp.frame(new THREE.Box3(new THREE.Vector3(x0, mid - half, fz), new THREE.Vector3(x1, mid + half, fz + 1)), { top: 0, bottom: 0 });   // room made for the card here (#749)
  }

  const middle = (p: Poly): P2 => [p.reduce((n, v) => n + v[0], 0) / p.length, p.reduce((n, v) => n + v[1], 0) / p.length];
  function preview(x: LayoutSuggestion): void {
    const group = new THREE.Group(), labels: [string, P2][] = [];
    for (const m of x.moves) {
      for (const p of m.was) group.add(line(p, z, GREY, { width: 1.5, dashed: true, closed: true }));
      for (const p of m.is) group.add(fill(p, z, BLUE, 0.22), line(p, z, BLUE, { width: 2.5, closed: true }));
      if (m.by >= 0.15) group.add(line([m.from.at, m.to.at], z, GREY, { width: 1.5 }));
      labels.push([thingName(m), middle(m.is[0]!)]);
    }
    for (const l of x.left) {
      for (const p of l.outline) group.add(fill(p, z, RED, 0.22), line(p, z, RED, { width: 3, closed: true }));
      labels.push([t('Left over: {what}', { what: thingName(l) }), middle(l.outline[0]!)]);
    }
    show(ed, group);
    labels.forEach(([text, [a, b]], i) => ed.overlay.label(`fits:layout${i}`, text, [a, b, z], { className: 'dim' }));
  }

  function use(x: LayoutSuggestion): void {
    c.close();
    if (ed.edit((d) => { applyCommands(d, x.ops, false, { maxOps: LAYOUT_OPS }); })) ed.toast(tn(x.moves.length, 'Layout used: {n} move. One undo takes it back.', 'Layout used: {n} moves. One undo takes it back.'));
  }

  async function keepIt(x: LayoutSuggestion, i: number): Promise<void> {
    let text: string;
    try { text = stageWithConstraints(source, x.ops, false, { maxOps: LAYOUT_OPS }).document.toString(); } catch (e) { return ed.toast(refusalWords(e)); }
    if (await keepDesign(ed, text, t('{room}, layout {n}', { room: room!.name, n: i + 1 })) && isOpen(c)) c.close();
  }
}
