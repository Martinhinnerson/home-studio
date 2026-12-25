import { sizeLabels } from './size-labels.ts';
import { onFootprint, ringRadius } from './rotate-ring.ts';
import { written } from './shortcuts.ts';
import { displayUnits, lengthsIn, showLength } from '../core/display-units.ts';
import { wallClash } from './wall-clash.ts';
import { restCommands, lampPairs, standingOn } from '../core/ops/rest.ts';
import { groundAt, solveTerrain } from '../geom/terrain.ts';
// Moving, turning and copying furniture (F07), part of the Select tool since #360 (tools.ts): drag furniture in the plan or in 3D on the plane through the grabbed point,
// snapping its footprint to wall faces and to other items' edges and centres (snapFootprint, ranked
// by bestSnap); a ring round the selected item turns it in 15° steps (Alt: free). While moving, the
// distance to the nearest wall on each side shows; type one ("0.5", "50 cm w") to set it. Shift-click
// adds items to the selection, which then move, turn, nudge and delete together. Ctrl/⌘-drag copies.
// Every commit is one batch of commands (move, turn, item.copy, item.delete): one undo step.
import * as THREE from 'three';
import { CATALOGUE } from './catalogue.ts';
import type { EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { elevation } from './elevation.ts';
import { itemPlace, itemSize } from './edits.ts';
import { ACCENT, DRAW, marker, polyline } from './overlay.ts';
import { wallFrame, buildSnapContext, footprintCorners, r3, type P, type SnapContext, type SnapItem } from './snap.ts';
import { onAxis, Tool } from './tool-base.ts';
import { FloatInput } from './tool-input.ts';
import { clearanceMove, footprintToGuides, parseClearance, snapFootprint, snapTurn, wallClearances, type FootprintSnap } from './tool-item-snap.ts';
import { OK } from './tool-overlay.ts';
import { openRepeat } from './tool-repeat.ts';
import { OpeningSlider } from './tool-opening-drag.ts';
import { GroupMover, isMixed } from './tool-group.ts';
import { FollowPreview, tiedTo } from './follow-preview.ts';
import { byRef, moveSelection } from './selection-actions.ts';
import { refOf } from './selection-set.ts';
import { LISTS, uidKey, uids } from '../core/normalize.ts';
import { guideLayer } from './guide-layer.ts';
import { t } from './i18n.ts';

interface Member {
  uid: string;
  at: P;
  rot: number;
  size: [number, number];
  /** a rect without `at`: quarter turns only */
  rect: boolean;
  /** not selected: it stands on something that is, and moves with it */
  carried?: boolean;
  objs: { o: THREE.Object3D; x: number; y: number; z: number; q: THREE.Quaternion }[];
}

type Lift = { at: [number, number, number]; base: number };
type Drag =
  | { mode: 'lift'; members: Member[]; lift: Lift; start: number; by: number }
  | { mode: 'move'; members: Member[]; grab: P; z: number; terrain: boolean; to: P; copy: boolean; snap: FootprintSnap | null }
  | { mode: 'turn'; members: Member[]; pivot: P; a0: number; z: number; deg: number };

const rad = (d: number) => (d * Math.PI) / 180;
const rotate = (p: P, c: P, deg: number): P => {
  const a = rad(deg), s = Math.sin(a), k = Math.cos(a), x = p[0] - c[0], y = p[1] - c[1];
  return [c[0] + x * k - y * s, c[1] + x * s + y * k];
};

/** A finger or a pen reaches for a bigger target than a mouse. */
const big = (ev: PointerEvent) => ev.pointerType === 'touch' || ev.pointerType === 'pen';

export abstract class MoveTool extends Tool {
  private drag0: Drag | null = null;
  private active = false;
  private lift: Lift | null = null;
  /** locked items of the selection that a drag leaves behind */
  private held = 0;
  private moveCtx: SnapContext | null = null;
  /** what a rule drags along, drawn while dragging (#441) */
  readonly follows = new FollowPreview(this.ed, 'follow-move');
  private axis: 'x' | 'y' | null = null;
  private input: FloatInput | null = null;
  private repeatButton?: HTMLButtonElement;
  private closeRepeat?: () => void;
  private lastEv: PointerEvent | null = null;
  /** a refused delete or copy of items with HA entities: the same again soon drops them */
  private pending: { key: string; until: number } | null = null;

  constructor(ed: Editor) {
    super(ed);
    ed.on?.((what) => {
      if (!this.active || this.drag0) return;
      if (what === 'doc' || what === 'selection') this.closeRepeat?.();
      if (what === 'doc' || what === 'selection' || what === 'model') this.showIdle();
    });
    const prev = ed.vp.onRender;       // a ring held to a size on the screen is drawn again after a zoom (#581)
    ed.vp.onRender = () => {
      prev?.();
      const d = this.ringDrawn;
      if (d && this.active && this.ov.names().includes('mv-ring') && Math.abs(this.ringOf(d.m).R - d.R) > d.R * 0.01) this.drawRing(d.m, d.z, d.hot);
    };
  }
  /** a selection that is not only placed items: walls, rooms, stairs ... move together (#209) */
  readonly group = new GroupMover(this.ed);
  /** a door, window or opening being slid along its wall (#49) */
  readonly slider = new OpeningSlider(this.ed, (cmds) => this.commit(cmds));

  activate(): void { super.activate(); this.active = true; this.showIdle(); }
  deactivate(): void {
    this.closeRepeat?.();
    this.cancel();
    this.input?.close();
    this.vp.el.style.cursor = '';
    this.pending = null;
    this.active = false;
    super.deactivate();
  }

  options(el: HTMLElement): void {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = t('Repeat in row');
    button.onclick = () => this.repeatRow();
    button.hidden = !this.repeatSource();
    this.repeatButton = button;
    el.append(button);
  }

  private repeatSource() {
    const selected = this.selected;
    const uid = selected[0];
    const hit = selected.length === 1 && this.ed.doc?.findItem(uid);
    return hit && hit.path[0] === 'floors' && hit.path[2] === 'furniture'
      && itemPlace(hit.item) ? { uid, hit } : null;
  }

  private repeatRow(): void {
    const source = this.repeatSource();
    const m = source && this.member(source.uid);
    if (!source || !m || !this.ed.doc) return;
    this.input?.close();
    const e = elevation(this.ed.doc, source.hit.path);
    const z = this.fz + 0.04 + (this.vp.drafting ? 0 : e?.base ?? 0);
    this.closeRepeat = openRepeat(m.at, (positions) => {
      this.ov.clear('repeat-row-');
      positions.forEach((at, i) => {
        const corners = footprintCorners({ id: m.uid, at, size: m.size, rot: m.rot });
        this.ov.set('repeat-row-' + i, polyline(corners.map(([x, y]) => [x, y, z]), OK, true));
      });
    }, (positions) => !!this.commit(positions.map((at) => ({ op: 'item.copy', id: m.uid, at, drop_refs: true }))));
  }

  // --- the selection ---------------------------------------------------------------------------

  /** The selected items, the leading one first. */
  get selected(): string[] {
    return this.ed.selected.filter((s) => s.kind === 'item' && s.uid && this.ed.doc?.findItem(s.uid)).map((s) => s.uid!);
  }
  private selectItems(uids: string[]): void {
    const all = uids.map((uid) => byRef(this.ed, uid)).filter((s) => !!s);
    this.ed.select(all[0] ?? null, all.slice(1));
  }
  /** The items that may move: locked ones stay, and the user is told how many. */
  private free(uids: string[]): string[] {
    const out = uids.filter((u) => { const hit = this.ed.doc?.findItem(u); return !!hit && !this.ed.states.isLocked(hit.path); });
    const n = uids.length - out.length;
    if (n) this.ed.toast(out.length ? t('{n} locked, left in place', { n }) : n === 1 ? t('This is locked. Unlock it to change it.') : t('Everything selected is locked.'));
    return out;
  }

  private member(uid: string): Member | null {
    const hit = this.ed.doc?.findItem(uid);
    const point = hit?.item.points?.length === 1 ? hit.item.points[0] : null;       // one light, as in a lamp drawn as a model (#493)
    const place = hit && (itemPlace(hit.item) ?? (point && { at: [+point[0], +point[1]] as P, rot: 0 }));
    if (!hit || !place) return null;
    const nominal = hit.item.kind === 'listening' ? undefined : CATALOGUE.find((c) => c.type === hit.item.type)?.size;
    const size: [number, number] = nominal && !hit.item.rect && !hit.item.size && hit.item.r === undefined ? [nominal[0], nominal[1]] : itemSize(hit.item);
    const own = new Set(this.vp.objectsWhere((x) => x.uid === uid || String(x.uid ?? '').startsWith(uid + '/')));
    // only the outermost of the item's objects: a part inside another moves with it
    const outer = [...own].filter((o) => { for (let p = o.parent; p; p = p.parent) if (own.has(p)) return false; return true; });
    return {
      uid, at: place.at, rot: place.rot, size, rect: Array.isArray(hit.item.rect) && !hit.item.at,
      objs: outer.map((o) => ({ o, x: o.position.x, y: o.position.y, z: o.position.z, q: o.quaternion.clone() })),
    };
  }

  /** The items with what stands on them (a table's lamp), which comes along; `carried` ones are not copied with them. */
  private membersOf(uids: string[]): Member[] {
    const known = new Set([...uids, ...tiedTo(this.ed.raw, uids)]);
    const on = standingOn(this.ed.raw, uids).filter((u) => !known.has(u) && !this.ed.states.isLocked(this.ed.doc!.findItem(u)!.path));
    return [...uids.map((u) => this.member(u)), ...on.map((u) => { const m = this.member(u); return m && { ...m, carried: true }; })].filter((m): m is Member => !!m);
  }

  private outdoor(uid: string): boolean { return this.ed.doc?.findItem(uid)?.path[0] === 'site'; }

  /** The floor's other items as footprints, for snapping. */
  private itemContext(exclude: string[]): SnapContext {
    const raw = this.ed.raw, fi = this.vp.floor, f = raw?.floors?.[fi];
    const ids = uids(raw ?? {});
    const items: SnapItem[] = [];
    for (const list of LISTS) (f?.[list] ?? []).forEach((it: any, i: number) => {
      const uid = ids.get(uidKey(String(f.id), list, i));
      const place = itemPlace(it);
      if (!uid || !place || exclude.includes(uid) || this.ed.states.hides(uid)) return;
      const nominal = it.kind === 'listening' ? undefined : CATALOGUE.find(c => c.type === it.type)?.size;
      const size: P = nominal && !it.rect && !it.size && it.r === undefined ? [nominal[0], nominal[1]] : itemSize(it);
      items.push({ id: uid, at: place.at, size, rot: place.rot });
    });
    const base = this.snapContext();
    return buildSnapContext({ walls: base.walls, items, grid: base.grid.step });
  }

  // --- pointer -------------------------------------------------------------------------------

  private ringDrawn: { m: Member; z: number; hot: boolean; R: number } | null = null;
  private ringOf(m: Member): { c: P; R: number; capped: boolean } { return { c: m.at, ...ringRadius(m.size, this.vp.metresPerPixel()) }; }

  private onRing(ev: PointerEvent): boolean {
    if (isMixed(this.ed)) return false;
    const uid = this.selected[0];
    const m = uid && !this.outdoor(uid) ? this.member(uid) : null;
    const p = m && this.vp.floorPoint(ev, this.fz);
    if (!m || !p) return false;
    const { c, R, capped } = this.ringOf(m), k = rad(m.rot + 45);
    const knob = Math.hypot(p[0] - c[0] - R * Math.cos(k), p[1] - c[1] - R * Math.sin(k));
    if (big(ev) && knob < this.tol(20)) return true;      // a finger or pen: 40 px round the knob (#219)
    if (Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - R) >= this.tol(9)) return false;
    // the knob always turns; elsewhere a smaller thing standing on the ring (a chair at the table) is what the press means
    if (knob < this.tol(10)) return true;
    if (capped && onFootprint(p, c, m.size, m.rot)) return false;     // a ring inside a big item: the item is moved
    const s = this.ed.pickSelection(ev), other = s?.kind === 'item' && s.uid && !this.selected.includes(s.uid) ? this.member(s.uid) : null;
    return !other || other.size[0] * other.size[1] >= m.size[0] * m.size[1];
  }

  /** What a press here is on: a door or window before an item lying over it (plan). */
  protected pressed(ev: PointerEvent): Selection | null { return this.openingPick(ev) ?? this.ed.pickSelection(ev); }

  /** A press on the lift handle (3D) or the ring round the selected furniture. */
  protected pressHandle(ev: PointerEvent): boolean {
    this.input?.close();
    this.moveCtx = null;
    this.axis = null;
    if (this.lift && this.vp.mode !== 'plan' && this.selected.length === 1) {
      const [x,y] = this.vp.toScreen(this.lift.at);
      const rect = this.vp.el.getBoundingClientRect();
      if (Math.hypot(ev.clientX - rect.left - x, ev.clientY - rect.top - y) <= (big(ev) ? 20 : 11)) {
        const m = this.member(this.selected[0]);
        if (!m) return false;
        this.drag0 = { mode: 'lift', members: [m], lift: this.lift, start: ev.clientY, by: 0 };
        return true;
      }
    }
    if (this.onRing(ev)) {
      const members = this.membersOf(this.free(this.selected));
      if (!members.length) return false;
      const pivot = members[0].at, p = this.vp.floorPoint(ev, this.fz)!;
      this.drag0 = { mode: 'turn', members, pivot, a0: Math.atan2(p[1] - pivot[1], p[0] - pivot[0]), z: this.fz, deg: 0 };
      return true;
    }
    return false;
  }

  down(ev: PointerEvent): boolean {
    const sel = this.pressed(ev);
    if (sel && isMixed(this.ed) && this.ed.selected.some((s) => refOf(s) === refOf(sel) || (sel.kind === 'opening' && refOf(s) === sel.wall))) return this.group.begin(ev);
    if (sel?.kind === 'opening' && sel.wall && sel.index !== undefined && this.walls.some((w) => w.src === sel.wall)) {
      // a door or window: it slides along its wall
      this.ed.select(sel);
      return this.slider.begin(sel.wall, sel.index, ev);
    }
    if (!sel || sel.kind !== 'item' || !sel.uid) return false;
    let uids = this.selected;
    if (!uids.includes(sel.uid)) this.selectItems([sel.uid]);
    else if (uids[0] !== sel.uid) this.selectItems([sel.uid, ...uids.filter((u) => u !== sel.uid)]);      // grab the clicked one: it leads the snapping
    uids = this.selected;
    // a locked item can be selected, never dragged: the drag is the camera's
    if (this.ed.states.isLocked(sel.path)) return false;
    this.held = uids.length;
    uids = uids.filter((u) => !this.ed.states.isLocked(this.ed.doc!.findItem(u)!.path));
    this.held -= uids.length;
    const members = this.membersOf(uids);
    if (!members.length) return false;
    // the plane through the grabbed point: no jump on raised things (3D)
    const outdoor = this.outdoor(sel.uid);
    let z = outdoor ? (this.ed.house?.site.grade ?? 0) : this.fz;
    if (!this.vp.drafting) {
      const hit = this.vp.pick(ev);
      if (hit && (hit.extras.uid === sel.uid || String(hit.extras.uid).startsWith(sel.uid + '/'))) z = hit.point[2];
    }
    const terrain = outdoor && this.vp.mode !== 'plan' && !!this.ed.house?.site.terrain;
    const p = terrain ? this.vp.sitePoint(ev, this.ed.house?.site) : this.vp.floorPoint(ev, z);
    if (!p) return false;
    const lead = members[0];
    this.drag0 = { mode: 'move', members, grab: [lead.at[0] - p[0], lead.at[1] - p[1]], z, terrain, to: lead.at, copy: ev.ctrlKey || ev.metaKey, snap: null };
    return true;
  }

  drag(ev: PointerEvent): void {
    if (this.slider.slide) return this.slider.move(ev, this.tol(10));
    if (this.group.active) return this.group.move(ev);
    const d = this.drag0;
    if (!d) return;
    this.lastEv = ev;
    this.ov.track(ev);
    if (d.mode === 'lift') {
      const [x,y,z] = d.lift.at;
      const pixels = this.vp.toScreen([x,y,z])[1] - this.vp.toScreen([x,y,z+1])[1];
      const unit = Math.abs(pixels) < 5 ? this.vp.metresPerPixel() : 1 / pixels;
      const dz = (d.start - ev.clientY) * unit;
      const step = ev.altKey ? 0 : this.ed.gridStep;
      d.by = r3(step ? Math.round(dz / step) * step : dz);
      for (const part of d.members[0].objs) part.o.position.z = part.z + d.by;
      this.drawLift(d.lift, d.by);
      this.ed.drawSelection();
      this.vp.requestRender();
      return;
    }
    this.ov.clear('mv-lift');
    if (d.mode === 'turn') return this.dragTurn(d, ev);
    const p = d.terrain ? this.vp.sitePoint(ev, this.ed.house?.site) : this.vp.floorPoint(ev, d.z);
    if (!p) return;
    const lead = d.members[0];
    let at: P = [p[0] + d.grab[0], p[1] + d.grab[1]];
    d.snap = null;
    if (!ev.altKey) {
      const ids = d.members.map((m) => m.uid);
      // what a rule drags along is not snapped to where it stands now
      this.moveCtx ??= this.outdoor(lead.uid) ? buildSnapContext({ grid: this.ed.gridStep }) : this.itemContext([...ids, ...tiedTo(this.ed.raw, ids)]);
      d.snap = snapFootprint({ id: lead.uid, at, size: lead.size, rot: lead.rot }, this.moveCtx, { tolerance: this.tol(12), exclude: ids });
      at = d.snap.at;
    }
    const free: P = [p[0] + d.grab[0], p[1] + d.grab[1]];
    const axis = this.axis ?? (ev.shiftKey ? (onAxis(lead.at, free)[1] === lead.at[1] ? 'x' : 'y') : null);
    if (axis === 'x') { at[1] = lead.at[1]; if (d.snap) d.snap.y = undefined; }
    if (axis === 'y') { at[0] = lead.at[0]; if (d.snap) d.snap.x = undefined; }
    const layer = guideLayer(this.ed), guides = ev.altKey ? [] : layer.shown();
    const g = !guides.length ? null : footprintToGuides({ id: lead.uid, at: axis === 'x' ? [free[0], lead.at[1]] : axis === 'y' ? [lead.at[0], free[1]] : free, size: lead.size, rot: lead.rot },
      { at, x: d.snap?.x, y: d.snap?.y }, guides, { tolerance: this.tolAt(at), axis });     // construction guides (#376)
    if (g) { at = g.at; d.snap = g; }
    layer.highlight(g?.guides.map((x) => x.id) ?? []);
    this.ov.set('mv-on-guide', g && this.guideMarks(g.guides.map((x) => x.at)));
    d.to = [r3(at[0]), r3(at[1])];
    d.copy = ev.ctrlKey || ev.metaKey;
    this.previewMove(d.members, [d.to[0] - lead.at[0], d.to[1] - lead.at[1]], d.copy);
    if (d.copy) this.follows.clear();
    else this.follows.show(this.moveCommands(d.members, [d.to[0] - lead.at[0], d.to[1] - lead.at[1]]));
    this.showGuides(d.snap);
    this.showClearances({ id: lead.uid, at: d.to, size: lead.size, rot: lead.rot }, d.z);
    const dx = d.to[0] - lead.at[0], dy = d.to[1] - lead.at[1];
    this.ov.tag('mv-pos', `${d.copy ? t('copy · ') : ''}${displayUnits() === 'm' ? `${d.to[0].toFixed(2)}, ${d.to[1].toFixed(2)}` : `${showLength(d.to[0])}, ${showLength(d.to[1])}`} · ${lengthsIn(t('moved {d} m', { d: Math.hypot(dx, dy).toFixed(2) }), [Math.hypot(dx, dy)])}`, [d.to[0], d.to[1], d.z + 0.3], 'plain');
  }

  private dragTurn(d: Extract<Drag, { mode: 'turn' }>, ev: PointerEvent): void {
    const p = this.vp.floorPoint(ev, d.z);
    if (!p) return;
    const deg = ((Math.atan2(p[1] - d.pivot[1], p[0] - d.pivot[0]) - d.a0) * 180) / Math.PI;
    this.updateTurn(d, deg, ev.altKey);
  }

  beginTwist(uid: string): boolean {
    const d = this.drag0;
    if (d?.mode !== 'move' || d.members[0].uid !== uid) return false;
    this.drag0 = { mode: 'turn', members: d.members, pivot: d.members[0].at, a0: 0, z: this.fz, deg: 0 };
    return true;
  }

  twist(degrees: number): void {
    if (this.drag0?.mode === 'turn') this.updateTurn(this.drag0, degrees, false);
  }

  private updateTurn(d: Extract<Drag, { mode: 'turn' }>, deg: number, free: boolean): void {
    deg = ((deg + 540) % 360) - 180;
    const quarter = d.members.some((m) => m.rect);
    deg = quarter ? Math.round(deg / 90) * 90 : snapTurn(deg, free);
    d.deg = Math.round(deg * 10) / 10 + 0;
    this.previewTurn(d.members, d.pivot, d.deg);
    if (d.deg === 0) this.follows.clear();
    else this.follows.show(this.turnCommands(d.members, d.pivot, d.deg));
    const lead = d.members[0];
    this.drawRing(lead, d.z, true);
    this.ov.tag('mv-angle', `${d.deg > 0 ? '+' : ''}${d.deg}° · ${r3(((lead.rot + d.deg + 540) % 360) - 180)}°`, [d.pivot[0], d.pivot[1] + this.ringOf(lead).R + 0.2, d.z + 0.05], 'plain');
    this.showClearances({ id: lead.uid, at: lead.at, size: lead.size, rot: lead.rot + d.deg }, d.z);
  }

  up(ev: PointerEvent, moved: boolean): void {
    if (this.slider.slide) { this.slider.end(moved); this.showIdle(); return; }
    if (this.group.active) { this.group.end(moved); if (!moved) this.click(ev); return; }
    const d = this.drag0;
    if (!d) return;
    if (!moved) {
      this.restorePreview();
      if (d.mode !== 'lift') this.click(ev); else this.showIdle();
      return;
    }
    let cmds: EditCommand[] = [];
    if (d.mode === 'lift') {
      if (moved && d.by) cmds = [{ op: 'setBase', id: d.members[0].uid, z: r3(d.lift.base + d.by) }];
    } else if (d.mode === 'turn') {
      if (moved && d.deg !== 0) cmds = this.turnCommands(d.members, d.pivot, d.deg);
    } else if (moved) {
      const by: P = [r3(d.to[0] - d.members[0].at[0]), r3(d.to[1] - d.members[0].at[1])];
      if (Math.hypot(...by) >= 1e-4 || d.copy) cmds = d.copy ? this.copyCommands(d.members.filter((m) => !m.carried).map((m) => m.uid), by) : this.moveCommands(d.members, by);
    }
    const changes = cmds.length ? this.commitRefs(cmds, d.mode === 'move' && d.copy ? 'copy' : 'move') : null;
    this.restorePreview();
    if (changes && this.held && d.mode === 'move' && !d.copy) this.ed.toast(t('{held} locked, left in place', { held: this.held }));
    if (changes && d.mode === 'move' && d.copy) this.selectCopies(changes);
    this.showIdle();
  }

  cancel(): void {
    this.slider.cancel();
    this.group.cancel();
    if (this.drag0) this.restorePreview();
    this.ov.clear('mv-');
    this.showIdle();
  }

  /** #95: a door or window under the plan pointer is taken before an item lying over it (Move picks items first). */
  private openingPick(ev: PointerEvent) {
    if (!this.vp.drafting) return null;
    const hit = this.ed.planPick(ev, { only: ['openings'] });
    return hit ? this.ed.selectionFromPlan(hit) : null;
  }

  /** Would a drag from here move something? (the cursor) */
  protected canGrab(_ev: PointerEvent): boolean { return false; }

  hover(ev: PointerEvent): void {
    this.lastEv = ev;
    const on = this.onRing(ev);
    const uid = this.selected[0];
    const m = uid && !isMixed(this.ed) && !this.outdoor(uid) ? this.member(uid) : null;
    if (m) this.drawRing(m, this.fz, on);
    const op = !on && this.openingPick(ev);
    this.vp.el.style.cursor = on ? 'grab' : op && this.walls.some((w) => w.src === op.wall) ? 'ew-resize' : this.canGrab(ev) ? 'move' : '';
  }

  // --- keys ----------------------------------------------------------------------------------

  key(e: KeyboardEvent): boolean {
    const axis = e.key.toLowerCase();
    if (this.group.active) {
      if (axis !== 'x' && axis !== 'y') return false;
      if (!e.repeat) this.group.axis = this.group.axis === axis ? null : axis;
      return true;
    }
    const mixed = isMixed(this.ed);
    if (mixed && !e.key.startsWith('Arrow')) return false;
    const uids = this.selected;
    if (this.drag0?.mode === 'move' && (axis === 'x' || axis === 'y')) {
      if (!e.repeat) this.axis = this.axis === axis ? null : axis;
      return true;
    }
    if (this.drag0) return false;
    if (!uids.length && !mixed) return e.key.startsWith('Arrow') && this.nudgeOther(e);
    // the digits 1-3 are views: Enter opens the field, 0 and . start a distance at once
    if (uids.length && !mixed && (e.key === 'Enter' || e.key === '0' || e.key === '.')) {
      this.openInput(e.key === 'Enter' ? '' : e.key);
      return true;
    }
    if (e.key.startsWith('Arrow')) {
      const by = this.arrow(e);
      if (!by) return false;
      if (mixed) moveSelection(this.ed, by); else this.moveBy(uids, by);
      return true;
    }
    if (e.key.toLowerCase() === 'r' && (uids.length > 1 || standingOn(this.ed.raw, uids).length)) {
      this.turnSelected(e.shiftKey ? -90 : 90);
      return true;
    }
    return false;
  }

  /** Turn the selected furniture, and what stands on it, about the leading one (R, the context menu). */
  turnSelected(deg: number): void {
    const cmds = this.turnedCommands(deg);
    if (cmds.length) this.commitRefs(cmds, 'move');
  }
  /** What turnSelected() does, for the menus to preview too (#340). */
  turnedCommands(deg: number): EditCommand[] {
    const ms = this.membersOf(this.free(this.selected));
    return ms.length ? this.turnCommands(ms, ms[0].at, deg) : [];
  }

  /** Delete the selected furniture; one with an HA entity asks for a second press. */
  deleteItems(): void {
      const cmds = this.deletedCommands();
      if (cmds.length && this.commitRefs(cmds, 'delete')) { const left = this.ed.selected.filter((s) => this.ed.states.isLocked(s.path)); this.ed.select(left[0] ?? null, left.slice(1)); }
  }
  /** What deleteItems() does; a linked item is refused until it is asked for again. */
  deletedCommands(): EditCommand[] {
    const uids = this.free(this.selected), pairs = lampPairs(this.ed.raw);
    for (const id of [...uids]) { const light = pairs.get(id)?.lampId; if (light && !uids.includes(light)) uids.push(light); }      // no light left where a lamp was (#493)
    // Delete back-to-front so removing duplicate names cannot renumber a later target.
    const indices = new Map(uids.map(id => [id, Number(this.ed.doc?.findItem(id)?.path.at(-1))]));
    uids.sort((a,b) => indices.get(b)! - indices.get(a)!);
    return uids.map((id) => ({ op: 'item.delete' as const, id }));
  }

  /** One arrow press on the ground: a snap step (Shift: ten, Alt: 1 cm), along the axis nearest the key on the screen. */
  private arrow(e: KeyboardEvent): P | null {
    const v = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, P>)[e.key];
    if (!v) return null;
    const step = (e.altKey ? 0.01 : this.ed.gridStep || 0.05) * (e.shiftKey ? 10 : 1);
    const { right, up } = this.vp.groundAxes();
    const g: P = [right[0] * v[0] + up[0] * v[1], right[1] * v[0] + up[1] * v[1]];
    const ax: P = Math.abs(g[0]) >= Math.abs(g[1]) ? [Math.sign(g[0]), 0] : [0, Math.sign(g[1])];
    return [r3(ax[0] * step), r3(ax[1] * step)];
  }

  /** Arrows on one selected thing that is not furniture. A room's outline alone does not move (#214). */
  private nudgeOther(e: KeyboardEvent): boolean {
    const s = this.ed.selection, by = this.arrow(e);
    if (!s || !by || !['wall', 'opening', 'stair', 'void', 'entry'].includes(s.kind)) return false;
    if (this.ed.states.isLocked(s.path)) { this.ed.toast(t('This is locked. Unlock it to change it.')); return true; }
    if (s.kind === 'entry') {
      if (s.path[0] === 'site' || !/^[^.\s]+\.\w+\[\d+\]$/.test(s.src ?? '')) return false;     // a planting is painted, not nudged
      return moveSelection(this.ed, by), true;
    }
    if (s.kind === 'stair' || s.kind === 'void') return moveSelection(this.ed, by), true;
    const w = this.walls.find((x) => x.src === (s.kind === 'wall' ? s.src : s.wall));
    if (!w) return false;
    if (s.kind === 'wall') { if (this.commit([{ op: 'wall.move', wall: w.src, by }])) this.ed.select(this.ed.selectionFrom({ src: w.src })); return true; }
    const u = wallFrame(w, +(this.ed.doc!.get([...s.path, 'offset']) as number ?? 0)).u, along = by[0] * u[0] + by[1] * u[1];
    if (Math.abs(along) > 1e-3 && this.commit([{ op: 'opening.move', opening: `${w.src}.openings[${s.index}]`, by: r3(along) }])) this.ed.select(this.ed.openingSel(w.src, s.index!));
    return true;
  }

  private openInput(seed: string): void {
    if (!this.input) {
      this.input = new FloatInput(this.vp.el, t('to a wall: 0.5 · 50 cm w'), {
        input: (t) => this.previewTyped(t),
        enter: (t) => this.enterTyped(t),
        close: () => { this.ov.clear('mv-typed'); this.follows.clear(); this.showIdle(); },
      }, 'move-input');
    }
    this.input.open(seed, this.lastEv);
  }

  private typedTarget(text: string): { by: P; side: string } | { error: string } | null {
    const lead = this.selected[0] && this.member(this.selected[0]);
    if (!lead || !text.trim()) return null;
    const want = parseClearance(text);
    if ('error' in want) return want;
    const r = clearanceMove({ id: lead.uid, at: lead.at, size: lead.size, rot: lead.rot }, this.walls, want);
    if ('error' in r) return r;
    return { by: [r3(r.at[0] - lead.at[0]), r3(r.at[1] - lead.at[1])], side: r.side };
  }

  private previewTyped(text: string): void {
    const t = this.typedTarget(text);
    this.input?.error(t && 'error' in t ? t.error : null);
    this.ov.clear('mv-typed');
    const lead = this.selected[0] && this.member(this.selected[0]);
    if (!lead || !t || 'error' in t) return this.follows.clear();
    this.follows.show(this.moveCommands(this.membersOf(this.selected), t.by));
    for (const m of this.selected.map((u) => this.member(u))) {
      if (!m) continue;
      const fp = footprintCorners({ id: m.uid, at: [m.at[0] + t.by[0], m.at[1] + t.by[1]], size: m.size, rot: m.rot });
      this.ov.set('mv-typed-' + m.uid, polyline(fp.map((q) => this.at3(q, 0.04)), DRAW, true));
    }
    this.showClearances({ id: lead.uid, at: [lead.at[0] + t.by[0], lead.at[1] + t.by[1]], size: lead.size, rot: lead.rot }, this.fz);
  }

  private enterTyped(text: string): boolean {
    const t = this.typedTarget(text);
    if (!t) return false;
    if ('error' in t) { this.input?.error(t.error); return false; }
    this.moveBy(this.selected, t.by);
    this.input?.close();
    return true;
  }

  // --- commands --------------------------------------------------------------------------------

  private moveBy(uids: string[], by: P): void {
    const cmds = this.moveCommands(this.membersOf(this.free(uids)), by);
    if (cmds.length && Math.hypot(...by) >= 1e-4) this.commitRefs(cmds, 'move');
  }

  private moveCommands(ms: Member[], by: P): EditCommand[] {
    const moves = ms.map((m) => ({ op: 'move' as const, id: m.uid, at: [r3(m.at[0] + by[0]), r3(m.at[1] + by[1])] as [number, number] }));
    return [...moves, ...restCommands(this.ed.raw, moves) as unknown as EditCommand[]];      // a lamp dragged onto a table stands on it
  }

  private turnCommands(ms: Member[], pivot: P, deg: number): EditCommand[] {
    const out: EditCommand[] = [];
    for (const m of ms) {
      if (m !== ms[0]) {
        const at = rotate(m.at, pivot, deg);
        out.push({ op: 'move', id: m.uid, at: [r3(at[0]), r3(at[1])] });
      }
      if (!m.carried || this.ed.doc?.findItem(m.uid)?.path[2] !== 'lamps') out.push({ op: 'turn', id: m.uid, deg });     // a lamp looks the same from every side
    }
    return out;
  }

  private copyCommands(uids: string[], by: P, dropRefs = false): EditCommand[] {
    return uids.map((id) => ({ op: 'item.copy' as const, id, by, ...(dropRefs ? { drop_refs: true } : {}) }));
  }

  /** Commit; a delete or copy refused for an HA entity is explained, and the same again within
   *  10 s drops the entity (from the copy, or with the item). */
  private commitRefs(cmds: EditCommand[], what: 'move' | 'copy' | 'delete'): Record<string, any>[] | null {
    if (what === 'move') return this.commit(cmds);
    const key = what + this.ed.revision + JSON.stringify(cmds.map((c) => (c as any).id));
    const again = this.pending && this.pending.key === key && Date.now() < this.pending.until;
    this.pending = null;
    const batch = again ? cmds.map((c) => ({ ...c, drop_refs: true })) as EditCommand[] : cmds;
    const changes = this.commit(batch);
    if (!changes && !again && /drop_refs/.test(this.refusal)) {
      const ents = this.refusal.match(/[a-z_]+\.[\w-]+/g) ?? [];
      this.pending = { key, until: Date.now() + 10000 };
      this.ov.note(what === 'copy'
        ? t('{what} is linked to this item: {mod}-drag again to copy it without the link.', { mod: written('Mod'), what: ents.join(', ') || t('an HA entity') })
        : t('{what} is linked to this item: press Delete again to delete it and drop the link.', { what: ents.join(', ') || t('an HA entity') }), 'warning', 10000);
    }
    return changes;
  }

  private selectCopies(changes: Record<string, any>[]): void {
    const ids = changes.filter((c) => c.op === 'item.copy').map((c) => String(c.id));
    if (!ids.length) return;
    this.selectItems(ids);
  }

  // --- previews ------------------------------------------------------------------------------

  private previewMove(ms: Member[], by: P, copy: boolean): void {
    if (copy && ms.some((m) => m.carried)) { this.previewMove(ms.filter((m) => m.carried), [0, 0], false); ms = ms.filter((m) => !m.carried); }
    const site = this.ed.house?.site;
    const grid = this.vp.mode !== 'plan' && site?.terrain && solveTerrain(site);
    for (const m of ms) {
      const ground = this.outdoor(m.uid) ? grid : null;
      const at: P = [m.at[0] + by[0], m.at[1] + by[1]];
      const fp = footprintCorners({ id: m.uid, at, size: m.size, rot: m.rot });
      this.ov.set('mv-fp-' + m.uid, polyline(fp.map((q): [number, number, number] => ground ? [q[0], q[1], groundAt(ground, q[0], q[1]) + 0.04] : this.at3(q, 0.04)), copy ? OK : ACCENT, true));
      if (copy) { this.vp.moveSymbol(m.uid, 0, 0); for (const { o, x, y, z } of m.objs) o.position.set(x, y, z); continue; }
      this.vp.moveSymbol(m.uid, by[0], by[1]);
      const rise = ground ? groundAt(ground, ...at) - groundAt(ground, ...m.at) : 0;
      for (const { o, x, y, z } of m.objs) o.position.set(x + by[0], y + by[1], z + rise);
    }
    this.ed.drawSelection();
    this.vp.requestRender();
    if (!copy) sizeLabels(this.ed).pose(ms.map((m) => [m.uid, { at: [m.at[0] + by[0], m.at[1] + by[1]], rot: m.rot }]));
    else sizeLabels(this.ed).pose([]);
    this.clash(ms, (m) => [m.at[0] + by[0], m.at[1] + by[1]], 0);
  }

  private previewTurn(ms: Member[], pivot: P, deg: number): void {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rad(deg));
    for (const m of ms) {
      const at = rotate(m.at, pivot, deg);
      const fp = footprintCorners({ id: m.uid, at, size: m.size, rot: m.rot + deg });
      this.ov.set('mv-fp-' + m.uid, polyline(fp.map((p) => this.at3(p, 0.04)), ACCENT, true));
      for (const { o, x, y, z, q: q0 } of m.objs) {
        const p = rotate([x, y], pivot, deg);
        o.position.set(p[0], p[1], z);
        o.quaternion.copy(q0).premultiply(q);
      }
    }
    this.ed.drawSelection();
    this.vp.requestRender();
    sizeLabels(this.ed).pose(ms.map((m) => [m.uid, { at: rotate(m.at, pivot, deg) as P, rot: m.rot + deg }]));
    this.clash(ms, (m) => rotate(m.at, pivot, deg) as P, deg);
  }

  /** Say when the dragged furniture is in a wall (#361). */
  private clash(ms: Member[], at: (m: Member) => P, deg: number): void {
    wallClash(this.ed).moved(ms.filter((m) => !this.outdoor(m.uid)).map((m) => ({ id: m.uid, ring: footprintCorners({ id: m.uid, at: at(m), size: m.size, rot: m.rot + deg }) as P[] })));
  }

  private restorePreview(): void {
    guideLayer(this.ed).highlight([]);
    wallClash(this.ed).moved([]);
    for (const m of this.drag0?.members ?? []) {
      this.vp.moveSymbol(m.uid, 0, 0);
      for (const { o, x, y, z, q } of m.objs) { o.position.set(x, y, z); o.quaternion.copy(q); }
    }
    this.drag0 = null;
    sizeLabels(this.ed).pose([]);
    this.follows.clear();
    this.ov.clear('mv-');
    this.ed.drawSelection();
    this.vp.requestRender();
  }

  private drawLift(lift: Lift, by: number): void {
    const [x,y,z] = lift.at;
    const knob: [number, number, number] = [x,y,z+by];
    this.ov.set('mv-lift-line', polyline([[x,y,z+by-0.35], knob], '#1868bb'));
    this.ov.set('mv-lift-knob', marker(knob, '#1868bb', this.vp.metresPerPixel() * 7));
    this.ov.tag('mv-lift-base', 'Z ' + showLength(lift.base + by, (m) => r3(m) + ' m'), knob);
  }

  private drawRing(m: Member, z: number, hot: boolean): void {
    const { c, R } = this.ringOf(m);
    this.ringDrawn = { m, z, hot, R };
    const pts: [number, number, number][] = [];
    for (let i = 0; i < 64; i++) pts.push([c[0] + R * Math.cos((i / 64) * 2 * Math.PI), c[1] + R * Math.sin((i / 64) * 2 * Math.PI), z + 0.03]);
    this.ov.set('mv-ring', polyline(pts, hot ? ACCENT : DRAW, true));
    const a = rad(m.rot + 45);
    this.ov.set('mv-knob', marker([c[0] + R * Math.cos(a), c[1] + R * Math.sin(a), z + 0.03], hot ? ACCENT : DRAW, Math.max(0.04, this.tol(5))));
  }

  private guideMarks(at: P[]): THREE.Group {
    const marks = new THREE.Group();
    for (const p of at) marks.add(marker(this.at3(p, 0.05), ACCENT, 5 * this.vp.metresPerPixel()));
    return marks;
  }

  private showGuides(s: FootprintSnap | null): void {
    this.ov.clear('mv-guide');
    for (const [k, a] of [['x', s?.x], ['y', s?.y]] as const) {
      if (!a || (k === 'y' && s?.x === a)) continue;
      this.ov.set('mv-guide-' + k, marker(this.at3(a.cand.point, 0.05), '#e040fb', Math.max(0.03, this.tol(4))));
    }
  }

  /** The distance to the nearest wall on each side of the item (as lines with their length). */
  private showClearances(it: SnapItem, z: number): void {
    this.ov.clear('mv-gap');
    if (this.outdoor(it.id)) return;
    for (const c of wallClearances(it, this.walls)) {
      this.ov.set('mv-gap-' + c.side, polyline([[c.from[0], c.from[1], z + 0.05], [c.to[0], c.to[1], z + 0.05]], '#5f6b73'));
      this.ov.tag('mv-gap-' + c.side, `${showLength(c.d)}`, [(c.from[0] + c.to[0]) / 2, (c.from[1] + c.to[1]) / 2, z + 0.05], 'dim');
    }
  }

  /** With nothing dragged: the ring and the clearances. */
  private showIdle(): void {
    if (!this.active || this.drag0) return;
    if (this.repeatButton) this.repeatButton.hidden = !this.repeatSource();
    this.ov.clear('mv-');
    this.lift = null;
    const ms = isMixed(this.ed) ? [] : this.selected.map((u) => this.member(u)).filter((m): m is Member => !!m);
    if (!ms.length) return;
    const lead = ms[0];
    if (ms.length === 1 && this.vp.mode !== 'plan' && this.ed.selection && this.ed.doc) {
      const e = elevation(this.ed.doc, this.ed.selection.path, this.ed.house?.site);
      if (e?.worldTop != null) {
        this.lift = { at: [lead.at[0], lead.at[1], e.worldTop + 0.35], base: e.base };
        this.drawLift(this.lift, 0);
      }
    }
    if (this.outdoor(lead.uid)) return;
    this.drawRing(lead, this.fz, false);
    this.showClearances({ id: lead.uid, at: lead.at, size: lead.size, rot: lead.rot }, this.fz);
  }
}
