// The editor's tools. Each reacts to the pointer over the viewport: a tap (click), a drag it takes
// (down returns true: the camera stays put), hovering, and keys. They change the house only through
// editor.edit() and the edits in edits.ts.

import { CATALOGUE } from './catalogue.ts';
import { roomOutline } from '../geom/room-geometry.ts';
import { applyCommands } from './commands.ts';
import { swatchColor } from './panel.ts';
import * as THREE from 'three';
import type { Editor } from './editor.ts';
import {
  addOpening, addRoom, addWall, floorSetting, floorWalls, itemPlace, itemSize, moveOpening, moveWall, moveWallEnd,
  openingAt, setFinish, setItemMaterial, setRoomFloor,
} from './edits.ts';
import { ACCENT, DRAW, marker, polyline, prismEdges, wallPoly } from './overlay.ts';
import { dist, faceSide, project, r3, snapAxis, snapGrid, snapPoint, snapToWalls, wallAt, type P, type Snapped, type WallLine } from './snap.ts';

export abstract class Tool {
  abstract readonly name: string;
  abstract readonly hint: string;
  constructor(protected ed: Editor) {}
  /** Take the drag that starts here? */
  down(_ev: PointerEvent): boolean { return false; }
  drag(_ev: PointerEvent): void {}
  up(_ev: PointerEvent, _moved: boolean): void {}
  /** Abandon the drag this tool took (Escape, blur, lost pointer, out-and-back): put any preview
   *  back, change nothing, and keep drafts that are not part of the drag (a wall chain, an outline). */
  cancel(): void {}
  click(_ev: PointerEvent): void {}
  dblclick(_ev: MouseEvent): void {}
  hover(_ev: PointerEvent): void {}
  key(_e: KeyboardEvent): boolean { return false; }
  activate(): void {}
  deactivate(): void { this.ed.overlay.clearTool(); }
  options(_el: HTMLElement): void {}

  protected get vp() { return this.ed.vp; }
  protected get walls(): WallLine[] { return floorWalls(this.ed.raw, this.vp.floor); }
  protected get fz(): number { return this.vp.floorZ(); }
  protected tol(px = 12): number { return Math.max(0.05, px * this.vp.metresPerPixel()); }

  /** The pointer on the floor, snapped to wall ends, faces and the grid (Shift: no snapping). */
  protected snap(ev: PointerEvent | MouseEvent, exclude?: string): Snapped | null {
    const p = this.vp.floorPoint(ev);
    if (!p) return null;
    if (ev.shiftKey) return { p: [r3(p[0]), r3(p[1])], kind: 'none' };
    return snapPoint(p, this.walls, { grid: this.ed.gridStep, tol: this.tol(), exclude });
  }

  protected showSnap(s: Snapped | null): void {
    const color = s?.kind === 'end' ? ACCENT : s?.kind === 'face' || s?.kind === 'line' ? '#0b9b6a' : DRAW;
    this.ed.overlay.set('tool-snap', s ? marker([s.p[0], s.p[1], this.fz + 0.02], color, Math.max(0.04, this.tol(5))) : null);
  }

  protected at3(p: P, dz = 0.02): [number, number, number] {
    return [p[0], p[1], this.fz + dz];
  }
}

// --- Select ----------------------------------------------------------------------------------

export class SelectTool extends Tool {
  readonly name = 'select';
  readonly hint = 'Click a wall, an opening, a room or an item to select it. Drag to orbit, wheel to zoom, right-drag to pan.';
  click(ev: PointerEvent): void {
    this.ed.select(this.ed.pickSelection(ev));
  }
}

// --- Move and turn items ---------------------------------------------------------------------

export class MoveTool extends Tool {
  readonly name = 'move';
  readonly hint = 'Drag an item to move it (snaps to the grid and against walls; Shift: free, Alt: not to walls). R turns it 90°.';
  private drag0: { uid: string; at: P; rot: number; size: [number, number]; grab: P; z: number; objs: { o: THREE.Object3D; x: number; y: number; z: number }[]; to: P } | null = null;

  down(ev: PointerEvent): boolean {
    const sel = this.ed.pickSelection(ev);
    if (!sel || sel.kind !== 'item' || !sel.uid) return false;
    this.ed.select(sel);
    const hit = this.ed.doc!.findItem(sel.uid)!;
    const place = itemPlace(hit.item);
    if (!place) return false;
    const outdoor = hit.path[0] === 'site';
    const z = outdoor ? (this.ed.house?.site.grade ?? 0) : this.fz;
    const p = this.vp.floorPoint(ev, z);
    if (!p) return false;
    const own = new Set(this.vp.objectsWhere((x) => x.uid === sel.uid || String(x.uid ?? '').startsWith(sel.uid + '/')));
    // Move only the outermost of the item's objects: a part inside another moves with it.
    const outer = [...own].filter(o => { for (let p = o.parent; p; p = p.parent) if (own.has(p)) return false; return true; });
    const objs = outer.map((o) => ({ o, x: o.position.x, y: o.position.y, z: o.position.z }));
    const nominal = CATALOGUE.find(item => item.type === hit.item.type)?.size;
    const size: P = nominal && !hit.item.rect && !hit.item.size && hit.item.r === undefined
      ? [nominal[0], nominal[1]] : itemSize(hit.item);
    this.drag0 = { uid: sel.uid, at: place.at, rot: place.rot, size, grab: [place.at[0] - p[0], place.at[1] - p[1]], z, objs, to: place.at };
    return true;
  }

  drag(ev: PointerEvent): void {
    const d = this.drag0;
    if (!d) return;
    const p = this.vp.floorPoint(ev, d.z);
    if (!p) return;
    let at: P = [p[0] + d.grab[0], p[1] + d.grab[1]];
    if (!ev.shiftKey) {
      at = snapGrid(at, this.ed.gridStep);
      if (!ev.altKey) at = snapToWalls(at, d.size, d.rot, this.walls, this.tol(14));
    }
    d.to = at;
    this.vp.moveSymbol(d.uid, at[0] - d.at[0], at[1] - d.at[1]);
    for (const { o, x, y, z } of d.objs) o.position.set(x + at[0] - d.at[0], y + at[1] - d.at[1], z);
    this.ed.drawSelection();
    this.ed.overlay.label('tool-pos', `${at[0].toFixed(2)}, ${at[1].toFixed(2)}`, [at[0], at[1], d.z + 0.3]);
    this.vp.requestRender();
  }

  private restorePreview(): void {
    if (this.drag0) this.vp.moveSymbol(this.drag0.uid, 0, 0);
    for (const { o, x, y, z } of this.drag0?.objs ?? []) o.position.set(x, y, z);
    this.drag0 = null;
    this.ed.drawSelection();
    this.vp.requestRender();
  }

  cancel(): void {
    this.ed.overlay.label('tool-pos', null);
    if (this.drag0) this.restorePreview();
  }

  deactivate(): void {
    this.cancel();
    super.deactivate();
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const d = this.drag0;
    this.ed.overlay.label('tool-pos', null);
    if (!d) return;
    if (!moved || dist(d.to, d.at) < 1e-4 || !this.ed.edit(doc => applyCommands(doc, [{ op: 'move', id: d.uid, at: d.to }]))) {
      this.restorePreview();
    } else this.drag0 = null;
  }

  click(ev: PointerEvent): void {
    this.ed.select(this.ed.pickSelection(ev));
  }
}

// --- Walls -------------------------------------------------------------------------------------

export class WallTool extends Tool {
  readonly name = 'walls';
  readonly hint = 'Click points to draw walls (Enter, Esc or double-click ends). Drag a wall end or a wall to move it. Shift: no snapping.';
  private chain: P[] = [];
  private grab: { kind: 'end'; src: string; end: 'from' | 'to'; to: P } | { kind: 'wall'; src: string; start: P; d: P; w: WallLine } | null = null;
  private outer = false;
  private thickness = '';

  options(el: HTMLElement): void {
    el.innerHTML = `<label><input type="checkbox" id="wall-outer"> outer</label>
      <label>thickness <input type="number" id="wall-t" step="0.01" min="0.02" placeholder="default"></label>`;
    const o = el.querySelector<HTMLInputElement>('#wall-outer')!, t = el.querySelector<HTMLInputElement>('#wall-t')!;
    o.checked = this.outer;
    t.value = this.thickness;
    o.onchange = () => { this.outer = o.checked; };
    t.onchange = () => { this.thickness = t.value; };
  }

  deactivate(): void { this.grab = null; this.finish(); super.deactivate(); }

  cancel(): void {
    this.grab = null;
    for (const k of ['tool-line', 'tool-snap']) this.ed.overlay.set(k, null);
    this.ed.overlay.label('tool-len', null);
  }

  private finish(): void {
    this.chain = [];
    this.ed.overlay.set('tool-line', null);
    this.ed.overlay.label('tool-len', null);
  }

  private point(ev: PointerEvent | MouseEvent, exclude?: string): Snapped | null {
    const s = this.snap(ev, exclude);
    if (s && this.chain.length && !ev.shiftKey && s.kind !== 'end') {
      const a = this.chain[this.chain.length - 1];
      const q = snapAxis(a, s.p);
      if (q !== s.p) return { p: [r3(q[0]), r3(q[1])], kind: 'axis' };
    }
    return s;
  }

  hover(ev: PointerEvent): void {
    const s = this.point(ev);
    this.showSnap(s);
    if (!s || !this.chain.length) return;
    const a = this.chain[this.chain.length - 1];
    this.ed.overlay.set('tool-line', polyline([this.at3(a), this.at3(s.p)], DRAW));
    this.ed.overlay.label('tool-len', `${dist(a, s.p).toFixed(2)} m`, this.at3([(a[0] + s.p[0]) / 2, (a[1] + s.p[1]) / 2]));
  }

  down(ev: PointerEvent): boolean {
    if (this.chain.length || (this.vp.drafting && this.vp.hiddenLayers.has('walls'))) return false;
    const p = this.vp.floorPoint(ev);
    if (!p) return false;
    const tol = this.tol();
    for (const w of this.walls)
      for (const end of ['from', 'to'] as const)
        if (dist(p, w[end]) <= tol) {
          this.grab = { kind: 'end', src: w.src, end, to: w[end] };
          return true;
        }
    const hit = wallAt(p, this.walls, tol * 0.5);
    if (hit) {
      this.grab = { kind: 'wall', src: hit.wall.src, start: p, d: [0, 0], w: hit.wall };
      return true;
    }
    return false;
  }

  drag(ev: PointerEvent): void {
    const g = this.grab;
    if (!g) return;
    const w0 = this.walls.find((w) => w.src === g.src);
    if (!w0) return;
    if (g.kind === 'end') {
      const s = this.snap(ev, g.src);
      if (!s) return;
      const other = g.end === 'from' ? w0.to : w0.from;
      g.to = ev.shiftKey || s.kind === 'end' ? s.p : (snapAxis(other, s.p) as P);
      const [f, t] = g.end === 'from' ? [g.to, w0.to] : [w0.from, g.to];
      this.ed.overlay.set('tool-line', prismEdges(wallPoly(f, t, w0.thickness), this.fz, this.fz + 0.05, DRAW));
      this.showSnap(s);
      this.ed.overlay.label('tool-len', `${dist(f, t).toFixed(2)} m`, this.at3([(f[0] + t[0]) / 2, (f[1] + t[1]) / 2]));
    } else {
      const p = this.vp.floorPoint(ev);
      if (!p) return;
      let d: P = [p[0] - g.start[0], p[1] - g.start[1]];
      if (!ev.shiftKey) {
        // across the wall only, so the walls joined to it stay straight; in grid steps
        const L = dist(w0.from, w0.to) || 1;
        const nx = -(w0.to[1] - w0.from[1]) / L, ny = (w0.to[0] - w0.from[0]) / L;
        let k = d[0] * nx + d[1] * ny;
        if (this.ed.gridStep > 0) k = Math.round(k / this.ed.gridStep) * this.ed.gridStep;
        d = [r3(nx * k), r3(ny * k)];
      }
      g.d = d;
      const f: P = [w0.from[0] + d[0], w0.from[1] + d[1]], t: P = [w0.to[0] + d[0], w0.to[1] + d[1]];
      this.ed.overlay.set('tool-line', prismEdges(wallPoly(f, t, w0.thickness), this.fz, this.fz + 0.05, DRAW));
      this.ed.overlay.label('tool-len', `moved ${Math.hypot(d[0], d[1]).toFixed(2)} m`, this.at3([(f[0] + t[0]) / 2, (f[1] + t[1]) / 2]));
    }
  }

  up(ev: PointerEvent, moved: boolean): void {
    const g = this.grab;
    this.grab = null;
    this.ed.overlay.set('tool-line', null);
    this.ed.overlay.label('tool-len', null);
    if (!g) return;
    if (!moved) return this.click(ev);
    if (g.kind === 'end') this.ed.edit((doc) => moveWallEnd(doc, g.src, g.end, g.to));
    else if (g.d[0] || g.d[1]) this.ed.edit((doc) => moveWall(doc, g.src, g.d));
    const sel = this.ed.selectionFrom({ src: g.src });
    if (sel) this.ed.select(sel);
  }

  click(ev: PointerEvent): void {
    const s = this.point(ev);
    if (!s) return;
    if (!this.chain.length) {
      this.chain = [s.p];
      return;
    }
    const a = this.chain[this.chain.length - 1];
    if (dist(a, s.p) < 0.02) return this.finish();
    const t = parseFloat(this.thickness);
    let src = '';
    const ok = this.ed.edit((doc) => { src = addWall(doc, this.vp.floor, a, s.p, { outer: this.outer, thickness: t > 0 ? t : undefined }); });
    if (!ok) return;
    const sel = this.ed.selectionFrom({ src });
    if (sel) this.ed.select(sel);
    if (dist(this.chain[0], s.p) < 0.02) return this.finish();     // closed
    this.chain.push(s.p);
  }

  dblclick(): void { this.finish(); }

  key(e: KeyboardEvent): boolean {
    if ((e.key === 'Escape' || e.key === 'Enter') && this.chain.length) {
      this.finish();
      return true;
    }
    return false;
  }
}

// --- Openings ----------------------------------------------------------------------------------

/** The wall under the pointer and how far along it (t, metres from `from`). */
function wallHit(ed: Editor, ev: PointerEvent | MouseEvent, walls: WallLine[]): { wall: WallLine; t: number } | null {
  if (ed.vp.drafting) {
    // The plan's own geometry: an opening counts as its host wall; hidden walls can't be hit.
    if (ed.vp.hiddenLayers.has('walls')) return null;
    const h = ed.planPick(ev, { only: ['walls', 'openings'], active: null });
    const own = h && walls.find((x) => x.src === (h.wall ?? h.src));
    return own && h.t !== undefined ? { wall: own, t: h.t } : null;
  }
  // the walls' objects hold every wall of the floor: the wall is the one where the pointer hit them
  const hit = ed.ready && ed.vp.pick(ev, (x) => !!x.wallPart && x.role !== 'window');
  if (hit) {
    const w = ed.wallAtPoint(String(hit.extras.floor), hit.point);
    const own = w && walls.find((x) => x.src === w.wall.src);
    if (own) return { wall: own, t: project([hit.point[0], hit.point[1]], own).t };
  }
  const p = ed.vp.floorPoint(ev);
  if (!p) return null;
  const a = wallAt(p, walls, 0.1);
  return a ? { wall: a.wall, t: a.t } : null;
}

export class OpeningTool extends Tool {
  readonly name = 'openings';
  readonly hint = 'Click a wall to add a window, door or opening there. Drag one along its wall to move it.';
  private kind: 'window' | 'door' | 'open' = 'window';
  private width = '';
  private slide: { wall: WallLine; index: number; grab: number; t: number; width: number; offset: number } | null = null;

  options(el: HTMLElement): void {
    el.innerHTML = `<select id="op-kind"><option value="window">window</option><option value="door">door</option><option value="open">opening</option></select>
      <label>width <input type="number" id="op-w" step="0.05" min="0.2" placeholder="default"></label>`;
    const k = el.querySelector<HTMLSelectElement>('#op-kind')!, w = el.querySelector<HTMLInputElement>('#op-w')!;
    k.value = this.kind;
    w.value = this.width;
    k.onchange = () => { this.kind = k.value as any; };
    w.onchange = () => { this.width = w.value; };
  }

  deactivate(): void { this.slide = null; super.deactivate(); }

  cancel(): void {
    this.slide = null;
    this.ed.overlay.set('tool-ghost', null);
    this.ed.overlay.label('tool-off', null);
  }

  private widthFor(): number {
    const w = parseFloat(this.width);
    if (w > 0) return w;
    const raw = this.ed.raw, fi = this.vp.floor;
    return this.kind === 'door' ? floorSetting(raw, fi, 'door_width', 0.9) : this.kind === 'open' ? 1.0 : floorSetting(raw, fi, 'window_width', 1.2);
  }

  private ghost(w: WallLine, offset: number, width: number, color: string): void {
    const f = this.ed.house?.floors[this.vp.floor];
    const sill = this.kind === 'window' ? (f?.sill ?? 0.9) : 0;
    const head = f?.head ?? 2.1;
    this.ed.overlay.set('tool-ghost', prismEdges(wallPoly(w.from, w.to, w.thickness + 0.06, offset, offset + width), this.fz + sill, this.fz + head, color));
  }

  hover(ev: PointerEvent): void {
    const h = wallHit(this.ed, ev, this.walls);
    if (!h) return this.ed.overlay.set('tool-ghost', null);
    const raw = this.ed.doc!.get(this.ed.doc!.pathOf(h.wall.src));
    if (openingAt(raw, h.t) >= 0) return this.ed.overlay.set('tool-ghost', null);
    const L = dist(h.wall.from, h.wall.to), width = Math.min(this.widthFor(), L);
    let off = Math.max(0, Math.min(L - width, h.t - width / 2));
    if (this.ed.gridStep > 0 && !ev.shiftKey) off = Math.max(0, Math.min(L - width, Math.round(off / this.ed.gridStep) * this.ed.gridStep));
    this.ghost(h.wall, off, width, DRAW);
    this.ed.overlay.label('tool-off', `${off.toFixed(2)} m from the wall's start`, this.at3([h.wall.from[0], h.wall.from[1]], 2.3));
  }

  down(ev: PointerEvent): boolean {
    const h = wallHit(this.ed, ev, this.walls);
    if (!h) return false;
    const raw = this.ed.doc!.get(this.ed.doc!.pathOf(h.wall.src)) as any;
    const i = openingAt(raw, h.t);
    if (i < 0) return false;
    const op = raw.openings[i];
    const width = op.width ?? (op.type === 'door' ? 0.9 : 1.2);
    this.ed.select(this.ed.openingSel(h.wall.src, i));
    this.slide = { wall: h.wall, index: i, grab: h.t - ((op.offset ?? 0) + width / 2), t: (op.offset ?? 0) + width / 2, width, offset: op.offset ?? 0 };
    return true;
  }

  drag(ev: PointerEvent): void {
    const s = this.slide;
    if (!s) return;
    const p = this.vp.floorPoint(ev);
    if (!p) return;
    const L = dist(s.wall.from, s.wall.to);
    let off = project(p, s.wall).t - s.grab - s.width / 2;
    if (this.ed.gridStep > 0 && !ev.shiftKey) off = Math.round(off / this.ed.gridStep) * this.ed.gridStep;
    off = Math.max(0, Math.min(L - s.width, off));
    s.t = off + s.width / 2;
    this.ghost(s.wall, off, s.width, DRAW);
    this.ed.overlay.label('tool-off', `offset ${off.toFixed(2)} m`, this.at3([s.wall.from[0] + (s.wall.to[0] - s.wall.from[0]) * (s.t / L), s.wall.from[1] + (s.wall.to[1] - s.wall.from[1]) * (s.t / L)], 2.3));
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const s = this.slide;
    this.slide = null;
    this.ed.overlay.set('tool-ghost', null);
    this.ed.overlay.label('tool-off', null);
    if (!s || !moved) return;
    if (this.ed.edit((doc) => moveOpening(doc, s.wall.src, s.index, s.t))) this.ed.select(this.ed.openingSel(s.wall.src, s.index));
  }

  click(ev: PointerEvent): void {
    const h = wallHit(this.ed, ev, this.walls);
    if (!h) return this.ed.select(this.ed.pickSelection(ev));
    const L = dist(h.wall.from, h.wall.to), width = Math.min(this.widthFor(), L);
    let t = h.t;
    if (this.ed.gridStep > 0 && !ev.shiftKey) t = Math.round((t - width / 2) / this.ed.gridStep) * this.ed.gridStep + width / 2;
    let index = -1;
    if (this.ed.edit((doc) => { index = addOpening(doc, h.wall.src, t, this.kind, width); })) this.ed.select(this.ed.openingSel(h.wall.src, index));
    this.ed.overlay.set('tool-ghost', null);
  }
}

// --- Rooms -------------------------------------------------------------------------------------

export class RoomTool extends Tool {
  readonly name = 'rooms';
  readonly hint = 'Rectangle: drag a room. Outline: click corners, Backspace removes the last, Enter closes, Escape cancels.';
  private mode: 'rect' | 'outline' = 'rect';
  private material = 'wood_floor';
  private start: P | null = null;
  private end: P | null = null;
  private pts: P[] = [];

  options(el: HTMLElement): void {
    el.innerHTML = `<select id="room-mode"><option value="rect">rectangle</option><option value="outline">outline</option></select>
      <label>floor <input id="room-floor" list="material-list" size="12"></label>`;
    const m = el.querySelector<HTMLSelectElement>('#room-mode')!, f = el.querySelector<HTMLInputElement>('#room-floor')!;
    m.value = this.mode;
    f.value = this.material;
    m.onchange = () => { this.mode = m.value as any; this.reset(); };
    f.onchange = () => { this.material = f.value || 'wood_floor'; };
  }

  deactivate(): void { this.reset(); super.deactivate(); }

  cancel(): void { if (this.start) this.reset(); }

  private reset(): void {
    this.start = this.end = null;
    this.pts = [];
    this.ed.overlay.set('tool-room', null);
    this.ed.overlay.label('tool-dim', null);
  }

  private rectPoly(a: P, b: P): P[] {
    return [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
  }

  hover(ev: PointerEvent): void {
    const s = this.snap(ev);
    this.showSnap(s);
    if (s && this.mode === 'outline' && this.pts.length) {
      const pts = [...this.pts, s.p];
      let color = DRAW;
      let text: string | null = null;
      if (pts.length >= 3) {
        try { text = roomOutline(pts).area.toFixed(2) + ' m²'; }
        catch { color = '#b3261e'; }
      }
      this.ed.overlay.set('tool-room', polyline(pts.map(p => this.at3(p)), color, pts.length >= 3));
      this.ed.overlay.label('tool-dim', text, this.at3(s.p));
    }
  }

  down(ev: PointerEvent): boolean {
    if (this.mode !== 'rect') return false;
    const s = this.snap(ev);
    if (!s) return false;
    this.start = s.p;
    return true;
  }

  drag(ev: PointerEvent): void {
    if (!this.start) return;
    const s = this.snap(ev);
    if (!s) return;
    this.showSnap(s);
    this.end = s.p;
    this.ed.overlay.set('tool-room', polyline(this.rectPoly(this.start, s.p).map((p) => this.at3(p)), DRAW, true));
    const w = Math.abs(s.p[0] - this.start[0]), d = Math.abs(s.p[1] - this.start[1]);
    this.ed.overlay.label('tool-dim', `${w.toFixed(2)} × ${d.toFixed(2)} m · ${(w * d).toFixed(1)} m²`, this.at3([(this.start[0] + s.p[0]) / 2, (this.start[1] + s.p[1]) / 2]));
  }

  up(_ev: PointerEvent, moved: boolean): void {
    const a = this.start, b = this.end;
    this.reset();
    if (!a || !b || !moved) return;
    let src = '';
    if (this.ed.edit((doc) => { src = addRoom(doc, this.vp.floor, { rect: [a[0], a[1], b[0], b[1]] }, { floor: this.material }); })) {
      const sel = this.ed.selectionFrom({ src });
      if (sel) this.ed.select(sel);
    }
  }

  click(ev: PointerEvent): void {
    if (this.mode !== 'outline') return this.ed.select(this.ed.pickSelection(ev));
    const s = this.snap(ev);
    if (!s) return;
    if (this.pts.length >= 3 && dist(this.pts[0], s.p) < this.tol()) return this.close();
    if (this.pts.length && dist(this.pts.at(-1)!, s.p) < 0.001) return;
    this.pts.push(s.p);
    this.ed.overlay.set('tool-room', polyline(this.pts.map((p) => this.at3(p)), DRAW));
  }

  private close(): void {
    const pts = this.pts;
    if (pts.length < 3) return this.ed.toast('Choose at least three corners.');
    let src = '';
    if (this.ed.edit((doc) => { src = addRoom(doc, this.vp.floor, { points: pts }, { floor: this.material }); })) {
      this.reset();
      const sel = this.ed.selectionFrom({ src });
      if (sel) this.ed.select(sel);
    }
  }

  dblclick(): void { if (this.mode === 'outline') this.close(); }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Backspace' && this.pts.length) {
      this.pts.pop();
      this.ed.overlay.set('tool-room', this.pts.length ? polyline(this.pts.map(p => this.at3(p)), DRAW) : null);
      this.ed.overlay.label('tool-dim', null);
      return true;
    }
    if (e.key === 'Enter' && this.pts.length) { this.close(); return true; }
    if (e.key === 'Escape' && (this.pts.length || this.start)) { this.reset(); return true; }
    return false;
  }
}

// --- Paint -------------------------------------------------------------------------------------

export class PaintTool extends Tool {
  readonly name = 'paint';
  readonly hint = "Click a wall face to set its finish, a room's floor to set its floor, an item to set its material. Alt-click picks a material up.";
  material = '#c8d6e5';
  onPick: ((m: string) => void) | null = null;

  options(el: HTMLElement): void {
    el.innerHTML = `<h3>Paint</h3>
      <p>Choose a colour, then click a wall face, floor or item. Alt-click to sample.</p>
      <div class="palettes"></div>
      <label for="paint-mat">Material or hex colour</label>
      <div class="paint-input"><input id="paint-mat" list="material-list" size="12" title="A material id or #rrggbb">
      <input type="color" id="paint-color" title="Custom colour"></div>`;
    const m = el.querySelector<HTMLInputElement>('#paint-mat')!, c = el.querySelector<HTMLInputElement>('#paint-color')!;
    const buttons = new Map<string, HTMLButtonElement>();
    for (const [name, colours] of Object.entries({
      Linen: ['#f6f3eb', '#e9dfce', '#d2bd9f', '#b09a80', '#665649'],
      Jewel: ['#f3e5c7', '#166560', '#ae394b', '#eab342', '#263e48'],
      Grove: ['#e9eadb', '#bbc7af', '#758568', '#485b47', '#293d36'],
      Clay: ['#faede0', '#e7b599', '#c57353', '#994c38', '#603f38'],
      Mist: ['#eef1f0', '#c8d6e5', '#96b3bc', '#597782', '#323f50'],
      Graphite: ['#fafafa', '#dadad7', '#a5a39e', '#636562', '#2a2c2b'],
    })) {
      const row = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = name;
      row.append(legend);
      for (const colour of colours) {
        const button = document.createElement('button');
        button.title = name + ' ' + colour;
        button.setAttribute('aria-label', button.title);
        button.style.background = colour;
        button.onclick = () => this.take(colour);
        buttons.set(colour, button);
        row.append(button);
      }
      el.querySelector('.palettes')!.append(row);
    }
    const sync = () => {
      m.value = this.material;
      const colour = swatchColor(this.ed, this.material);
      c.value = /^#[0-9a-f]{6}$/i.test(colour) ? colour : '#000000';
      for (const [hex, button] of buttons) button.setAttribute('aria-pressed', String(hex === this.material.toLowerCase()));
    };
    sync();
    m.onchange = () => { this.material = m.value.trim() || this.material; sync(); };
    c.oninput = () => { this.material = c.value; sync(); };
    this.onPick = () => sync();
  }

  click(ev: PointerEvent): void {
    if (!this.ed.ready) return;
    if (this.vp.drafting) return this.planClick(ev);
    const hit = this.vp.pick(ev);
    if (!hit) return;
    const doc = this.ed.doc!;
    // a wall's face (its objects, or a window in it: the wall round the window)
    if (hit.extras.wallPart) {
      const w = this.ed.wallAtPoint(String(hit.extras.floor), hit.point);
      if (!w) return;
      const raw = doc.get(doc.pathOf(w.wall.src));
      const side = faceSide([hit.point[0], hit.point[1]], w.wall);
      if (ev.altKey) return this.take((raw as any)?.finish?.[side] ?? (raw as any)?.material ?? 'wall');
      this.ed.edit((d) => setFinish(d, w.wall.src, side, this.material));
      this.ed.select(this.ed.selectionFrom({ src: w.wall.src }));
      this.ed.toast(`${w.wall.src}: finish ${side} = ${this.material}`);
      return;
    }
    const sel = this.ed.selectionFrom(hit.extras);
    if (!sel) return;
    if (sel.kind === 'room' && sel.src) {
      if (ev.altKey) return this.take(String((doc.get(sel.path) as any)?.floor ?? 'wood_floor'));
      this.ed.edit((d) => setRoomFloor(d, sel.src!, this.material));
    } else if (sel.kind === 'item' && sel.uid) {
      if (ev.altKey) return this.take(String((doc.get(sel.path) as any)?.material ?? ''));
      this.ed.edit((d) => setItemMaterial(d, sel.uid!, this.material));
    }
  }

  /** In the vector plan: a wall face (the side of the wall the pointer is on, near misses
   *  included; an opening paints its host wall), a room's floor or an item. */
  private planClick(ev: PointerEvent): void {
    const doc = this.ed.doc!;
    const h = this.ed.planPick(ev, { hidden: ['openings'] });
    if (!h) return;
    if (h.layer === 'walls' && h.src) {
      const w = this.walls.find((x) => x.src === h.src);
      if (!w) return;
      const side = faceSide(h.p, w);
      const raw = doc.get(doc.pathOf(w.src)) as any;
      if (ev.altKey) return this.take(raw?.finish?.[side] ?? raw?.material ?? 'wall');
      this.ed.edit((d) => setFinish(d, w.src, side, this.material));
      this.ed.select(this.ed.selectionFrom({ src: w.src }));
      this.ed.toast(`${w.src}: finish ${side} = ${this.material}`);
      return;
    }
    const sel = this.ed.selectionFromPlan(h);
    if (sel?.kind === 'room' && sel.src) {
      if (ev.altKey) return this.take(String((doc.get(sel.path) as any)?.floor ?? 'wood_floor'));
      this.ed.edit((d) => setRoomFloor(d, sel.src!, this.material));
    } else if (sel?.kind === 'item' && sel.uid) {
      if (ev.altKey) return this.take(String((doc.get(sel.path) as any)?.material ?? ''));
      this.ed.edit((d) => setItemMaterial(d, sel.uid!, this.material));
    }
  }

  private take(m: string): void {
    if (!m) return;
    this.material = m;
    this.onPick?.(m);
    this.ed.toast(`Paint with ${m}`);
  }
}

// --- Measure -----------------------------------------------------------------------------------

export class MeasureTool extends Tool {
  readonly name = 'measure';
  readonly hint = 'Click points to measure a chain of distances and its total (snaps to wall ends, faces and the grid). Double-click or Enter ends, Escape clears. Never changes the house.';
  private pts: P[] = [];
  private done = false;

  hover(ev: PointerEvent): void {
    const s = this.snap(ev);
    this.showSnap(s);
    if (s && this.pts.length && !this.done) this.show([...this.pts, s.p]);
  }

  private clear(): void {
    this.pts = [];
    this.done = false;
    this.ed.overlay.set('tool-measure', null);
    this.ed.overlay.clearLabels('tool-measure');
  }

  private show(pts: P[]): void {
    this.ed.overlay.set('tool-measure', polyline(pts.map(p => this.at3(p, 0.05)), ACCENT));
    this.ed.overlay.clearLabels('tool-measure');
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], d = dist(a, b);
      total += d;
      if (pts.length > 2) this.ed.overlay.label('tool-measure-' + i, d.toFixed(3) + ' m', this.at3([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 0.05),
        { className: 'dim', span: [this.at3(a, 0.05), this.at3(b, 0.05)] });
    }
    if (pts.length < 2) return;
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    const text = pts.length > 2 ? `total ${total.toFixed(3)} m · ${pts.length - 1} parts`
      : `${total.toFixed(3)} m  (Δx ${Math.abs(b[0] - a[0]).toFixed(2)}, Δy ${Math.abs(b[1] - a[1]).toFixed(2)})`;
    this.ed.overlay.label('tool-measure', text, this.at3(pts.length > 2 ? b : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 0.05));
  }

  /** The measured points and total (for checks; nothing of it is stored in the house). */
  get measured(): { points: P[]; total: number } {
    let total = 0;
    for (let i = 1; i < this.pts.length; i++) total += dist(this.pts[i - 1], this.pts[i]);
    return { points: this.pts.map(p => [p[0], p[1]] as P), total };
  }

  click(ev: PointerEvent): void {
    const s = this.snap(ev);
    if (!s) return;
    if (this.done) this.clear();
    if (this.pts.length && dist(this.pts[this.pts.length - 1], s.p) < 1e-4) return;
    this.pts.push(s.p);
    this.show(this.pts);
  }

  dblclick(): void { if (this.pts.length > 1) { this.done = true; this.show(this.pts); } }

  key(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && this.pts.length > 1 && !this.done) { this.dblclick(); return true; }
    if (e.key === 'Escape' && this.pts.length) { this.clear(); return true; }
    if (e.key === 'Backspace' && this.pts.length && !this.done) {
      this.pts.pop();
      if (this.pts.length) this.show(this.pts); else this.clear();
      return true;
    }
    return false;
  }

  deactivate(): void { this.pts = []; this.done = false; super.deactivate(); }
}

export function makeTools(ed: Editor): Record<string, Tool> {
  const list = [new SelectTool(ed), new MoveTool(ed), new WallTool(ed), new OpeningTool(ed), new RoomTool(ed), new PaintTool(ed), new MeasureTool(ed)];
  return Object.fromEntries(list.map((t) => [t.name, t]));
}
