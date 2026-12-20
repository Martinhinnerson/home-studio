// The editor's state: the house document, the selection, undo and redo, rebuilding the model after
// each edit (debounced), autosave. Tools and the panel change the house only through edit().
import type { ReadFile } from '../io/contracts.ts';

import type { House } from '../core/spec.ts';
import { HouseDocument, type Path } from './document.ts';
import { floorId, floorWalls, openingAt, wallLine } from './edits.ts';
import { autosave, type Source } from './files.ts';
import { History } from './history.ts';
import { ModelBuilder, type Built } from './model.ts';
import { ACCENT, Overlay, outlineOf, prismEdges, wallPoly } from './overlay.ts';
import { project, wallUnder, type WallLine } from './snap.ts';
import type { Viewport } from './viewport.ts';

export type SelKind = 'wall' | 'opening' | 'room' | 'item' | 'stair' | 'roof' | 'entry';

export interface Selection {
  kind: SelKind;
  path: Path;
  label: string;
  src?: string;           // a wall's, room's, stair's src
  uid?: string;           // an item's
  wall?: string;          // an opening: its wall's src
  index?: number;         // an opening: its index in the wall's openings
}

export class Editor {
  doc: HouseDocument | null = null;
  house: House | null = null;
  source: Source | null = null;
  selection: Selection | null = null;
  history = new History();
  builder = new ModelBuilder();
  overlay: Overlay;
  gridStep = 0.05;
  dirty = false;                       // changed since opened or saved
  error: string | null = null;         // the house file doesn't normalize
  engine = '';
  lastBuild: { ms: number; total: number; show: number; changed: string[]; engine: string } | null = null;
  private listeners = new Set<(what: 'doc' | 'selection' | 'model' | 'status') => void>();
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  private building = false;
  private again = false;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly vp: Viewport) {
    this.overlay = new Overlay(vp);
  }

  on(fn: (what: 'doc' | 'selection' | 'model' | 'status') => void): void {
    this.listeners.add(fn);
  }

  emit(what: 'doc' | 'selection' | 'model' | 'status'): void {
    for (const fn of this.listeners) fn(what);
  }

  get raw(): any {
    return this.doc?.raw() ?? {};
  }

  get floorIndex(): number {
    return this.vp.floor;
  }

  get floorId(): string {
    return floorId(this.raw, this.vp.floor);
  }

  /** Load a house file's text (a new document: history starts over unless keepHistory). */
  load(text: string, source: Source | null, opts: { keepHistory?: boolean; dirty?: boolean } = {}): void {
    const doc = HouseDocument.parse(text);
    this.doc = doc;
    if (source) this.source = source;
    if (!opts.keepHistory) {
      this.history.clear();
      this.builder.reset();
      this.vp.clearModel();
      this.selection = null;
      this.vp.reframe();
    }
    this.dirty = !!opts.dirty;
    this.emit('doc');
    this.validateSelection();
    this.rebuild(true);
  }

  /** Make one edit; it becomes one step of undo. False (and nothing changed) when it failed. */
  edit(fn: (doc: HouseDocument) => void): boolean {
    if (!this.doc) return false;
    const before = this.doc.toString();
    try {
      fn(this.doc);
    } catch (e) {
      this.doc = HouseDocument.parse(before);
      this.toast((e as Error).message);
      return false;
    }
    if (this.doc.toString() === before) return true;
    this.history.push(before);
    this.changed();
    return true;
  }

  undo(): void {
    if (!this.doc) return;
    const t = this.history.undo(this.doc.toString());
    if (t !== null) this.restore(t);
  }

  redo(): void {
    if (!this.doc) return;
    const t = this.history.redo(this.doc.toString());
    if (t !== null) this.restore(t);
  }

  private restore(text: string): void {
    this.doc = HouseDocument.parse(text);
    this.changed();
  }

  private changed(): void {
    this.dirty = true;
    this.validateSelection();
    this.emit('doc');
    this.rebuild();
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => {
      if (this.doc) void autosave.write({ text: this.doc.toString(), name: this.source?.name ?? 'house.yaml', label: this.source?.label ?? '', time: Date.now() });
    }, 600);
  }

  /** Rebuild the model (debounced; one build at a time). */
  rebuild(now = false): void {
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => void this.runBuild(), now ? 0 : 80);
  }

  private async runBuild(): Promise<void> {
    if (!this.doc) return;
    if (this.building) { this.again = true; return; }
    this.building = true;
    try {
      let house: House;
      try {
        house = this.doc.house({ dir: '.' });
        this.error = null;
      } catch (e) {
        this.error = (e as Error).message;
        this.emit('status');
        return;
      }
      this.house = house;
      this.vp.setFloors(house.floors.map((f) => ({ id: f.id, name: f.name, z: f.z, cut: f.cut, height: f.height })));
      const own: ReadFile = this.source?.readFile ?? (async (p) => { throw new Error(`no file ${p}`); });
      // "library:<path>" is home-studio's model library, served next to the app
      const readFile: ReadFile = async (p) => {
        if (!p.startsWith('library:')) return own(p);
        const r = await fetch(new URL('library/' + p.slice('library:'.length), location.href));
        if (!r.ok) throw new Error(`no library file ${p}`);
        return new Uint8Array(await r.arrayBuffer());
      };
      const t0 = performance.now();
      let built: Built;
      try {
        built = await this.builder.build(house, readFile);
      } catch (e) {
        // the house file reads but doesn't build: keep showing the last model
        this.error = `the model can't be built: ${(e as Error).message}`;
        this.emit('status');
        return;
      }
      const t1 = performance.now();
      if (!this.vp.applyRoots(built.roots)) {
        // the view lost track of what the builder sent: ask for every floor again
        this.builder.reset();
        this.again = true;
        return;
      }
      const changed = built.roots.filter((r) => r.node).length;
      this.engine = `build${built.engine === 'worker' ? '' : ' (page)'} · ${Math.round(built.ms)} ms · ${changed}/${built.roots.length} floors · ${Math.round(performance.now() - t1)} ms`;
      this.lastBuild = { ms: built.ms, total: performance.now() - t0, show: performance.now() - t1, changed: built.roots.filter((r) => r.node).map((r) => r.key), engine: built.engine };
      this.drawSelection();
      this.emit('model');
      this.emit('status');
    } finally {
      this.building = false;
      if (this.again) { this.again = false; void this.runBuild(); }
    }
  }

  // --- selection ---------------------------------------------------------------------------

  select(sel: Selection | null): void {
    this.selection = sel;
    this.drawSelection();
    this.emit('selection');
  }

  private validateSelection(): void {
    const s = this.selection;
    if (!s || !this.doc) return;
    if (s.uid) {
      const hit = this.doc.findItem(s.uid);
      if (!hit) this.selection = null;
      else s.path = hit.path;
    } else if (this.doc.get(s.path) === undefined) this.selection = null;
    this.drawSelection();
    this.emit('selection');
  }

  /** What a pick in the viewport points at in the house file. */
  selectionFrom(extras: Record<string, any>, point?: [number, number, number]): Selection | null {
    if (!this.doc) return null;
    if (extras.uid) {
      const uid = String(extras.uid);
      const hit = this.doc.findItem(uid) ?? (uid.includes('/') ? this.doc.findItem(uid.split('/')[0]) : null);
      if (hit) return { kind: 'item', path: hit.path, uid: this.doc.findItem(uid) ? uid : uid.split('/')[0], label: String(hit.item?.name ?? hit.item?.type ?? hit.item?.entity ?? 'Item') };
    }
    if (extras.wallPart) return point ? this.wallSelAt(String(extras.floor), point) : null;
    if (!extras.src) return null;
    const src = String(extras.src);
    let path: Path;
    try { path = this.doc.pathOf(src); } catch { return null; }
    if (/\.walls\[\d+\]$/.test(src)) {
      const w = this.doc.get(path);
      if (point) {
        const op = this.openingAtPoint(src, w, point);
        if (op >= 0) return this.openingSel(src, op);
      }
      return { kind: 'wall', path, src, label: `Wall ${src}` };
    }
    if (/\.walls\[\d+\]\.openings\[\d+\]$/.test(src)) {
      const m = src.match(/^(.*\.walls\[\d+\])\.openings\[(\d+)\]$/)!;
      return this.openingSel(m[1], Number(m[2]));
    }
    if (/\.rooms\[\d+\]$/.test(src)) {
      const r = this.doc.get(path) as any;
      return { kind: 'room', path, src, label: `Room ${r?.name ?? r?.key ?? ''}` };
    }
    if (/\.stairs\[\d+\]$/.test(src)) return { kind: 'stair', path, src, label: 'Stairs' };
    if (/^site\.roofs?/.test(src)) return { kind: 'roof', path, src, label: 'Roof' };
    return { kind: 'entry', path, src, label: src };
  }

  /** The wall (or its opening) of a floor at a point of the model: for the walls' shared objects,
   *  which hold every wall of a floor (house coordinates; the point is on or in the wall). */
  wallSelAt(floor: string, point: [number, number, number]): Selection | null {
    const hit = this.wallAtPoint(floor, point);
    if (!hit) return null;
    const src = hit.wall.src;
    const op = this.openingAtPoint(src, this.doc!.get(this.doc!.pathOf(src)), point);
    if (op >= 0) return this.openingSel(src, op);
    return { kind: 'wall', path: this.doc!.pathOf(src), src, label: `Wall ${src}` };
  }

  /** The wall of a floor (by id) nearest a point of the model, and how far along it the point is. */
  wallAtPoint(floor: string, point: [number, number, number]): { wall: WallLine; t: number } | null {
    const fi = (this.raw.floors ?? []).findIndex((f: any) => String(f?.id) === floor);
    if (fi < 0) return null;
    return wallUnder([point[0], point[1]], floorWalls(this.raw, fi));
  }

  openingSel(wallSrc: string, index: number): Selection {
    const path = [...this.doc!.pathOf(wallSrc), 'openings', index];
    const op = this.doc!.get(path) as any;
    const name = op?.door?.name ?? (op?.type === 'door' ? 'Door' : op?.type === 'open' ? 'Opening' : 'Window');
    return { kind: 'opening', path, wall: wallSrc, index, label: `${name} in ${wallSrc}` };
  }

  /** The opening of a wall under a point of the model (house coordinates), or -1. */
  openingAtPoint(src: string, w: any, point: [number, number, number]): number {
    const line = wallLine(w);
    if (!line) return -1;
    const fi = this.floorOfSrc(src);
    const f = this.house?.floors[fi];
    const { t } = project([point[0], point[1]], { from: line[0], to: line[1] });
    const i = openingAt(w, t);
    if (i < 0) return -1;
    const op = (w as any).openings[i];
    const zl = point[2] - (f?.z ?? 0);
    const sill = op.type === 'window' || op.type === undefined ? (op.sill ?? f?.sill ?? 0.9) : 0;
    const head = op.head ?? (op.type === 'door' ? f?.door_height ?? 2.05 : f?.head ?? 2.1);
    return zl >= sill - 0.05 && zl <= head + 0.05 ? i : -1;
  }

  floorOfSrc(src: string): number {
    const id = src.split('.')[0];
    return Math.max(0, (this.raw.floors ?? []).findIndex((f: any) => String(f?.id) === id));
  }

  /** Outline the selection. */
  drawSelection(): void {
    const s = this.selection;
    if (!s || !this.doc) return this.overlay.set('selection', null);
    if (s.kind === 'opening') {
      const fi = this.floorOfSrc(s.wall!);
      const wl = floorWalls(this.raw, fi).find((w) => w.src === s.wall);
      const op = this.doc.get(s.path) as any;
      const f = this.house?.floors[fi];
      if (!wl || !op || !f) return this.overlay.set('selection', null);
      const width = op.width ?? (op.type === 'door' ? this.house!.defaults.door_width : this.house!.defaults.window_width);
      const sill = op.type === 'door' || op.type === 'open' ? 0 : op.sill ?? f.sill;
      const head = op.head ?? (op.type === 'door' ? f.door_height : f.head);
      const poly = wallPoly(wl.from, wl.to, wl.thickness + 0.04, op.offset ?? 0, (op.offset ?? 0) + width);
      return this.overlay.set('selection', prismEdges(poly, f.z + sill, f.z + head, ACCENT));
    }
    const objs = this.vp.objectsWhere((x) => (s.uid ? x.uid === s.uid || String(x.uid ?? '').startsWith(s.uid + '/') : !!s.src && x.src === s.src));
    if (objs.length) return this.overlay.set('selection', outlineOf(objs, this.vp.root));
    if (s.kind === 'wall' && s.src) {
      const fi = this.floorOfSrc(s.src);
      const wl = floorWalls(this.raw, fi).find((w) => w.src === s.src);
      const f = this.house?.floors[fi];
      if (wl && f) return this.overlay.set('selection', prismEdges(wallPoly(wl.from, wl.to, wl.thickness), f.z, f.z + (this.vp.mode === 'outside' || this.vp.wholeWalls ? f.height : Math.min(f.cut, f.height))));
    }
    this.overlay.set('selection', null);
  }

  /** The selection from a pointer event over the viewport. */
  pickSelection(ev: { clientX: number; clientY: number }): Selection | null {
    const hit = this.vp.pick(ev);
    if (!hit) return null;
    return this.selectionFrom(hit.extras, hit.point);
  }


  // --- messages ------------------------------------------------------------------------------

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  toast(msg: string): void {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
  }
}
