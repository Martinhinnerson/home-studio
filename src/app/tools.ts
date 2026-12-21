// The editor's tools. Each reacts to the pointer over the viewport: a tap (click), a drag it takes
// (down returns true: the camera stays put), hovering, and keys. They change the house only through
// editor.edit(): the walls, openings and rooms tools (tool-walls.ts, tool-openings.ts, tool-rooms.ts)
// through the command layer (applyCommands), one undo step per commit.

import { CATALOGUE } from './catalogue.ts';
import { applyCommands } from './commands.ts';
import { swatchColor } from './panel.ts';
import * as THREE from 'three';
import type { Editor } from './editor.ts';
import { itemPlace, itemSize, setFinish, setItemMaterial, setRoomFloor } from './edits.ts';
import { ACCENT, polyline } from './overlay.ts';
import { dist, faceSide, snapGrid, snapToWalls, type P } from './snap.ts';
import { Tool } from './tool-base.ts';
import { WallTool } from './tool-walls.ts';
import { OpeningTool } from './tool-openings.ts';
import { RoomTool } from './tool-rooms.ts';

export { Tool, WallTool, OpeningTool, RoomTool };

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
