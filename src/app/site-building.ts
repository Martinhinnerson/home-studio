// A detached building as one thing on the site plan (#601): drag it to move it (a ghost outline follows,
// Escape cancels), and a small bar turns, copies or deletes the one last moved or chosen in the Site tab.
// A plain click is left alone. Every action is one command (building.move, .turn, .copy, .delete), one
// step of undo.

import { docHouse } from './tool-roof.ts';
import { askYes } from './ask-dialog.ts';
import * as THREE from 'three';
import { buildings } from '../core/outbuild.ts';
import { showLength } from '../core/display-units.ts';
import type { Floor, House, Rect } from '../core/spec.ts';
import { boxOnSite, rectRing, ringToSite, toOwn, toSite } from '../core/frame.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';
import { ACCENT, marker, polyline } from './overlay.ts';
import { sitePick, polyDist } from './site-pick.ts';
import { r3, type P } from './snap.ts';
import { onAxis } from './tool-base.ts';
import { toolOverlay } from './tool-overlay.ts';

export interface SiteBuilding { name: string; floors: Floor[]; base: Floor; 
  box: Rect;        // the upright box round it on the site
  own: Rect;        // its walls' box in its own coordinates (the same without a place of its own, #603)
  rot: number;
}

function h(tag: string, attrs: Record<string, string>, ...children: (Node | string)[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

const inBox = (p: P, b: Rect, tol = 0) => p[0] >= b[0] - tol && p[0] <= b[2] + tol && p[1] >= b[1] - tol && p[1] <= b[3] + tol;

/** The detached buildings with the box round their base floor's walls. */
export function siteBuildingsOf(house: House): SiteBuilding[] {
  const out: SiteBuilding[] = [];
  for (const [name, floors] of buildings(house.floors)) {
    const base = floors.find((f) => f.z >= -1e-6) ?? floors[0]!;
    const rs = base.walls.map((w) => w.rect);
    if (!rs.length) continue;
    const own: Rect = [Math.min(...rs.map((r) => r[0])), Math.min(...rs.map((r) => r[1])), Math.max(...rs.map((r) => r[2])), Math.max(...rs.map((r) => r[3]))];
    out.push({ name, floors, base, own, box: boxOnSite(base.frame, own), rot: base.frame?.rot ?? 0 });
  }
  return out;
}

/** The building at p: on its walls or in one of its rooms (an L-shaped one's empty corner is not it). */
export function buildingAt(house: House, q: P, tol: number): SiteBuilding | null {
  return siteBuildingsOf(house).find((b) => {
    const p = toOwn(b.base.frame, q) as P;
    return inBox(p, b.own, tol) && (!b.base.rooms.length
    || b.base.walls.some((w) => inBox(p, w.rect, tol))
    || b.base.rooms.some((r) => (r.points ? polyDist(p, r.points as P[]) <= tol : r.rects.some((x) => inBox(p, x, tol)))));
  }) ?? null;
}

/** p turned about mid. */
const about = (mid: P, p: readonly number[], deg: number): P => {
  if (!deg) return [p[0]!, p[1]!];
  const [x, y] = toSite({ at: mid, rot: deg }, [p[0]! - mid[0], p[1]! - mid[1]]);
  return [x, y];
};
/** The same turn, the short way round (-180 to 180), to a hundredth. */
const near = (deg: number) => Math.round((((deg % 360) + 540) % 360 - 180) * 100) / 100;
const degrees = (deg: number) => `${Math.round((((deg % 360) + 360) % 360) * 10) / 10}°`;

const overlap = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Where a copy goes: beside the original, inside the plot and clear of the other buildings where there is room. */
export function copyOffset(house: House, b: SiteBuilding): [number, number] {
  const w = r3(b.box[2] - b.box[0] + 1), d = r3(b.box[3] - b.box[1] + 1), plot = house.site.plot;
  const taken = [house.site.footprint, ...siteBuildingsOf(house).map((x) => x.box)];
  const tries: [number, number][] = [[w, 0], [-w, 0], [0, -d], [0, d], [w, -d], [-w, -d], [w, d], [-w, d]];
  return tries.find(([x, y]) => {
    const q: Rect = [b.box[0] + x, b.box[1] + y, b.box[2] + x, b.box[3] + y];
    return q[0] >= plot[0] && q[1] >= plot[1] && q[2] <= plot[2] && q[3] <= plot[3] && !taken.some((o) => overlap(q, o));
  }) ?? [w, 0];
}

/** A name no building or floor has yet. */
export function copyName(house: House, name: string): string {
  const used = new Set([...house.floors.flatMap((f) => [f.building, f.name, f.id])].filter(Boolean).map((s) => String(s).toLowerCase()));
  const stem = name.replace(/\s+\d+$/, '');
  let n = 2;
  while (used.has(`${stem} ${n}`.toLowerCase())) n++;
  return `${stem} ${n}`;
}

/** What core reports as left in place, in the user's language. */
function stayed(list: string[]): string {
  const kinds: [string, (name: string) => string][] = [
    ['garden thing', (name) => t('garden thing {name}', { name })], ['garden feature', (name) => t('garden feature {name}', { name })],
    ['ramp', (name) => t('ramp {name}', { name })], ['ground line', (name) => t('ground line {name}', { name })],
    ['saved view', (name) => t('saved view {name}', { name })], ['walkthrough', (name) => t('walkthrough {name}', { name })],
    ['section cut', (name) => t('section cut {name}', { name })],
  ];
  return list.map((s) => {
    const k = kinds.find(([p]) => s === p || s.startsWith(p + ' '));
    return k ? k[1](s.slice(k[0].length).trim()) : s;
  }).join(', ');
}

export class SiteBuildings {
  /** Show the designs of a building (#688, designs-view.ts). */
  openDesigns: ((name: string) => void) | null = null;
  private name: string | null = null;
  private grab: { b: SiteBuilding; from: P; by: P; was: string | null; turn?: number } | null = null;     // turn: degrees so far, by the handle
  private angle: HTMLInputElement | null = null;
  private knobAt = '';
  private bar: HTMLElement | null = null;

  constructor(private readonly ed: Editor) {
    ed.on?.(() => this.sync());
    // the handle keeps its size and distance on the screen while the plan is zoomed
    const rendered = ed.vp.onRender;
    ed.vp.onRender = () => {
      rendered?.();
      const key = this.name && this.shown ? `${ed.vp.mode}|${ed.vp.metresPerPixel()}` : '';
      if (key === this.knobAt || this.grab) return;
      this.knobAt = key;
      this.drawKnob();
    };
  }

  get picked(): string | null { return this.name; }
  get dragging(): boolean { return !!this.grab; }
  private get ov() { return toolOverlay(this.ed.vp); }
  private get shown(): boolean { return this.ed.vp.site && !!this.ed.house; }
  private current(): SiteBuilding | null {
    return (this.shown && this.name && siteBuildingsOf(this.ed.house!).find((b) => b.name === this.name)) || null;
  }

  pick(name: string | null): void {
    this.name = name;
    if (name && this.ed.selection) this.ed.select(null);
    this.sync();
  }

  private point(ev: PointerEvent): P | null {
    const p = this.ed.vp.sitePoint(ev, this.ed.house?.site);
    return p && [p[0], p[1]];
  }

  /** The building a drag from here would move: in the plan, by mouse or pen (a finger only the chosen one). */
  at(ev: PointerEvent): SiteBuilding | null {
    if (!this.shown || this.ed.vp.mode !== 'plan') return null;
    if (this.onKnob(ev)) return this.current();
    const house = this.ed.house!, p = this.point(ev);
    if (!p) return null;
    const tol = Math.max(0.05, 6 * this.ed.vp.metresPerPixel()), b = buildingAt(house, p, tol);
    if (!b || (ev.pointerType === 'touch' && b.name !== this.name)) return null;
    const hit = sitePick(house, p, tol);
    return hit && house.site.outdoor.some((i) => i.uid === hit) ? null : b;      // a thing standing there goes first
  }

  /** Where the turning handle is: out from the building's own north side. */
  private knob(b: SiteBuilding, by = 0): { mid: P; at: P } {
    const [x0, y0, x1, y1] = b.own, f = b.base.frame, away = Math.max(0.6, 34 * this.ed.vp.metresPerPixel());
    const mid = toSite(f, [(x0 + x1) / 2, (y0 + y1) / 2]) as P, at = toSite(f, [(x0 + x1) / 2, y1 + away]) as P;
    return by ? { mid, at: about(mid, at, by) } : { mid, at };
  }
  private onKnob(ev: PointerEvent): boolean {
    const b = this.current(), p = b && this.ed.vp.mode === 'plan' && this.point(ev);
    if (!b || !p) return false;
    const { at } = this.knob(b);
    return Math.hypot(p[0] - at[0], p[1] - at[1]) <= (ev.pointerType === 'touch' ? 24 : 12) * this.ed.vp.metresPerPixel();
  }
  private drawKnob(by = 0): void {
    const b = this.current();
    if (!b || this.ed.vp.mode !== 'plan') return this.ov.clear('building-turn');
    const { mid, at } = this.knob(b, by), z = (this.ed.house?.site.grade ?? 0) + 0.1;
    const edge = about(mid, toSite(b.base.frame, [(b.own[0] + b.own[2]) / 2, b.own[3]]) as P, by);
    const g = new THREE.Group();
    g.add(polyline([[...edge, z], [...at, z]], ACCENT), marker([...at, z], ACCENT, 7 * this.ed.vp.metresPerPixel()));
    this.ov.set('building-turn', g);
  }

  down(ev: PointerEvent): boolean {
    if (this.onKnob(ev)) {
      const b = this.current()!;
      this.grab = { b, from: this.point(ev)!, by: [0, 0], was: this.name, turn: 0 };
      return true;
    }
    const b = this.at(ev), from = b && this.point(ev);
    if (!b || !from) return false;
    this.grab = { b, from, by: [0, 0], was: this.name };
    return true;
  }

  private ghost(b: SiteBuilding, by: P, deg = 0): void {
    const z = this.ed.house?.site.grade ?? 0, { mid } = this.knob(b);
    const ring = ringToSite(b.base.frame, rectRing(b.own)).map((p) => about(mid, p, deg));
    this.ov.set('site-building', polyline(ring.map((p) => [p[0] + by[0], p[1] + by[1], z + 0.08] as [number, number, number]), ACCENT, true));
  }

  drag(ev: PointerEvent): void {
    const g = this.grab, q = this.point(ev);
    if (!g || !q) return;
    if (g.turn !== undefined) return this.swing(g, q, ev);
    const step = ev.altKey ? 0 : this.ed.gridStep, snap = (v: number) => r3(step > 0 ? Math.round(v / step) * step : v);
    const to = ev.shiftKey ? onAxis(g.from, q) : q;
    g.by = [snap(to[0] - g.from[0]), snap(to[1] - g.from[1])];
    const [dx, dy] = g.by;
    this.ov.track(ev);
    this.ghost(g.b, g.by);
    this.ov.tag('site-building', t('{name} moved {length}', { name: g.b.name, length: showLength(Math.hypot(dx, dy)) }),
      new THREE.Vector3((g.b.box[0] + g.b.box[2]) / 2 + dx, (g.b.box[1] + g.b.box[3]) / 2 + dy, (this.ed.house?.site.grade ?? 0) + 0.1).toArray() as [number, number, number], 'dim');
    this.ed.live(dx || dy ? [{ op: 'building.move', building: g.b.name, by: [dx, dy] } as EditCommand] : []);
  }

  /** The handle dragged: steps of 15 degrees on the site, free with Alt. */
  private swing(g: NonNullable<SiteBuildings['grab']>, q: P, ev: PointerEvent): void {
    const { mid } = this.knob(g.b), dir = (p: P) => (Math.atan2(p[1] - mid[1], p[0] - mid[0]) * 180) / Math.PI;
    if (Math.hypot(q[0] - mid[0], q[1] - mid[1]) < 0.05) return;
    const to = g.b.rot + dir(q) - dir(g.from), at = ev.altKey ? Math.round(to * 10) / 10 : Math.round(to / 15) * 15;
    g.turn = near(at - g.b.rot);
    this.ov.track(ev);
    this.ghost(g.b, [0, 0], g.turn);
    this.drawKnob(g.turn);
    this.ov.tag('site-building', degrees(at), [...mid, (this.ed.house?.site.grade ?? 0) + 0.1], 'dim');
    this.ed.live(g.turn ? [{ op: 'building.turn', building: g.b.name, deg: g.turn } as EditCommand] : []);
  }

  /** Let go. False: the press did not move, so it is the click it looks like. */
  up(moved: boolean): boolean {
    const g = this.grab;
    this.grab = null;
    this.clearGhost();
    if (!g) return true;
    if (g.turn !== undefined) {
      if (moved && g.turn) this.turn(g.turn);
      else this.ed.live([]);
      this.sync();
      return true;
    }
    const [dx, dy] = g.by;
    if (!moved || (!dx && !dy)) { this.sync(); return moved; }
    this.name = g.b.name;
    if (this.ed.selection) this.ed.select(null);
    this.run({ op: 'building.move', building: g.b.name, by: [dx, dy] } as EditCommand);
    this.sync();
    return true;
  }

  private clearGhost(): void {
    this.ov.clear('site-building');
    this.ov.tag('site-building', null);
  }

  cancel(): void {
    if (!this.grab) return;
    this.name = this.grab.was;
    this.grab = null;
    this.clearGhost();
    this.sync();
  }

  key(e: KeyboardEvent): boolean {
    if (e.key !== 'Escape' || !this.current()) return false;
    this.pick(null);
    return true;
  }

  /** One command, one step of undo; what it left behind or refused is said. */
  private run(c: EditCommand): boolean {
    let message = '', left: string[] = [];
    const ok = this.ed.edit((doc) => {
      try { left = (applyCommands(doc, [c])[0]?.stays as string[] | undefined) ?? []; } catch (e) { message = (e as Error).message; throw e; }
    });
    if (!ok) this.ov.note(message || t('the change was refused'), 'error', 8000);
    else if (left.length) this.ov.note(t('Left where it was: {list}', { list: stayed(left) }), 'info', 6000);
    else this.ov.clearNote();
    return ok;
  }

  turn(deg: number): void {
    const b = this.current();
    if (b) this.run({ op: 'building.turn', building: b.name, deg } as EditCommand);
  }

  copy(): void {
    const b = this.current();
    if (!b) return;
    const name = copyName(this.ed.house!, b.name), by = copyOffset(this.ed.house!, b);
    if (!this.run({ op: 'building.copy', building: b.name, name, by } as EditCommand)) return;
    this.pick(name);
    this.ed.toast(t('{name} added. Links to Home Assistant are not copied.', { name }));
  }

  async remove(): Promise<void> {
    const b = this.current();
    if (!b) return;
    const cmd = { op: 'building.delete', building: b.name } as Record<string, unknown>;
    // asked on a copy first: links to Home Assistant are lost only after a yes
    try { applyCommands(this.ed.doc!.clone(), [cmd as EditCommand]); } catch (e) {
      if (!/pass drop_refs|give drop_refs/.test((e as Error).message)) return void this.ov.note((e as Error).message, 'error', 8000);
      if (!await askYes(t('Delete {name} and remove its links to Home Assistant?', { name: b.name }), t('Delete'), true)) return;
      cmd.drop_refs = true;
    }
    if (!this.run(cmd as EditCommand)) return;
    this.pick(null);
    this.ed.toast(t('{name} deleted', { name: b.name }));
  }

  /** The chosen building as the file has it now, ahead of the drawn house. */
  private written(): SiteBuilding | null {
    const house = this.current() && docHouse(this.ed);
    return (house && siteBuildingsOf(house).find((b) => b.name === this.name)) || null;
  }

  /** The bar shows while a building is chosen on the site plan. */
  private sync(): void {
    const b = this.current();
    this.drawKnob();
    // the angle in the file: the drawn house may still show the one just undone, and typing that one again must count
    if (b && this.angle && document.activeElement !== this.angle) this.angle.value = String(Math.round((this.written() ?? b).rot * 100) / 100);
    if (!b) {
      if (this.bar) this.bar.hidden = true;
      return;
    }
    if (!this.bar) {
      this.bar = h('div', { class: 'site-building-bar', role: 'toolbar' }) as HTMLElement;
      this.ed.vp.el.closest('#viewport')?.append(this.bar);
    }
    this.bar.hidden = false;
    if (this.bar.dataset.name === b.name) return;
    this.bar.dataset.name = b.name;
    this.bar.setAttribute('aria-label', t('Building {name}', { name: b.name }));
    const button = (id: string, label: string, onclick: () => void, title = '') => {
      const el = h('button', { type: 'button', 'data-building-action': id, ...(title ? { title } : {}) }, label) as HTMLButtonElement;
      el.onclick = onclick;
      return el;
    };
    const angle = this.angle = h('input', { type: 'number', step: '1', inputmode: 'decimal', 'data-building-angle': '', 'aria-label': t('Angle of the building'), title: t('Degrees counter-clockwise. Or drag the round handle: steps of 15°, free with Alt.') }) as HTMLInputElement;
    angle.value = String(Math.round(b.rot * 100) / 100);
    const take = angle.onchange = () => {
      // the angle in the file: the drawn house can still be a step behind (just after an undo or a turn)
      const now = this.written(), v = angle.value.trim() === '' ? NaN : Number(angle.value);
      if (!now) return;
      const by = near(v - now.rot);
      if (Number.isFinite(v) && Math.abs(by) > 0.005) this.turn(by);
      angle.value = String(Math.round((this.written()?.rot ?? 0) * 100) / 100);
    };
    angle.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); take(); angle.blur(); } else if (e.key === 'Escape') { angle.value = String(this.current()?.rot ?? 0); angle.blur(); } e.stopPropagation(); };
    this.bar.replaceChildren(h('strong', {}, b.name),
      button('left', t('Turn left'), () => this.turn(90), t('A quarter turn counter-clockwise')),
      button('right', t('Turn right'), () => this.turn(-90), t('A quarter turn clockwise')),
      h('label', { class: 'site-building-angle' }, angle, '°'),
      button('designs', t('Designs'), () => this.openDesigns?.(b.name)),
      button('copy', t('Copy'), () => this.copy()),
      button('delete', t('Delete'), () => this.remove()),
      button('done', t('Done'), () => this.pick(null)));
  }
}

const perEditor = new WeakMap<Editor, SiteBuildings>();
export function siteBuildings(ed: Editor): SiteBuildings {
  let s = perEditor.get(ed);
  if (!s) perEditor.set(ed, s = new SiteBuildings(ed));
  return s;
}

/** The Site tab's list of detached buildings: choose one to turn, copy, delete or drag it. */
export function buildingList(ed: Editor): HTMLElement | null {
  const house = docHouse(ed), all = house ? siteBuildingsOf(house) : [];      // of the file as it is now
  if (!all.length) return null;
  const list = h('section', { class: 'room-list', 'aria-label': t('Buildings') }) as HTMLElement;
  list.append(h('h4', {}, t('Buildings · ') + all.length), h('div', { class: 'sub' }, t('Choose one, or drag it on the plan with the Select tool.')));
  for (const b of all) {
    const el = h('button', { type: 'button', 'data-building': b.name }) as HTMLButtonElement;
    el.onclick = () => siteBuildings(ed).pick(b.name);
    el.append(h('span', {}, b.name), h('span', {}, b.floors.length === 1 ? t('1 floor') : t('{n} floors', { n: b.floors.length })));
    list.append(el);
  }
  return list;
}
