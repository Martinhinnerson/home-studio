// The room tool (R04, R05, #413): drag a rectangle for a room with its walls (room-by-size.ts: walls already there
// are shared), click inside walls for a room from their enclosure (room.add from_click, previewed with its
// outline and area, or the gaps where the walls leak), or click corners (Backspace removes the last, Enter or a double click finishes). A selected room shows
// handles: drag a corner or an edge, Alt-drag an edge to insert a corner, Delete removes the corner
// under the pointer. An edge (and a corner of a one-rect room) takes its walls and the rooms on them
// along (room.move-side); the rest reshape only this room (room.reshape). The change is previewed from a
// dry run of the command that commits.
import { displayUnits, pairText, showArea, showLength } from '../core/display-units.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import type { Floor } from '../core/spec.ts';
import { materialField } from './materials-library.ts';
import type { Editor } from './editor.ts';
import type { EditCommand } from './commands.ts';
import { floorWalls } from './edits.ts';
import { optionBar } from './option-bar.ts';
import { addRoomBySize, planRect, type Rect } from './room-by-size.ts';
import { openRoomDialog } from './room-dialog.ts';
import { aiReady } from './ai-task.ts';
import { openSketchAI } from './ai-sketch.ts';
import { roomOutline } from '../geom/room-geometry.ts';
import { findEnclosure, type Enclosure } from '../geom/enclosure.ts';
import { blockWalls, inBlock } from '../geom/block.ts';
import { ACCENT, DRAW, marker, polyline, prismEdges, wallPoly } from './overlay.ts';
import { guidesOf } from './guides.ts';
import { wallShape, dist, project, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { dryRun } from './tool-dry.ts';
import {
  dragHandle, floorArea, insideShape, pickHandle, polygonArea, removeVertex, roomChanges, roomDragCommand, roomShape, shapeArea, shapeCommand, shapeHandles, shapeRings,
  type Handle, type RoomShape,
} from './tool-logic.ts';
import { ERROR, OK } from './tool-overlay.ts';
import * as THREE from 'three';
import { t } from './i18n.ts';

interface RoomRef { key: string; ri: number; shape: RoomShape }
/** The handle under p: a corner, else an edge; with Alt an edge gives a new corner there instead. */
function handleAt(shape: RoomShape, p: P, tol: number, alt: boolean): Handle | null {
  const h = pickHandle(shapeHandles(shape).filter((x) => x.kind !== 'mid'), p, tol);
  if (h?.kind === 'edge' && alt && shapeRings(shape).length === 1) return { kind: 'mid', i: h.i, at: p };
  return h;
}

interface HandleDrag { room: RoomRef; h: Handle; from: P; cmd: EditCommand | null }

const m2 = (a: number) => showArea(a);

export class RoomTool extends Tool {
  get guidance() {
    const n = this.pts.length;
    return { step: this.mode === 'detect' ? (floorWalls(this.ed.raw, this.vp.floor).length ? t('Drag out a room, or click inside walls.') : t('Drag out a room.')) :
      n < 3 ? t('Pick corner {n} of 3 or more.', { n: n + 1 }) : t('{n} corners · Add another or finish.', { n }),
      finish: n >= 3, cancel: n > 0 };
  }
  readonly name = 'rooms';
  readonly hint = t('Drag out a room with its walls, or click inside walls to add a room there. Points: click corners, Backspace removes the last, Enter or double-click finishes. A selected room has handles: drag corners and edges (an edge takes its walls along), Alt-drag an edge to add a corner, Delete removes the corner under the pointer.');
  private mode: 'detect' | 'outline' = 'detect';
  private withWalls = true;
  /** The room just dragged out: selected, but its handles wait for a click, so the next room can start at its corner. */
  private fresh: string | null = null;
  private material = 'wood_floor';
  private start: P | null = null;
  private end: P | null = null;
  private pts: P[] = [];
  private hd: HandleDrag | null = null;
  private hoverHandle: Handle | null = null;
  private active = false;
  private lastEnc: Enclosure | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(ed: Editor) {
    super(ed);
    ed.on((what) => { if (this.active && (what === 'selection' || what === 'doc')) this.drawHandles(); });
  }

  options(el: HTMLElement): void {
    const bar = optionBar(el);
    bar.chips({ id: 'room-modes', label: t('Room tool'), value: this.mode, native: { id: 'room-mode', label: 'mode' },
      options: [{ value: 'detect', label: t('Room'), title: t('Drag out a room, or click inside walls.') },
        { value: 'outline', label: t('Points'), title: t('Click corners; Enter or double-click finishes') }],
      onPick: (v) => { this.mode = v as RoomTool['mode']; this.reset(); } });
    bar.button({ id: 'room-by-size', label: t('By size…'), title: t('Add room by dimensions: name, width and depth'), onClick: () => openRoomDialog(this.ed) });
    if (aiReady()) bar.button({ id: 'room-sketch', label: t('From a sketch…'), title: t('Turn a picture of a drawn plan into rooms with AI'), onClick: () => void openSketchAI(this.ed) });
    bar.toggle({ id: 'room-walls', label: t('Walls'), checked: this.withWalls, onChange: (on) => { this.withWalls = on; } });
    const f = el.appendChild(Object.assign(document.createElement('label'), { id: 'room-floor-l', textContent: `${t('floor')} ` }));
    const field = materialField(this.ed, { id: 'room-floor', label: t('Floor material'), value: this.material, size: 11,
      commit: (v) => { this.material = v || 'wood_floor'; if (!v) field.set(this.material); } });
    field.input.style.maxWidth = '8em';
    f.append(...field.nodes);
  }

  activate(): void { super.activate(); this.active = true; this.drawHandles(); }
  deactivate(): void { this.active = false; this.fresh = null; this.reset(); this.hd = null; super.deactivate(); }

  cancel(): void {
    if (this.hd) { this.hd = null; clearTimeout(this.timer); this.ov.clear('room-drag'); this.ov.note(null); this.drawHandles(); }
    if (this.start) this.reset();
  }

  private reset(): void {
    this.start = this.end = null;
    this.pts = [];
    clearTimeout(this.timer);
    this.ov.clear('room-draft');
    this.ov.clear('room-find');
    this.ed.overlay.set('tool-room', null);
    this.ed.overlay.label('tool-dim', null);
  }

  // ---- rooms of the viewed floor ----------------------------------------------------------------

  private rooms(): RoomRef[] {
    const list: any[] = this.ed.raw?.floors?.[this.vp.floor]?.rooms ?? [];
    return list.flatMap((r, ri) => { const shape = roomShape(r); return shape ? [{ key: String(r.key), ri, shape }] : []; });
  }

  private selectedRoom(): RoomRef | null {
    const s = this.ed.selection;
    if (s?.kind !== 'room' || s.path[0] !== 'floors' || s.path[1] !== this.vp.floor) return null;
    const room = this.rooms().find((r) => r.ri === s.path[3]) ?? null;
    return room && room.key === this.fresh ? null : room;
  }

  private selectRoom(key: string): void {
    const ri = (this.ed.raw?.floors?.[this.vp.floor]?.rooms ?? []).findIndex((r: any) => String(r?.key) === key);
    if (ri < 0) return;
    const sel = this.ed.selectionFrom({ src: `${this.floorId}.rooms[${ri}]` });
    if (sel) this.ed.select(sel);
  }

  private ring(pts: P[], color: string, dz = 0.03): THREE.Line {
    return polyline(pts.map((p) => this.at3(p, dz)), color, true);
  }

  /** The selected room's outline and handles (corners, mid points). */
  private drawHandles(): void {
    const r = this.hd ? null : this.selectedRoom();
    if (!r) { this.ov.clear('room-handles'); return; }
    const g = new THREE.Group();
    const size = Math.max(0.03, this.tol(4));
    for (const ring of shapeRings(r.shape)) g.add(this.ring(ring, ACCENT));
    for (const h of shapeHandles(r.shape)) {
      if (h.kind !== 'vertex') continue;
      const hot = this.hoverHandle && this.hoverHandle.kind === h.kind && this.hoverHandle.i === h.i && (this.hoverHandle as any).rect === h.rect;
      g.add(marker(this.at3(h.at, 0.04), h.kind === 'vertex' ? (hot ? ERROR : ACCENT) : (hot ? ERROR : DRAW), h.kind === 'vertex' ? size * 1.4 : size));
    }
    this.ov.set('room-handles', g);
  }

  // ---- pointer ----------------------------------------------------------------------------------

  hover(ev: PointerEvent): void {
    this.ov.track(ev);
    const s = this.lock(this.snap(ev), ev, this.pts.at(-1), this.pts.at(-2));
    this.showSnap(s);
    const raw = this.vp.floorPoint(ev);
    const sel = this.selectedRoom();
    const h = sel && raw ? handleAt(sel.shape, raw, this.tol(8), ev.altKey) : null;
    if (h?.kind !== this.hoverHandle?.kind || h?.i !== this.hoverHandle?.i) { this.hoverHandle = h; this.drawHandles(); }
    this.ov.tag('room-handle-tag', h ? (h.kind === 'vertex' ? t('drag the corner · Delete removes it') : h.kind === 'mid' ? t('drag to add a corner here') : 'rects' in sel!.shape && sel!.shape.rects.length > 1 ? t('drag the edge · this room only') : t('drag the edge · its walls come along · Alt-drag adds a corner')) : null, raw ? this.at3(raw, 0.1) : undefined, 'plain');
    if (h) { this.ov.clear('room-find'); return; }
    if (this.mode === 'outline') {
      if (s && this.pts.length) this.showOutline([...this.pts, s.p]);
      return;
    }
    if (raw && !this.start && this.mode === 'detect') this.findPreview(raw);
  }

  private showOutline(pts: P[]): void {
    let color = DRAW, text: string | null = null;
    if (pts.length >= 3) {
      try { const drawn = roomOutline(pts).area, floor = this.ed.stateHouse?.floors[this.vp.floor]; text = m2((floor && insideOrNull(floor, { points: pts })?.area) || drawn); } catch (e) { color = ERROR; text = (e as Error).message; }
    }
    this.ov.set('room-draft', polyline(pts.map((p) => this.at3(p)), color, pts.length >= 3));
    this.ov.tag('room-draft-area', text, this.at3(pts[pts.length - 1], 0.1), color === ERROR ? 'error' : 'plain');
  }

  /** Detect mode: the room a click here would make (outline and area), or the gaps in its walls. */
  private findPreview(p: P): void {
    const inRoom = this.rooms().find((r) => insideShape(r.shape, p));
    if (inRoom) {
      const g = new THREE.Group();
      for (const ring of shapeRings(inRoom.shape)) g.add(this.ring(ring, DRAW));
      this.ov.set('room-find', g);
      this.ov.tag('room-find-tag', t('{key} · click to select', { key: inRoom.key }), this.at3(p, 0.1), 'plain');
      this.ov.clear('room-find-gap');
      return;
    }
    const last = this.lastEnc;
    if (last?.status === 'enclosed' && last.polygon && insideShape({ points: last.polygon }, p)) {
      this.ov.tag('room-find-tag', this.ov.tagText('room-find-tag'), this.at3(p, 0.1), 'ok');
      return;
    }
    const fl = this.ed.stateHouse?.floors[this.vp.floor];
    const walls = fl ? [...fl.walls, ...blockWalls(fl.blocks, fl.walls)] : [];   // blocks bound rooms (#87)
    const e: Enclosure = inBlock(fl?.blocks, p) ? { status: 'on-wall', point: p, issues: [], onWall: [] } : findEnclosure(walls, p);
    this.lastEnc = e;
    this.ov.clear('room-find');
    if (e.status === 'enclosed' && e.boundary) {
      const pts = centreOutline(e);
      this.ov.set('room-find', this.ring(pts, OK));
      this.ov.tag('room-find-tag', t('{n} · click to add', { n: m2(e.area ?? polygonArea(pts)) }), this.at3(p, 0.1), 'ok');
      this.ov.note(null);
    } else if (e.status === 'leak') {
      const g = new THREE.Group();
      for (const l of e.leaks ?? []) {
        g.add(polyline([this.at3(l.from, 0.05), this.at3(l.to, 0.05)], ERROR));
        g.add(marker(this.at3(l.at, 0.05), ERROR, Math.max(0.04, this.tol(5))));
      }
      this.ov.set('room-find-gap', g);
      (e.leaks ?? []).slice(0, 4).forEach((l, k) => this.ov.tag('room-find-gap-' + k, t('gap {length}', { length: showLength(l.width) }), this.at3(l.at, 0.1), 'error'));
      this.ov.tag('room-find-tag', t('the walls round here leak'), this.at3(p, 0.1), 'error');
    } else {
      this.ov.tag('room-find-tag', null);
    }
  }

  down(ev: PointerEvent): boolean {
    this.ov.clearNote();
    this.pressAlt = false;
    const p = this.vp.floorPoint(ev);
    const sel = this.selectedRoom();
    const h = sel && p ? handleAt(sel.shape, p, this.tol(8), ev.altKey) : null;
    if (sel && h && p) {
      this.pressAlt = ev.altKey;       // Alt at the press adds a corner; Alt pressed later turns snapping off
      const s = this.snap(ev, undefined, undefined, false);
      this.hd = { room: sel, h, from: h.kind === 'vertex' ? h.at : (s?.p ?? p), cmd: null };
      this.ov.clear('room-handle');      // the outline's handles and the hint beside them
      this.ov.clear('room-find');
      return true;
    }
    if (this.mode !== 'detect' || this.pts.length) return false;
    const s = this.snap(ev);
    if (!s) return false;
    this.start = s.p;
    this.end = null;
    this.ov.clear('room-find');
    return true;
  }

  drag(ev: PointerEvent): void {
    this.ov.track(ev);
    const s = this.hd ? this.level(this.snap(ev, shapeRings(this.hd.room.shape).map((_, k) => `${this.hd!.room.key}#${k}`)), ev, this.hd.h.kind === 'edge' ? undefined : this.hd.from) : this.snap(ev);
    if (!s) return;
    this.showSnap(s);
    if (this.hd) {
      const d = this.hd;
      // onto a guide the edge itself lands on it, wherever along its wall it was grabbed (#211)
      const from = d.h.kind === 'edge' && guidesOf(s.cand).length ? project(d.from, { from: d.h.a, to: d.h.b }).foot : d.from;
      this.previewDrag(d, from, s.p);
      return;
    }
    if (!this.start) return;
    this.end = s.p;
    const drawn = box(this.start, s.p), plan = this.withWalls ? planRect(this.ed.raw, this.vp.floor, drawn) : null;
    const [x0, y0, x1, y1] = plan?.ok ? plan.plan.rect : drawn, mid = this.at3([(x0 + x1) / 2, (y0 + y1) / 2]);
    this.ov.set('room-draft', this.ring([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], plan && !plan.ok ? ERROR : DRAW));
    const g = new THREE.Group();
    for (const w of plan?.ok ? plan.plan.segments : []) g.add(prismEdges(wallPoly(w.from, w.to, w.thickness), this.fz, this.fz + 0.06, OK));
    this.ov.set('room-draft-walls', g.children.length ? g : null);
    // too small may still grow: only what is in the way is said while dragging
    const small = x1 - x0 < 0.8 || y1 - y0 < 0.8;
    this.ov.note(plan && !plan.ok && !small ? plan.message : null, 'error');
    // the sides as drawn, the area as the room will read: inside the walls it gets (#712)
    const floor = this.ed.stateHouse?.floors[this.vp.floor], added = (plan?.ok ? plan.plan.segments : []).map((w) => ({
      rect: [Math.min(w.from[0], w.to[0]) - w.thickness / 2, Math.min(w.from[1], w.to[1]) - w.thickness / 2, Math.max(w.from[0], w.to[0]) + w.thickness / 2, Math.max(w.from[1], w.to[1]) + w.thickness / 2],
    }) as Floor['walls'][number]);
    const inside = floor && insideOrNull({ ...floor, walls: [...floor.walls, ...added] }, { rects: [[x0, y0, x1, y1]] })?.area;
    this.ov.tag('room-draft-area', `${pairText(x1 - x0, y1 - y0)} · ${m2(inside || (x1 - x0) * (y1 - y0))}`, mid, 'dim');
  }

  /** The dragged outline at once; then what the command would really do (a dry run): this room, the
   *  other rooms and the walls that move with it, or why it is refused. */
  private previewDrag(d: HandleDrag, from: P, to: P): void {
    const cmd = roomDragCommand(d.room.shape, d.h, from, to);
    d.cmd = cmd && ({ ...cmd, room: d.room.key, floor: this.floorId } as EditCommand);
    this.drawDragged(d, dragHandle(d.room.shape, d.h, from, to), to);
    this.ed.live(d.cmd ? [d.cmd] : []);
    clearTimeout(this.timer);
    if (!d.cmd) {
      this.ov.clear('room-drag-room');
      this.ov.clear('room-drag-walls');
      this.ov.note(null);
      return;
    }
    const sent = d.cmd;
    this.timer = setTimeout(() => {
      if (this.hd !== d || d.cmd !== sent) return;
      const r = dryRun(this.ed.doc!, [sent]);
      this.ov.clear('room-drag-room');
      this.ov.clear('room-drag-walls');
      this.ov.note(r.ok ? null : r.message, 'error');
      if (!r.ok) { this.ov.tag('room-drag-area', this.ov.tagText('room-drag-area'), this.at3(to, 0.1), 'error'); return; }
      const fi = this.vp.floor, before = this.ed.raw.floors[fi].rooms ?? [], raw = r.doc.raw() as any;
      const after = raw.floors[fi].rooms ?? [];
      const built = this.ed.states.state(r.doc.house()).floors[fi];
      const own = roomShape(after.find((x: any) => String(x?.key) === d.room.key));
      if (own) this.drawDragged(d, own, to, built);
      const others = roomChanges(before, after, (r.changes[0].rooms ?? []).filter((k: string) => k !== d.room.key));
      const rooms = new THREE.Group(), walls = new THREE.Group();
      for (const o of others) {
        for (const ring of o.rings) rooms.add(this.ring(ring, OK));
        const [from, to2] = [floorArea(this.ed.stateHouse?.floors[fi], before, o.key) ?? o.from, floorArea(built, after, o.key) ?? o.to];
        this.ov.tag(`room-drag-room-${o.key}`, `${m2(from)} → ${m2(to2)}`, this.at3(o.at, 0.1), 'plain');
      }
      const moving: string[] = r.changes[0].walls ?? [];
      for (const w of floorWalls(raw, fi)) if (moving.includes(w.src)) walls.add(prismEdges(wallShape(w, w.thickness + 0.02), this.fz, this.fz + 0.06, OK));
      this.ov.set('room-drag-rooms', others.length ? rooms : null);
      this.ov.set('room-drag-walls', walls.children.length ? walls : null);
    }, 30);
  }

  /** The selected room's outline as it was and as dragged, with its area. */
  private drawDragged(d: HandleDrag, shape: RoomShape, at: P, after?: Floor): void {
    // inside the walls (#712); until the change has been tried, against the walls as they are
    const floor = this.ed.stateHouse?.floors[this.vp.floor], area = (f: Floor | undefined, s: RoomShape) => (f && insideOrNull(f, s)?.area) ?? shapeArea(s);
    const a0 = area(floor, d.room.shape), a1 = area(after ?? floor, shape), delta = a1 - a0;
    const g = new THREE.Group();
    for (const ring of shapeRings(d.room.shape)) g.add(this.ring(ring, '#9aa5ad', 0.02));
    for (const ring of shapeRings(shape)) g.add(this.ring(ring, ACCENT, 0.05));      // above the neighbours' shared edges
    this.ov.set('room-drag', g);
    this.ov.tag('room-drag-area', `${m2(a0)} → ${m2(a1)} (${delta >= 0 ? '+' : '−'}${displayUnits() === 'm' ? Math.abs(delta).toFixed(2) : m2(Math.abs(delta))})`, this.at3(at, 0.1), 'plain');
  }

  up(ev: PointerEvent, moved: boolean): void {
    clearTimeout(this.timer);
    if (this.hd) {
      const d = this.hd;
      this.hd = null;
      this.ov.clear('room-drag');
      if (!moved) { this.drawHandles(); return this.click(ev); }
      if (d.cmd && this.commit([d.cmd])) this.selectRoom(d.room.key);
      this.drawHandles();
      return;
    }
    const a = this.start, b = this.end;
    this.reset();
    if (!moved) return this.click(ev);
    if (!a || !b) return;
    if (this.withWalls) return this.addWithWalls(box(a, b));
    const changes = this.commit([{ op: 'room.add', floor: this.floorId, rect: [a[0], a[1], b[0], b[1]], material: this.material }]);
    if (changes) this.selectRoom(changes[0].id);
  }

  /** The room and the walls it still needs, as one edit. */
  private addWithWalls(rect: Rect): void {
    const fi = this.vp.floor, planned = planRect(this.ed.raw, fi, rect);
    if (!planned.ok) { this.refused(planned.message); return; }
    let key = '';
    const done = this.ed.edit((doc) => {
      key = addRoomBySize(doc, { floor: fi, name: t('Room {n}', { n: this.rooms().length + 1 }), walls: true, material: this.material }, planned.plan);
    });
    if (done) { this.fresh = key; this.selectRoom(key); }
  }

  click(ev: PointerEvent): void {
    const s = this.lock(this.snap(ev), ev, this.mode === 'outline' ? this.pts.at(-1) : undefined, this.pts.at(-2));
    if (!s) return;
    if (this.mode === 'outline') {
      if (this.pts.length >= 3 && dist(this.pts[0], s.p) < this.tol()) return this.close();
      if (this.pts.length && dist(this.pts.at(-1)!, s.p) < 0.001) return;
      this.pts.push(s.p);
      this.showOutline(this.pts);
      return;
    }
    const p = this.vp.floorPoint(ev);
    if (!p) return;
    const inRoom = this.rooms().find((r) => insideShape(r.shape, p));
    this.fresh = null;
    if (inRoom) { this.selectRoom(inRoom.key); this.drawHandles(); return; }
    this.lastEnc = null;
    this.ov.clear('room-find');
    const changes = this.commit([{ op: 'room.add', floor: this.floorId, from_click: [+p[0].toFixed(3), +p[1].toFixed(3)], material: this.material }]);
    if (changes) this.selectRoom(changes[0].id);
  }

  private close(): void {
    const pts = this.pts;
    if (pts.length < 3) { this.ov.note(t('Choose at least three corners.'), 'error', 4000); return; }
    const changes = this.commit([{ op: 'room.add', floor: this.floorId, points: pts, material: this.material }]);
    if (!changes) return;
    this.reset();
    this.selectRoom(changes[0].id);
  }

  dblclick(): void { if (this.mode === 'outline' && this.pts.length) this.close(); }

  key(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Backspace' && this.pts.length) {
      this.pts.pop();
      if (this.pts.length) this.showOutline(this.pts); else this.ov.clear('room-draft');
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.hoverHandle?.kind === 'vertex') {
      const r = this.selectedRoom();
      if (!r) return false;
      const next = removeVertex(r.shape, this.hoverHandle.i);
      if (typeof next === 'string') { this.ov.note(next, 'error', 4000); return true; }
      if (this.commit([{ op: 'room.reshape', room: r.key, floor: this.floorId, ...shapeCommand(next) } as EditCommand])) this.selectRoom(r.key);
      this.hoverHandle = null;
      this.drawHandles();
      return true;
    }
    if (e.key === 'Enter' && this.pts.length) { this.close(); return true; }
    if (e.key === 'Escape' && (this.pts.length || this.start)) { this.reset(); return true; }
    return false;
  }
}

/** Two opposite corners as [x0, y0, x1, y1]. */
const box = (a: P, b: P): Rect => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];

/** The centre-line outline of an enclosure, as room.add from_click stores it. */
function centreOutline(e: Enclosure): P[] {
  const pts: P[] = [];
  for (const b of e.boundary ?? []) {
    const p: P = [Math.round(b.centreFrom[0] * 1000) / 1000, Math.round(b.centreFrom[1] * 1000) / 1000];
    if (!pts.length || dist(pts[pts.length - 1], p) > 0.001) pts.push(p);
  }
  if (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 0.001) pts.pop();
  return pts;
}
