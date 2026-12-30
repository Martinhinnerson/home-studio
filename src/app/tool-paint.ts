// The Paint tool: a colour or material onto a wall face, a room's floor or an item. A wall face is
// painted per segment (#47): the face as seen from one room, up to wall junctions and full-height openings, as a
// full-height band of the wall's finish (never a part of its own). How far a click goes, this part, the whole room or all
// like it, is `reach`; Alt goes one step wider (#1006). Every click is one `paint` command and one undo step
// (paint-reach.ts, fetched with the tool). Shift-click picks a material up; X takes the second colour (#1007).
import { showLength } from '../core/display-units.ts';
import { swatchColor } from './panel.ts';
import { materialName } from './inherited-field.ts';
import { ceilingWords, floorWords } from './paint-shown.ts';
import { roomsOf, type FloorRooms } from '../core/material-catalogue.ts';
import type { Hit, NotPainted, PaintTarget, WholeHouse } from './paint-target.ts';
import type { PaintHover } from './paint-hover.ts';
import { loadPaint } from '#paint';
import type { Clicked, Painted, Reach } from './paint-reach.ts';
import { DRAW, prismEdges } from './overlay.ts';
import { faceSide, project, type P, type WallLine } from './snap.ts';
import type { Selection } from './editor.ts';
import { Tool } from './tool-base.ts';
import type { Viewport } from './viewport.ts';
import type { House, Wall } from '../core/spec.ts';
import { faceSegmentAt, sideNormal, type FaceSegment, type FaceSide } from '../geom/face-segment.ts';
import { analyzeWalls, type WallGraph } from '../geom/wall-graph.ts';
import { t } from './i18n.ts';

/** What a click does to a thing, with the list of every part that takes a colour: fetched when Paint is first used. */
const targets = () => import('./paint-target.ts');
/** The click itself, with the paint command. */
const brush = async () => { const [m] = await Promise.all([import('./paint-reach.ts'), loadPaint()]); return m; };
/** What a click will do, told beside the pointer. */
const teller = () => import('./paint-hover.ts');
const WIDER: Record<Reach, Reach> = { this: 'room', line: 'room', room: 'house', house: 'house' };

const RECENT_COLOURS = 'studio-recent-colours';
const RECENT_LIMIT = 8;
const HEX = /^#[0-9a-f]{6}$/i;

function loadRecentColours(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT_COLOURS) ?? '[]');
    return Array.isArray(saved)
      ? saved.filter((value): value is string => typeof value === 'string' && HEX.test(value)).slice(0, RECENT_LIMIT)
      : [];
  } catch {
    return [];
  }
}

/** A wall face under the pointer: the wall, its side and how far along it (metres from `from`). */
interface FaceHit { wall: WallLine; side: FaceSide; t: number }

/** The material showing on a face value at `t` metres along it: the last full-height band there, else the face's own. */
function materialAt(v: unknown, t: number): string | null {
  if (typeof v === 'string') return v;
  if (!Array.isArray(v)) return null;
  let base: string | null = null, band: string | null = null;
  for (const e of v) {
    if (typeof e === 'string') base = e;
    else if (e && typeof e === 'object' && e.z === undefined && typeof e.material === 'string') {
      const lo = typeof e.offset === 'number' ? e.offset : -Infinity;
      const hi = typeof e.width === 'number' ? (typeof e.offset === 'number' ? e.offset : 0) + e.width : Infinity;
      if (lo <= t && t <= hi) band = e.material;
    }
  }
  return band ?? base;
}

export class PaintTool extends Tool {
  readonly name = 'paint';
  readonly hint = t('Click: paint. Alt: one step wider. Shift: pick up a colour.');
  /** '' is the original: a click takes the thing's own colour away (#1007). */
  material = '#c8d6e5';
  /** The other colour: the one used before this, for X. */
  second = '';
  /** How far a click goes. */
  reach: Reach = 'this';
  private last: Painted | null = null;
  /** A click in a room paints its ceiling, not its floor (#892): no view of the editor shows a ceiling to click. */
  ceilings = false;
  private sampling = false;

  private setSampling(active: boolean): void {
    this.sampling = active;
    this.onPick?.(this.material);
    this.vp.el.style.cursor = active ? 'crosshair' : '';
    if (active) {
      this.face(null);
      this.tell?.clear();
      this.ed.toast(t('Click a wall, floor or object to sample its material.'));
    }
  }

  key(e: KeyboardEvent): boolean {
    if (e.key.toLowerCase() === 'x' && !e.shiftKey && !e.altKey) { if (!e.repeat) this.swap(); return true; }
    if (e.key !== 'Escape' || !this.sampling) return false;
    this.setSampling(false);
    return true;
  }
  private graph: { house: House; fi: number; g: WallGraph } | null = null;
  private recentColours = loadRecentColours();
  onPick: ((m: string) => void) | null = null;

  /** The panel is paint-picker.ts, fetched when Paint is first chosen (#1003). */
  private opened = 0;
  options(el: HTMLElement): void {
    const turn = ++this.opened, tool = this;
    el.innerHTML = `<h3>${t('Paint')}</h3>`;
    void import('./paint-picker.ts').then(({ paintPicker }) => {
      if (turn !== this.opened) return;                        // another tool was chosen meanwhile
      const picker = paintPicker(this.ed, {
        get material() { return tool.material; }, get recent() { return tool.recentColours; }, get sampling() { return tool.sampling; },
        get second() { return tool.second; }, swap: () => this.swap(),
        get reach() { return tool.reach; }, set reach(r) { tool.reach = r; },
        get ceilings() { return tool.ceilings; }, set ceilings(on) { tool.ceilings = on; },
        take: (m, label) => this.take(m, label), sample: (on) => this.setSampling(on),
        use: (m, done) => { this.arm(m, done); if (done) this.rememberColour(m); this.onPick?.(m); },
      });
      el.replaceChildren(picker.el);
      this.onPick = picker.sync;
      this.parts = picker.places.parts;
      picker.fit();                                             // it is on the page now: the phone's sheet is as high as it
    }, () => this.ed.toast(t('This part could not be loaded. Reload the page.')));
  }

  /** What the pointer is on in 3D. Skirting and the casings round doors and windows are drawn with the wall, in the same
   *  object: only their material tells them from it (#1009). */
  private pick(ev: PointerEvent | MouseEvent): ReturnType<Viewport['pick']> {
    const hit = this.vp.pick(ev);
    return hit?.extras.wallPart && hit.mat === 'trim' ? { ...hit, extras: { ...hit.extras, role: 'trim' } } : hit;
  }

  /** The wall face under the pointer (3D: the wall's objects; plan: the side of the wall the pointer is on, near
   *  misses included). A window, a door or a skirting is not the wall (#997). */
  private faceAt(ev: PointerEvent | MouseEvent, hit = this.vp.drafting || !this.ed.ready ? null : this.pick(ev)): FaceHit | null {
    if (this.vp.drafting) {
      let h = this.ed.planPick(ev);
      // a passage without a leaf has nothing to paint of its own: there the wall is meant. A door or window is itself (#997)
      if (h?.layer === 'openings' && (this.ed.doc!.get([...this.ed.doc!.pathOf(h.wall!), 'openings', h.index!]) as any)?.type === 'open') h = this.ed.planPick(ev, { hidden: ['openings'] });
      if (!h || h.layer !== 'walls' || !h.src) return null;
      const w = this.walls.find((x) => x.src === h.src);
      return w ? { wall: w, side: faceSide(h.p, w), t: project(h.p, w).t } : null;
    }
    if (!hit?.extras.wallPart || hit.extras.role === 'window' || hit.extras.role === 'trim') return null;
    const w = this.ed.wallAtPoint(String(hit.extras.floor), hit.point);
    if (!w) return null;
    const p: P = [hit.point[0], hit.point[1]];
    return { wall: w.wall, side: faceSide(p, w.wall), t: project(p, w.wall).t };
  }

  /** The built walls of the hit wall's floor, their graph and the wall's index in them. */
  private built(src: string): { walls: Wall[]; g: WallGraph; index: number; floor: House["floors"][number] } | null {
    const house = this.ed.house;
    if (!house) return null;
    const fi = house.floors.findIndex((f) => f.walls.some((w) => w.src === src));
    if (fi < 0) return null;
    if (!this.graph || this.graph.house !== house || this.graph.fi !== fi) this.graph = { house, fi, g: analyzeWalls(house.floors[fi].walls) };
    const floor = house.floors[fi];
    const { walls } = floor;
    return { walls, floor, g: this.graph.g, index: walls.findIndex((w) => w.src === src) };
  }

  /** The part of the face a click there paints: its segment, or the whole face (the wall line). */
  segment(h: FaceHit, whole: boolean): FaceSegment | null {
    const b = this.built(h.wall.src);
    if (!b || b.index < 0) return null;
    const length = b.g.segments[b.index].length;
    if (whole) return { wall: b.index, side: h.side, a: 0, b: length, length, whole: true, atStart: true, atEnd: true, by: [null, null] };
    return faceSegmentAt(b.walls, b.index, h.side, h.t, b.floor, b.g) ?? null;
  }

  /** What the panel lists the parts in, and what tells of the thing under the pointer (paint-hover.ts, #1005). */
  private parts: HTMLElement | null = null;
  private tell: PaintHover | null = null;
  private over: PointerEvent | null = null;
  private at: PointerEvent | null = null;
  private drawnFace = '';
  hover(ev: PointerEvent): void {
    // once a frame: in 3D each look under the pointer casts a ray through the model
    if (!this.over) requestAnimationFrame(() => {
      const at = this.over;
      this.over = null;
      if (at && this.on) this.look(at);
    });
    this.over = this.at = ev;
  }

  pointerLeft(): void {
    this.over = this.at = null;
    this.face(null);
    this.tell?.clear();
  }

  /** Show what a click here would do. */
  private look(ev: PointerEvent): void {
    if (!this.ed.ready || this.ed.alternative) { this.face(null); this.tell?.clear(); return; }
    const over = this.vp.drafting ? null : this.pick(ev), h = this.faceAt(ev, over), far = this.reachOf(ev), pick = this.sampling || ev.shiftKey;
    const way = { material: this.material, pick, reach: far, far: far === 'room' ? t('Whole room') : far === 'house' ? t('All like it') : '' };
    const seg = h && this.segment(h, far === 'line');
    this.face(h, seg);
    if (h) {
      if (!seg) return this.tell?.clear();
      const raw = this.ed.doc!.get(this.ed.doc!.pathOf(h.wall.src)) as any;
      return this.tell?.show(ev, { wall: { room: this.roomAt(h)?.label ?? null, part: `${seg.whole ? t('whole face') : t('this part|wall')} · ${showLength(this.span(h, seg))}`, now: this.nowOn(raw, h), from: seg.a, clicked: this.clickedOf(h, raw) } }, way);
    }
    const sel = over ? this.ed.selectionFrom(over.extras, over.point) : this.vp.drafting ? this.ed.pickSelection(ev) : null;
    if (!sel) return this.tell?.clear();
    this.tell?.show(ev, { sel, hit: over ? this.hitOf(over, sel) : {}, ceiling: this.ceilings || over?.extras.role === 'ceiling' }, way);
  }

  /** Which of the thing's objects is under the pointer, and where on it, with the height from its floor. */
  private hitOf(over: { obj: { name: string }; extras: Record<string, any>; point: ArrayLike<number> }, sel: Selection): Hit {
    const { extras, point } = over, on = sel.path[0] === 'floors' ? this.ed.house?.floors[Number(sel.path[1])]?.z ?? this.fz : null;
    return { role: extras.role, name: over.obj.name, wallPart: !!extras.wallPart, ...(Array.isArray(extras.over) ? { over: extras.over } : {}), ...(on === null ? {} : { at: [point[0]!, point[1]!, point[2]! - on] }) };
  }

  private span(h: FaceHit, seg: FaceSegment): number {
    const s = this.built(h.wall.src)!.g.segments[seg.wall]!;
    return (seg.atEnd ? s.length + s.ext[1] : seg.b) - (seg.atStart ? -s.ext[0] : seg.a);
  }

  /** The outline of a wall face's part; drawn once for each part. */
  private face(h: FaceHit | null, seg: FaceSegment | null = null): void {
    const key = h && seg ? JSON.stringify([this.ed.revision, h.wall.src, h.side, seg.a, seg.b]) : '';
    if (key === this.drawnFace) return;
    this.drawnFace = key;
    if (!h || !seg) return this.ov.set('paint-face', null);
    const b = this.built(h.wall.src)!, s = b.g.segments[b.index]!, N = sideNormal(s.dir, h.side), half = s.thickness / 2;
    const a = seg.atStart ? -s.ext[0] : seg.a, e = seg.atEnd ? s.length + s.ext[1] : seg.b;
    const at = (u: number, off: number): [number, number] => [s.a[0] + s.dir[0] * u + N[0] * off, s.a[1] + s.dir[1] * u + N[1] * off];
    this.ov.set('paint-face', prismEdges([at(a, half), at(e, half), at(e, half + 0.03), at(a, half + 0.03)], this.fz + 0.01, this.fz + (b.walls[b.index]?.height ?? b.floor.height) - 0.01, DRAW));
  }

  /** The face segment last painted (for checks). */
  lastPainted: { src: string; side: FaceSide; a: number; b: number; whole: boolean } | null = null;

  private paintFace(h: FaceHit, ev: PointerEvent): void {
    const doc = this.ed.doc!;
    const raw = doc.get(doc.pathOf(h.wall.src)) as any;
    if (this.sampling || ev.shiftKey) return this.take(this.nowOn(raw, h));
    const reach = this.reachOf(ev);
    if (reach !== 'line' && !this.segment(h, false)) return;
    this.paint(this.clickedOf(h, raw), reach);
  }

  private clickedOf(h: FaceHit, raw: any): Clicked {
    const room = this.roomAt(h);
    return { at: { target: h.wall.src, side: h.side, at: h.t, ...(room ? { room: room.key } : {}) }, wall: { side: h.side, room: room?.label ?? null, outer: !!raw?.outer } };
  }

  /** The material a wall face has here. */
  private nowOn(raw: any, h: FaceHit): string { return materialAt(raw?.finish?.[h.side], h.t) ?? raw?.material ?? 'wall'; }

  /** Window frames or skirting: one colour in the whole house, changed after a question (#1009). */
  private wholeHouse(to: WholeHouse): void {
    void import('./paint-house-colour.ts').then((m) => m.offerHouseColour(this.ed, to, this.material)).then((done) => { if (done) this.rememberColour(this.material); }, () => this.ed.toast(t('This part could not be loaded. Reload the page.')));
  }

  /** How far this click goes: what is chosen, with Alt one step wider. */
  reachOf(ev: { altKey: boolean }): Reach { return ev.altKey ? WIDER[this.reach] : this.reach; }

  /** One click: one paint command, one undo step. */
  private paint(clicked: Clicked, reach: Reach): void {
    const was = this.ed.doc!.toString(), material = this.material;
    void brush().then((m) => {
      if (this.ed.doc?.toString() !== was) return;
      const p = m.paintIt(this.ed, clicked, material, reach, this.painted);
      if (p) this.painted(p);
    }, () => this.ed.toast(t('This part could not be loaded. Reload the page.')));
  }

  private painted = (p: Painted): void => {
    this.last = p;
    this.rememberColour(p.material);
    const c = p.result.changes[0];
    if (!p.clicked.wall || !c || typeof p.clicked.at.target !== 'string') return;
    this.lastPainted = { src: p.clicked.at.target, side: p.clicked.at.side as FaceSide, a: c.a!, b: c.b!, whole: p.reach === 'line' };
    this.ed.select(this.ed.selectionFrom({ src: p.clicked.at.target }));
  };

  /** Paint with this from now on; what was used before is the second colour. */
  private settled = '#c8d6e5';
  private arm(m: string, done: boolean): void {
    this.material = m;
    if (!done || m === this.settled) return;                    // the colour well is still being dragged
    this.second = this.settled;
    this.settled = m;
  }

  /** The two colours change places (X), and so does the colour of what was just painted, in the same undo step. */
  swap(): void {
    [this.material, this.second] = [this.second, this.material];
    this.settled = this.material;
    this.onPick?.(this.material);
    void brush().then((m) => {
      const last = this.last;
      if (last && !this.ed.alternative && m.isLast(this.ed, last)) { const p = m.paintIt(this.ed, last.clicked, this.material, last.reach, this.painted, last); if (p) this.painted(p); }
      else this.ed.toast(t('Paint with {label}', { label: this.material ? materialName(this.ed.raw, this.material) : t('Original|colour') }));
    }, () => this.ed.toast(t('This part could not be loaded. Reload the page.')));
  }

  /** The room a wall face looks into, just off the clicked place. */
  private roomAt(h: FaceHit): FloorRooms | null {
    const b = this.built(h.wall.src), house = this.ed.house;
    if (!b || !house || b.index < 0) return null;
    const s = b.g.segments[b.index]!, N = sideNormal(s.dir, h.side), off = s.thickness / 2 + 0.06;
    const p: [number, number] = [s.a[0] + s.dir[0] * h.t + N[0] * off, s.a[1] + s.dir[1] * h.t + N[1] * off];
    return roomsOf(house, house.floors.indexOf(b.floor)).find((r) => r.contains(p)) ?? null;
  }

  sampleAt(ev: PointerEvent): void {
    this.click(new PointerEvent('pointerdown', { clientX: ev.clientX, clientY: ev.clientY, shiftKey: true }));
  }

  click(ev: PointerEvent): void {
    if (!this.ed.ready) return;
    const h = this.faceAt(ev);
    if (h) return this.paintFace(h, ev);
    const doc = this.ed.doc!;
    const over = this.vp.drafting ? null : this.pick(ev);
    const sel = over ? this.ed.selectionFrom(over.extras, over.point) : this.vp.drafting ? this.ed.pickSelection(ev) : null;
    if (!sel) return;
    const hit: Hit = over ? this.hitOf(over, sel) : {};
    const sample = this.sampling || ev.shiftKey, reach = this.reachOf(ev);
    if (sel.kind === 'room' && sel.src) {
      const room = doc.get(sel.path) as any;
      const ceiling = this.ceilings || over?.extras.role === 'ceiling';
      if (sample) return this.take(String(ceiling ? room?.ceiling ?? 'ceiling' : room?.floor ?? 'wood_floor'));
      const target = room?.key ? `${(doc.get(sel.path.slice(0, 2)) as any).id}/${room.key}` : sel.src;
      return this.paint({ at: { target, part: ceiling ? 'ceiling' : 'floor' }, noRoom: true, done: ceiling ? ceilingWords : floorWords }, reach);
    }
    // a door is in two rooms: the one it is seen from
    const p = over?.point ?? (this.vp.drafting ? this.ed.planPick(ev)?.p : undefined), w = p && sel.kind === 'opening' ? this.walls.find((x) => x.src === sel.wall) : undefined;
    const from = w && this.roomAt({ wall: w, side: faceSide([p![0], p![1]], w), t: project([p![0], p![1]], w).t })?.key;
    const was = doc.toString();
    const go = (to: PaintTarget | NotPainted | WholeHouse) => {
      if (this.ed.doc?.toString() !== was) return;
      if ('why' in to) return this.ed.toast(to.why);
      if ('house' in to) return sample ? this.take(to.house) : this.wholeHouse(to);
      if (sample) this.take(to.now ?? '');
      else if (to.at) this.paint({ at: { ...to.at, ...(from ? { room: from } : {}) }, noRoom: sel.path[0] === 'site' || sel.kind === 'roof', done: to.done }, reach);
    };
    void targets().then((m) => m.paintTarget(this.ed, sel, hit)).then(go, () => this.ed.toast(t('This part could not be loaded. Reload the page.')));
  }

  /** Paint is the tool in use. */
  private on = false;
  private heard = false;
  activate(): void {
    super.activate();
    this.on = true;
    void Promise.all([targets(), brush(), teller()]).then(([, , m]) => { if (this.on) this.tell ??= new m.PaintHover(this.ed, () => this.parts); }, () => { /* a click says so */ });
    if (this.heard) return;
    this.heard = true;
    // after a click the thing under the pointer has another colour
    this.ed.on?.((what) => { if (what === 'model' && this.on && this.at) this.hover(this.at); });
    // while the button is down the view may move: nothing is told; the place is kept for after the click
    this.vp.el.addEventListener('pointerdown', () => { if (this.on) { this.over = null; this.face(null); this.tell?.clear(); } }, true);
    this.vp.el.addEventListener('pointerup', (ev) => { if (this.at) this.at = ev; }, true);
  }

  deactivate(): void {
    this.setSampling(false);
    this.opened++;
    this.onPick = this.last = this.parts = null;
    this.on = false;
    this.pointerLeft();
    this.tell?.close();
    this.tell = null;
    this.graph = null;
    super.deactivate();
  }

  private rememberColour(material: string): void {
    if (!material) return;
    const hex = swatchColor(this.ed, material).toLowerCase();
    if (!HEX.test(hex) || hex === this.recentColours[0]) return;
    this.recentColours = [hex, ...this.recentColours.filter(value => value !== hex)].slice(0, RECENT_LIMIT);
    try { localStorage.setItem(RECENT_COLOURS, JSON.stringify(this.recentColours)); } catch { /* storage unavailable */ }
    this.onPick?.(this.material);
  }

  /** Paint with this from now on. Picked up from a thing it has no `label`: '' is then a thing without a material. */
  private take(m: string, label = m && materialName(this.ed.raw, m)): void {
    if (!label) {
      this.ed.toast(t('This object has no explicit material to sample.'));
      return;
    }
    if (this.sampling) this.setSampling(false);
    this.arm(m, true);
    this.rememberColour(m);
    this.onPick?.(m);
    this.ed.toast(t('Paint with {label}', { label }));
    globalThis.document?.dispatchEvent(new Event('studio:picked'));      // the phone's sheet drops (#577)
  }
}
