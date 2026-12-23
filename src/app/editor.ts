import { describeChange, type Change } from './changes.ts';
// The editor's state: the house document, the selection, undo and redo, rebuilding the model after
// each edit (debounced), autosave. Tools and the panel change the house only through edit().
import type { ReadFile } from '../io/contracts.ts';

import { Group } from 'three';
import { deviceSymbols } from './plan-devices.ts';
import type { House } from '../core/spec.ts';
import { HouseDocument, type Path } from './document.ts';
import { unknownMaterials, unknownMaterialText } from '../core/ops/material.ts';
import { floorId, floorWalls, openingAt, wallLine } from './edits.ts';
import { DraftQueue, save as writeSource, type Source } from './files.ts';
import { History } from './history.ts';
import { ModelBuilder } from './model.ts';
import { Overlay, outlineOf, selectionPrism, wallPoly } from './overlay.ts';
import { project, wallUnder, type WallLine } from './snap.ts';
import { planPicks, planScene, type PlanHit, type PlanPickOptions } from './plan-pick.ts';
import { sitePick } from './site-pick.ts';
import { hitSrc, terrainPick, terrainShape } from './terrain-edit.ts';
import { anchor, follow, refOf, type SelectionAnchor } from './selection-set.ts';
import { drawExtras } from './selection-draw.ts';
import { ObjectStates } from './object-states.ts';
import { applyUnlocks, assertCertainty, parseUnlock, takeGrantedUnlocks } from '../core/certainty.ts';
import type { Viewport } from './viewport.ts';
import { FEATURE_TYPES } from '../core/site-features.ts';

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
  /** the rest of a multiple selection (#209); `selection` leads it */
  private extras: Selection[] = [];
  private anchors = new Map<Selection, SelectionAnchor>();
  /** hidden and locked objects: this session only, never in the house file */
  readonly states = new ObjectStates();
  history = new History<Change>();
  builder = new ModelBuilder();
  overlay: Overlay;
  gridStep = 0.05;
  private savedText: string | null = null;
  private generation = 0;
  /** counts the houses opened; a reload or edit of the same one keeps it */
  session = 0;
  private saving = false;

  get dirty(): boolean {
    return !!this.doc && this.doc.toString() !== this.savedText;
  }
  error: string | null = null;         // the house file doesn't normalize
  engine = '';
  private buildRevision = 0;
  get revision(): number { return this.buildRevision; }
  /** Geometry matches this exact document. Wait for the next render before capturing pixels. */
  get ready(): boolean { return !this.error && this.lastBuild?.revision === this.revision; }
  lastBuild: { revision: number; generation: number; ms: number; total: number; show: number; changed: string[]; engine: string } | null = null;
  private listeners = new Set<(what: 'doc' | 'selection' | 'model' | 'status') => void>();
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  private building = false;
  private again = false;
  readonly drafts = new DraftQueue(undefined, e => {
    if (typeof document !== 'undefined') this.toast(`Local recovery unavailable: ${String(e)}`);
  });

  constructor(readonly vp: Viewport) {
    this.overlay = new Overlay(vp);
  }

  on(fn: (what: 'doc' | 'selection' | 'model' | 'status') => void): void {
    this.listeners.add(fn);
  }

  off(fn: (what: 'doc' | 'selection' | 'model' | 'status') => void): void {
    this.listeners.delete(fn);
  }

  emit(what: 'doc' | 'selection' | 'model' | 'status'): void {
    for (const fn of this.listeners) fn(what);
  }

  /** Material ids the house does not define (drawn magenta; the panel marks the item). */
  get badMaterials() {
    return unknownMaterials(this.raw);
  }

  private loggedBad = '';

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
  load(text: string, source: Source | null, opts: { keepHistory?: boolean; dirty?: boolean; draftId?: string } = {}): void {
    let doc: HouseDocument;
    try { doc = HouseDocument.parse(text); } catch (e) {
      // the editor refuses this file: say why where tools can read it (studio.ed.error) and on the console (#128)
      this.error = (e as Error).message || String(e);
      console.error('Could not read the house file:', this.error);
      this.emit('status');
      throw e;
    }
    if (!opts.keepHistory) this.drafts.open(opts.draftId);
    const previous = this.doc?.raw();
    this.doc = doc;
    if (source || !opts.keepHistory) this.source = source;
    this.generation++;
    if (!opts.keepHistory) {
      this.session++;
      this.history.clear();
      this.loggedBad = '';
      this.builder.reset();
      this.vp.clearModel();
      if (this.house) this.vp.setFloors([]);
      this.house = null;
      this.lastBuild = null;
      this.selection = null;
      this.extras = [];
      this.anchors.clear();
      this.states.clear();
      this.vp.reframe();
    }
    else this.states.sync(doc.raw(), previous);
    this.savedText = opts.dirty ? null : doc.toString();
    this.rebuild(true);
    this.emit('doc');
    this.validateSelection();
  }

  /** A write may finish after edits, undo, or even opening a different house. */
  async save(as = false, write = writeSource) {
    if (!this.doc || !this.source) return 'unavailable';
    if (this.saving) return 'busy';
    const generation = this.generation;
    const source = this.source;
    const text = this.doc.toString();
    this.saving = true;
    try {
      const result = await write(source, text, as);
      if (this.generation !== generation) return 'obsolete';
      if (result.kind === 'written') {
        this.savedText = text;
        const { handle } = result;
        if (handle !== source.handle) this.source = { ...source, handle, name: handle.name, label: handle.name };
        this.drafts.update(this.dirty ? this.doc.toString() : null, this.source);
        void this.drafts.flush();
        this.emit('status');
      }
      return result.kind;
    } finally {
      this.saving = false;
    }
  }

  /** Why the last refused edit was refused. */
  refusal = '';

  /** Make one edit; it becomes one step of undo. False (and nothing changed) when it failed. A change to a measurement
   *  marked confirmed (#362) is refused unless `unlock` names it ("w1:length", "w1:all"; the owner's say-so) or a command
   *  batch in `fn` unlocked it; an unlocked quantity stays confirmed with `reconfirm`, else it becomes unmarked. */
  edit(fn: (doc: HouseDocument) => void, opts: { unlock?: string[]; reconfirm?: boolean } = {}): boolean {
    if (!this.doc) return false;
    const before = this.doc.toString();
    const original = this.raw;
    try {
      fn(this.doc);
      this.states.guard(this.raw);
      // confirmed measurements (#362): whatever changed the document (a command batch, the inspector's doc.set, a
      // removal) may not change a confirmed quantity unless a batch in this edit unlocked it
      const unlocks = [...takeGrantedUnlocks(this.doc), ...(opts.unlock ?? []).map((u) => parseUnlock(u, !!opts.reconfirm))];
      applyUnlocks(this.doc, assertCertainty(original, this.raw, unlocks));
    } catch (e) {
      this.doc = HouseDocument.parse(before);
      this.refusal = (e as Error).message;
      this.toast((e as Error).message);
      return false;
    }
    if (this.doc.toString() === before) return true;
    this.history.push(before, describeChange(original, this.raw));
    this.changed(original);
    return true;
  }

  undo(count = 1): void {
    if (!this.doc) return;
    const t = this.history.undo(this.doc.toString(), count);
    if (t !== null) this.restore(t);
  }

  redo(): void {
    if (!this.doc) return;
    const t = this.history.redo(this.doc.toString());
    if (t !== null) this.restore(t);
  }

  private restore(text: string): void {
    const original = this.raw;
    this.doc = HouseDocument.parse(text);
    this.changed(original);
  }

  private changed(original: any): void {
    this.states.sync(this.raw, original);
    this.rebuild();
    this.validateSelection();
    this.emit('doc');
    this.drafts.update(this.dirty ? this.doc!.toString() : null, this.source);
  }

  /** The house opened, but names materials it does not define: say so on screen and in the console (once per set). */
  private reportBadMaterials(): void {
    const bad = this.badMaterials;
    const key = bad.map((u) => u.at.join('.') + '=' + u.id).join('|');
    if (key === this.loggedBad) return;
    this.loggedBad = key;
    if (!bad.length) return;
    for (const u of bad) console.warn(unknownMaterialText(u));
    this.toast(`${bad.length} unknown material${bad.length === 1 ? '' : 's'} (${[...new Set(bad.map((u) => u.id))].join(', ')}): drawn in magenta. Select the item to see where.`);
  }

  /** Rebuild the model (debounced; one build at a time). */
  rebuild(now = false): void {
    this.buildRevision++;
    this.again = false;
    this.error = null;
    this.engine = this.lastBuild ? 'Updating · previous model' : 'Building…';
    if (this.rebuildTimer) clearTimeout(this.rebuildTimer);
    this.rebuildTimer = setTimeout(() => void this.runBuild(), now ? 0 : 80);
  }

  private async runBuild(): Promise<void> {
    if (!this.doc) return;
    if (this.building) { this.again = true; return; }
    this.building = true;
    const generation = this.generation, revision = this.revision;
    const obsolete = () => generation !== this.generation || revision !== this.revision;
    try {
      const house = this.doc.house({ dir: '.' });
      const own: ReadFile = this.source?.readFile ?? (async (p) => { throw new Error(`no file ${p}`); });
      // "library:<path>" is home-studio's model library, served next to the app
      const readFile: ReadFile = async (p) => {
        if (!p.startsWith('library:')) return own(p);
        const r = await fetch(new URL('library/' + p.slice('library:'.length), location.href));
        if (!r.ok) throw new Error(`no library file ${p}`);
        return new Uint8Array(await r.arrayBuffer());
      };
      const t0 = performance.now();
      const shown = this.states.shown(house);
      const built = await this.builder.build(shown, readFile);
      if (obsolete()) {
        // The worker now assumes its last hashes were installed, but we skipped them.
        this.builder.reset();
        return;
      }
      this.house = house;
      this.reportBadMaterials();
      this.vp.setFloors(shown.floors.map((f) => ({ id: f.id, name: f.name, z: f.z, cut: f.cut, height: f.height, building: f.building ?? null,
        siteLamps: new Set(f.lamps.filter(l => l.kind === 'bollard' || l.kind === 'lantern' || l.kind === 'spot').map(l => l.src)),
        walls: f.walls.map((w) => ({ rect: w.rect, horiz: w.horiz, outer: w.outer, out: w.out })),
      })));
      const t1 = performance.now();
      if (!this.vp.applyRoots(built.roots)) {
        // the view lost track of what the builder sent: ask for every floor again
        this.builder.reset();
        this.again = true;
        return;
      }
      const changed = built.roots.filter((r) => r.node).length;
      this.engine = `build${built.engine === 'worker' ? '' : ' (page)'} · ${Math.round(built.ms)} ms · ${changed}/${built.roots.length} floors · ${Math.round(performance.now() - t1)} ms`;
      this.lastBuild = { revision, generation, ms: built.ms, total: performance.now() - t0, show: performance.now() - t1, changed: built.roots.filter((r) => r.node).map((r) => r.key), engine: built.engine };
      this.drawSelection();
      this.emit('model');
      this.emit('status');
    } catch (e) {
      this.builder.reset();
      if (obsolete()) return;
      this.error = (e as Error).message || String(e);
      console.error('Build failed:', this.error);
      if (!this.lastBuild) this.toast(`Could not build this house: ${this.error}`);
      this.engine = this.lastBuild ? 'Outdated model · fix or undo' : 'Build failed · check file';
      this.emit('status');
    } finally {
      this.building = false;
      if (this.again) { this.again = false; void this.runBuild(); }
    }
  }

  // --- selection ---------------------------------------------------------------------------

  /** Select a thing, and with it the others of a multiple selection. */
  select(sel: Selection | null, others: Selection[] = []): void {
    this.selection = sel;
    const seen = new Set(sel ? [refOf(sel)] : []);
    this.extras = sel ? others.filter((s) => !seen.has(refOf(s)) && !!seen.add(refOf(s))) : [];
    this.anchors = new Map(this.doc ? this.selected.map((s) => [s, anchor(this.doc!, s)]) : []);
    this.drawSelection();
    this.emit('selection');
  }

  /** Everything selected, the leading one first. */
  get selected(): Selection[] { return this.selection ? [this.selection, ...this.extras] : []; }

  private validateSelection(): void {
    if (!this.selection || !this.doc) return;
    const kept = this.selected.filter((s) => { const a = this.anchors.get(s); return !!a && follow(this.doc!, s, a); });
    this.select(kept[0] ?? null, kept.slice(1));
  }

  /** The house as it is drawn: without the hidden objects. */
  get shownHouse(): House | null { return this.house && this.states.shown(this.house); }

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
    drawExtras(this, this.extras);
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
      return this.overlay.set('selection', selectionPrism(poly, f.z + sill, f.z + head));
    }
    const floor = this.house?.floors[this.floorIndex];
    if (this.vp.drafting && floor && s.path[0] === 'floors' && s.path[1] === this.floorIndex) {
      const symbol = deviceSymbols(floor).find(d => s.uid ? d.uid === s.uid : s.src && d.src === s.src);
      if (symbol) {
        const group = new Group();
        for (const [x, y] of symbol.points) {
          const ring = Array.from({ length: 24 }, (_, i): [number, number] => {
            const angle = i * Math.PI / 12;
            return [x + 0.14 * Math.cos(angle), y + 0.14 * Math.sin(angle)];
          });
          group.add(selectionPrism(ring, floor.z + 0.02, floor.z + 0.02));
        }
        return this.overlay.set('selection', group);
      }
    }
    // an area in the site plan: its own shape (its model is many strips, each of which would get an outline)
    const area = this.vp.site && this.vp.mode === 'plan' && s.uid ? this.house?.site.features?.find((f) => f.uid === s.uid) : undefined;
    if (area && FEATURE_TYPES[area.type]?.shape === 'area') {
      const z = this.house!.site.grade + 0.02, group = new Group();
      group.name = 'selection-area';
      group.add(selectionPrism(area.points as [number, number][], z, z));
      return this.overlay.set('selection', group);
    }
    const objs = this.vp.objectsWhere((x) => (s.uid ? x.uid === s.uid || String(x.uid ?? '').startsWith(s.uid + '/') : !!s.src && x.src === s.src));
    if (objs.length) return this.overlay.set('selection', outlineOf(objs, this.vp.root));
    if (s.kind === 'wall' && s.src) {
      const fi = this.floorOfSrc(s.src);
      const wl = floorWalls(this.raw, fi).find((w) => w.src === s.src);
      const f = this.house?.floors[fi];
      if (wl && f) return this.overlay.set('selection', selectionPrism(wallPoly(wl.from, wl.to, wl.thickness), f.z, f.z + (this.vp.site || this.vp.wholeWalls ? f.height : Math.min(f.cut, f.height))));
    }
    this.overlay.set('selection', null);
  }

  /** The plan shape under the pointer, from the plan geometry (screen tolerance, visible layers,
   *  the active layer first). Null outside the vector plan. */
  planPick(ev: { clientX: number; clientY: number }, opts: Partial<PlanPickOptions> = {}): (PlanHit & { p: [number, number] }) | null {
    if (!this.vp.drafting || !this.house || !this.doc) return null;
    const p = this.vp.floorPoint(ev);
    if (!p) return null;
    // the Site level: the garden's features and things (site-pick.ts), as items
    if (this.vp.site) {
      // a terrain control first (#154): the site plan's drawn one (plan-terrain.ts), else its handles and lines
      const terrain = this.terrainPlanPick(ev, p);
      if (terrain) return { layer: 'items', src: terrain, d: 0, p };
      const uid = sitePick(this.shownHouse!, p, 6 * this.vp.metresPerPixel());
      return uid ? { layer: 'items', uid, d: 0, p } : null;
    }
    const hit = this.planPicksAt(p, opts)[0];
    return hit ? { ...hit, p } : null;
  }

  /** Every plan shape at a floor point, best first (#209: overlapping objects), without the hidden ones. */
  planPicksAt(p: [number, number], opts: Partial<PlanPickOptions> = {}): PlanHit[] {
    const scene = planScene(this.raw, this.house?.floors[this.floorIndex] ?? null, this.floorIndex);
    const hidden = new Set([...this.vp.hiddenLayers, ...(opts.hidden ?? [])]);
    return planPicks(scene, p, { tol: 6 * this.vp.metresPerPixel(), active: this.vp.pickLayer, ...opts, hidden }).filter((h) => !this.states.hides(h.uid ?? h.src));
  }

  /** The terrain control (its src, site.terrain.points[i] or lines[i]) under the pointer in the site plan. */
  private terrainPlanPick(ev: { clientX: number; clientY: number }, p: [number, number]): string | null {
    const t = this.house?.site.terrain;
    if (typeof document !== 'undefined' && t) {
      const el = document.elementFromPoint?.(ev.clientX, ev.clientY)?.closest?.('[data-terrain-point], [data-terrain-line]') as HTMLElement | null | undefined;
      const uid = el?.dataset.terrainPoint ?? el?.dataset.terrainLine;
      const i = uid ? (el!.dataset.terrainPoint !== undefined ? t.points : t.lines).findIndex((c) => c.uid === uid) : -1;
      if (i >= 0) return `site.terrain.${el!.dataset.terrainPoint !== undefined ? 'points' : 'lines'}[${i}]`;
    }
    const hit = terrainPick(terrainShape(this.raw), p, 6 * this.vp.metresPerPixel());
    return hit ? hitSrc(hit) : null;
  }

  /** What a plan pick points at in the house file. */
  selectionFromPlan(h: PlanHit | null): Selection | null {
    if (!h || !this.doc) return null;
    if (h.layer === 'openings') return this.openingSel(h.wall!, h.index!);
    return this.selectionFrom(h.uid ? { uid: h.uid } : { src: h.src });
  }

  /** The selection from a pointer event over the viewport. */
  pickSelection(ev: { clientX: number; clientY: number }, opts: Partial<PlanPickOptions> = {}): Selection | null {
    if (!this.ready) return null;
    if (this.vp.drafting) return this.selectionFromPlan(this.planPick(ev, opts));
    const hit = this.vp.pick(ev);
    if (!hit) return null;
    return this.selectionFrom(hit.extras, hit.point);
  }


  // --- messages ------------------------------------------------------------------------------

  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  toast(msg: string): void {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.add('hidden'), 3500);
  }
}
