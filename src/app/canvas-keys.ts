// The canvas from the keyboard (#482): one focusable region, Tab and Shift+Tab step through what can be selected
// on the floor (or the site), Enter goes to the properties and Escape comes back, and every change of the selection
// is said once in a polite live region. Order and wording are in canvas-order.ts.
import { wallLength } from './snap.ts';
import { showLength } from '../core/display-units.ts';
import { floorWalls } from './edits.ts';
import type { Editor, Selection } from './editor.ts';
import { CATALOGUE } from './catalogue.ts';
import { readingOrder, sentence, step, type Stop, type StopKind } from './canvas-order.ts';
import { describe, openingTitle, wallTitle } from './inspector.ts';
import { t, tn } from './i18n.ts';
import { byRef } from './selection-actions.ts';
import { visibleObjects } from './selection-draw.ts';
import { refOf, roomUnder, type P } from './selection-set.ts';
import { roofShapes } from './plan-roof.ts';
import { frameKey } from '../core/frame.ts';
import { roofIndexOfSrc, roofRef } from '../core/roof-level.ts';
import { docHouse } from './tool-roof.ts';

export interface CanvasKeys {
  /** the canvas takes keys for stepping: the Select tool, and no drag, typed length or other mode under way */
  ready: () => boolean;
  /** a pointer gesture is open: wait with announcing */
  busy: () => boolean;
  /** show the properties of the selection (its first control then takes the focus) */
  openProperties: () => void;
}

const middle = (pts: P[]): P => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
};

interface Target extends Stop { polys: P[][] }

/** Everything that can be selected on the level being viewed, in the order Tab goes. */
function targets(ed: Editor): Target[] {
  const house = docHouse(ed), vp = ed.vp;
  if (!house || !ed.doc) return [];
  const out: Target[] = [];
  const add = (ref: string, kind: StopKind, polys: P[][], room?: string) => out.push({ ref, kind, polys, at: middle(polys.flat()), ...(room ? { room } : {}) });
  if (vp.roof) {
    for (const s of roofShapes(house)) {
      if (frameKey(s) !== frameKey({ frame: vp.placedAs })) continue;          // another building's, in its own coordinates (#603)
      if (vp.otherRoof(roofIndexOfSrc(s.roof.src) ?? s.i)) continue;           // or at the same angle (#738)
      const [x0, y0, x1, y1] = s.outline;
      if (!ed.states.hides(roofRef(house, s.i))) add(roofRef(house, s.i), 'structure', [[[x0, y0], [x1, y1]]]);
      for (const part of s.parts) add(part.src, 'item', [[[part.box[0], part.box[1]], [part.box[2], part.box[3]]]]);
    }
  } else {
    const objects = visibleObjects(ed);
    for (const o of objects) {
      const kind: StopKind = o.layer === 'rooms' ? 'room' : o.layer === 'openings' ? 'opening' : o.type === 'wall' ? 'wall'
        : o.layer === 'walls' || o.layer === 'stairs' ? 'structure' : 'item';
      add(o.ref, kind, o.polys, kind === 'item' && o.layer !== 'site' ? roomUnder(objects, o.ref)?.ref : undefined);
    }
    if (vp.site) (house.site.plantings ?? []).forEach((p, i) => {
      const pts = (p.area ?? p.stroke?.points) as P[] | undefined;
      if (pts?.length && !ed.states.hides(`site.plantings[${i}]`)) add(`site.plantings[${i}]`, 'item', [pts]);
    });
  }
  const order = new Map(readingOrder(out).map((s, i) => [s.ref, i]));
  return out.sort((a, b) => order.get(a.ref)! - order.get(b.ref)!);
}

const roomWord = (room: any): string => String(room?.name || String(room?.key ?? '').replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()) || t('Room'));
const LIST_WORDS = (): Record<string, string> => ({ furniture: t('Furniture'), lamps: t('Lamp'), devices: t('Device'), outdoor: t('Outdoor item'), motion: t('Motion sensor'), leaks: t('Leak sensor'), power: t('Power sensor') });

/** One selected thing in words: its name, kind, room and floor. Never an entity or an internal id. */
export function words(ed: Editor, s: Selection): string {
  const value: any = ed.doc?.get(s.path);
  const fi = s.path[0] === 'floors' ? Number(s.path[1]) : -1;
  const floor = fi >= 0 ? String(ed.raw.floors?.[fi]?.name ?? ed.raw.floors?.[fi]?.id ?? '') : s.path[0] === 'site' ? t('Whole plot') : '';
  const extra = ed.states.isLocked(s.path) ? [t('locked')] : [];
  if (s.kind === 'wall') {
    const src = `${ed.raw.floors?.[fi]?.id}.walls[${s.path[3]}]`;
    const w = floorWalls(ed.raw, fi).find((x) => x.src === src);
    const n = Array.isArray(value) ? 0 : (value?.openings ?? []).filter((_: unknown, j: number) => !ed.states.out(`${src}.openings[${j}]`)).length;
    return sentence({ name: wallTitle(value), extra: [...(w ? [`${showLength(wallLength(w))}`] : []), ...(n ? [tn(n, '{n} opening', '{n} openings')] : []), ...extra], floor });
  }
  if (s.kind === 'opening') {
    const kind = value?.type === 'door' ? t('Door') : value?.type === 'open' ? t('Opening') : t('Window');
    return sentence({ name: openingTitle(value), kind, extra: [t('in {wall}', { wall: wallTitle(ed.doc?.get(s.path.slice(0, -2))).toLocaleLowerCase() }), ...extra], floor });
  }
  if (s.kind === 'room') return sentence({ name: roomWord(value), kind: t('Room'), extra, floor });
  const list = s.path[0] === 'floors' ? String(s.path[2]) : s.path[1] === 'outdoor' ? 'outdoor' : '';
  const kind = LIST_WORDS()[list];
  let name: string;
  if (kind) {
    const type = String(value?.type ?? '');
    const known = CATALOGUE.find((c) => c.type === type)?.name;
    // never describe()'s fall back to the entity
    name = String(value?.name || value?.label || '') || (known ? t(known) : type && (list === 'furniture' || list === 'outdoor') ? type.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()) : kind);
  } else name = s.path[2] === 'electrical' || s.path[4] === 'electrical' ? String(value?.name || String(value?.type ?? '').replaceAll('_', ' ') || t('Item')) : describe(ed, s).title;
  const room = fi >= 0 && kind ? standsIn(ed, s) : undefined;
  return sentence({ name, kind, extra, room, floor });
}
/** The name of the room a thing stands in. */
function standsIn(ed: Editor, s: Selection): string | undefined {
  const floor = docHouse(ed)?.floors[Number(s.path[1])];
  if (!floor || Number(s.path[1]) !== ed.vp.floor) return undefined;
  const found = roomUnder(visibleObjects(ed), refOf(s));
  if (!found || found.ref === refOf(s)) return undefined;
  const room = ed.selectionFrom({ src: found.ref });
  return room ? roomWord(ed.doc?.get(room.path)) : undefined;
}

export function selectionWords(ed: Editor): string {
  const all = ed.selected;
  return !all.length ? t('Selection cleared') : all.length > 1 ? t('{n} things selected', { n: all.length }) : words(ed, all[0]!);
}

/** Pan (and only if it does not fit, zoom out) until the thing is on screen; nothing when it is already. */
function reveal(ed: Editor, polys: P[][]): void {
  const vp = ed.vp, z = vp.floorZ(), el = vp.el;
  const rect = el.getBoundingClientRect(), bar = document.getElementById('context-bar')?.getBoundingClientRect();
  const view = { x0: 32, y0: 32, x1: el.clientWidth - 32, y1: el.clientHeight - 64 };
  if (bar?.height) {                                // the tool bar floats over the top or the bottom of the drawing
    if (bar.top - rect.top < el.clientHeight / 2) view.y0 = Math.max(view.y0, bar.bottom - rect.top + 12);
    else view.y1 = Math.min(view.y1, bar.top - rect.top - 12);
  }
  if (view.x1 <= view.x0 || view.y1 <= view.y0) return;
  const bounds = () => {
    const pts = polys.flat().map((p) => vp.toScreen([p[0], p[1], z]));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  };
  let b = bounds();
  if (b.x0 >= view.x0 && b.y0 >= view.y0 && b.x1 <= view.x1 && b.y1 <= view.y1) return;
  const scale = Math.min((view.x1 - view.x0) / (b.x1 - b.x0 || 1), (view.y1 - view.y0) / (b.y1 - b.y0 || 1));
  // the smallest move that brings it inside; something too big is centred
  const shift = (lo: number, hi: number, min: number, max: number) => hi - lo > max - min ? (min + max - lo - hi) / 2 : lo < min ? min - lo : hi > max ? max - hi : 0;
  const c = middle(polys.flat());
  const move = () => {
    b = bounds();
    const [x, y] = vp.toScreen([c[0], c[1], z]);
    const under = vp.floorPoint({ clientX: rect.left + x + shift(b.x0, b.x1, view.x0, view.x1), clientY: rect.top + y + shift(b.y0, b.y1, view.y0, view.y1) }, z)
      ?? [vp.controls.target.x, -vp.controls.target.z];
    const d = [c[0] - under[0], c[1] - under[1]], { right, up } = vp.groundAxes();
    vp.panBy(d[0]! * right[0] + d[1]! * right[1], d[0]! * up[0] + d[1]! * up[1]);
  };
  move();
  if (scale < 1) { vp.zoomBy(scale * 0.95); move(); }
}

export function mountCanvasKeys(ed: Editor, deps: CanvasKeys): { label: () => void } {
  const canvas = ed.vp.renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  const live = document.createElement('div');
  live.id = 'canvas-announce';
  live.className = 'sr-only';
  live.setAttribute('aria-live', 'polite');
  live.setAttribute('aria-atomic', 'true');
  document.body.append(live);

  // --- saying the selection ------------------------------------------------------------------
  let said = '', session = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const say = () => {
    if (deps.busy()) return schedule();
    const key = ed.selected.map(refOf).join('|');
    if (ed.session !== session) { session = ed.session; said = ''; live.textContent = ''; }
    if (key === said) return;
    said = key;
    const text = selectionWords(ed);
    live.textContent = '';                          // the same words for another thing are said again
    timer = setTimeout(() => { live.textContent = text; }, 40);
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(say, 120); };
  ed.on((what) => { if (what === 'selection') schedule(); });

  // --- the keys ------------------------------------------------------------------------------
  let came = false;                                 // the properties were reached with Enter: Escape there comes back
  let keyboard = false;                             // the canvas is being used from the keyboard: Enter goes to the properties
  let stepped: { ref: string; selected: string } | null = null;
  canvas.addEventListener('focus', () => { keyboard = canvas.matches(':focus-visible'); });
  // the ring is for keyboard focus: Chrome keeps :focus-visible when the pointer takes over an element that already has it
  canvas.addEventListener('pointerdown', () => { keyboard = false; canvas.dataset.pointer = ''; });
  canvas.addEventListener('blur', () => { delete canvas.dataset.pointer; });
  canvas.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !ed.doc || ed.error || !deps.ready()) return;
    if (e.key === 'Enter' && !e.shiftKey && keyboard && ed.selection) {
      e.preventDefault();
      e.stopPropagation();
      deps.openProperties();
      came = focusProperties();
      return;
    }
    if (e.key !== 'Tab') return;
    keyboard = true;
    delete canvas.dataset.pointer;
    const all = targets(ed), selected = ed.selection ? refOf(ed.selection) : '';
    let at = all.findIndex((x) => x.ref === selected);
    if (at < 0 && stepped && stepped.selected === selected) at = all.findIndex((x) => x.ref === stepped!.ref);
    for (let next = step(all.length, at, e.shiftKey); next !== null; next = step(all.length, next, e.shiftKey)) {
      const to = all[next]!, sel = byRef(ed, to.ref);
      if (!sel) continue;
      e.preventDefault();
      e.stopPropagation();
      ed.select(sel);
      stepped = { ref: to.ref, selected: refOf(sel) };
      reveal(ed, to.polys);
      return;
    }
    // past the end: the browser moves the focus on, out of the canvas
  });

  // --- the properties and back ---------------------------------------------------------------
  const panel = document.getElementById('panel');
  panel?.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement;
    if (e.key !== 'Escape' || !came || target.getAttribute('aria-expanded') === 'true') return;
    // a text field puts its old value back itself (panel.ts); elsewhere Escape would also deselect
    if (!target.matches('input, textarea, select')) { e.preventDefault(); e.stopPropagation(); }
    came = false;
    setTimeout(() => { if (document.activeElement === document.body || panel.contains(document.activeElement)) canvas.focus({ preventScroll: true }); });
  }, true);
  document.addEventListener('pointerdown', () => { came = false; }, true);
  canvas.addEventListener('focus', () => { came = false; });

  return {
    label() {
      const vp = ed.vp;
      const where = vp.site ? t('Whole plot') : vp.roof ? t('Roof') : String(vp.floors[vp.floor]?.name ?? '');
      const label = ed.doc ? t('House drawing: {where}, {view}. Tab steps through the things in it.', { where, view: vp.mode === 'plan' ? t('Plan') : '3D' }) : t('House drawing');
      if (canvas.getAttribute('aria-label') !== label) canvas.setAttribute('aria-label', label);
    },
  };
}

/** The first control of the properties: a field before a button, so that Enter again does not leave by accident. */
function focusProperties(): boolean {
  const root = document.getElementById('properties');
  const first = [...root?.querySelectorAll<HTMLElement>('input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)') ?? [],
    ...root?.querySelectorAll<HTMLElement>('button:not(:disabled), summary, a[href]') ?? []].find((e) => e.offsetParent !== null);
  first?.focus();
  return !!first;
}
