// Sliding a door, window or opening along its wall (#49), shared by the Select and Openings
// tools: the press on an opening takes the drag (the camera stays put), the pointer's ray is followed
// over the wall's line (in 3D where the pointer is on the wall, not on the floor behind it), the
// ghost shows with the free wall either side and its distances from both ends, and the release
// commits one opening.move (one undo step). Also the ghost and its spans for the Openings tool.
import { lengthsIn, showLength } from '../core/display-units.ts';
import type { Editor } from './editor.ts';
import type { EditCommand } from './commands.ts';
import { floorSetting, floorWalls } from './edits.ts';
import { DRAW, polyline, prismEdges } from './overlay.ts';
import { wallFrame, wallLength, wallShape, dist, type P, type WallLine } from './snap.ts';
import { alongWallFromRay, slideCentre } from './tool-logic.ts';
import { ERROR, toolOverlay, type ToolOverlay } from './tool-overlay.ts';
import { offsetsOf, openingHost, settleOffset, type OpeningHost, type OpeningValidation } from '../geom/openings.ts';
import type { House } from '../core/spec.ts';
import { followersOf } from './follow-preview.ts';
import { guideLayer } from './guide-layer.ts';
import { alongWall as crossesAt } from './guides.ts';
import { t } from './i18n.ts';

export type OpeningKind = 'window' | 'door' | 'open';
interface Slide { src: string; j: number; ops: number; grab: number; centre: number; start: number; width: number; kind: OpeningKind; mid: number }

/** The ghost, spans and slide of openings on the viewed floor, for one tool. */
export class OpeningSlider {
  slide: Slide | null = null;
  private hosts: { house: House | null; map: Map<string, OpeningHost | null> } = { house: null, map: new Map() };

  constructor(private ed: Editor, private commit: (cmds: EditCommand[]) => Record<string, any>[] | null) {}

  private get vp() { return this.ed.vp; }
  get ov(): ToolOverlay { return toolOverlay(this.ed.vp); }
  private get fz(): number { return this.vp.floorZ(); }
  private at3(p: P, dz = 0.02): [number, number, number] { return [p[0], p[1], this.fz + dz]; }
  get walls(): WallLine[] { return floorWalls(this.ed.raw, this.vp.floor); }

  widthFor(kind: OpeningKind): number {
    const raw = this.ed.raw, fi = this.vp.floor;
    return kind === 'door' ? floorSetting(raw, fi, 'door_width', 0.9) : kind === 'open' ? 1.0 : floorSetting(raw, fi, 'window_width', 1.2);
  }

  /** Sill and head of an opening (floor heights for what the file leaves out). */
  heights(kind: OpeningKind, o: any = {}): { sill: number; head: number } {
    const f = this.ed.house?.floors[this.vp.floor];
    const sill = kind === 'window' ? +(o.sill ?? f?.sill ?? 0.9) : 0;
    const head = +(o.head ?? (kind === 'door' ? (f?.door_height ?? 2.1) : (f?.head ?? 2.1)));
    return { sill, head };
  }

  /** The host of a wall on the viewed floor, from the normalized house (cached per build). */
  host(src: string): OpeningHost | null {
    const house = this.ed.house ?? null;
    if (this.hosts.house !== house) this.hosts = { house, map: new Map() };
    if (!this.hosts.map.has(src)) {
      const f = house?.floors[this.vp.floor];
      const i = f ? f.walls.findIndex((w) => w.src === src) : -1;
      this.hosts.map.set(src, f && i >= 0 ? openingHost(f.walls, i, f) : null);
    }
    return this.hosts.map.get(src)!;
  }

  /** The index in the host's ops (sorted) of the house file's opening j. */
  opsIndex(src: string, j: number): number {
    const h = this.host(src);
    if (!h) return -1;
    const o = (this.ed.doc!.get([...this.ed.doc!.pathOf(src), 'openings', j]) as any) ?? {};
    const off = +(o.offset ?? 0);
    let best = -1, bd = Infinity;
    h.wall.ops.forEach((op, k) => { const d = Math.abs(offsetsOf(h.frame, op).fromStart - off); if (d < bd) { bd = d; best = k; } });
    return bd < 0.01 ? best : -1;
  }

  clear(): void {
    this.ov.clear('op');
    this.ov.note(null);
    guideLayer(this.ed).highlight([]);
    this.restoreSelectionDims();
  }

  private dimsHidden = false;
  /** #65: the plan's own dimensions of the selected opening describe its old place: hide them while it slides. */
  hideSelectionDims(): void {
    if (this.dimsHidden) return;
    this.dimsHidden = true;
    this.ed.overlay.set('dims', null);
    this.ed.overlay.clearLabels('dim:');
  }
  private restoreSelectionDims(): void {
    if (!this.dimsHidden) return;
    this.dimsHidden = false;
    this.ed.emit('selection');   // main.ts draws them again
  }

  /** Ghost, free spans either side (with dimension lines) and the distances from both ends of an
   *  opening centred `centre` m along wall w; its validation. `side`: the face the pointer is on
   *  (+1 left, -1 right): a door's swing shows there. */
  preview(w: WallLine, centre: number, width: number, kind: OpeningKind, ignore?: number, side = 0, o: any = {}, guide: string | null = null): OpeningValidation | null {
    guideLayer(this.ed).highlight(guide ? [guide] : []);
    const h = this.host(w.src);
    const off = centre - width / 2;
    const { sill, head } = this.heights(kind, o);
    const v = h ? h.check({ kind, width, at: { centre } }, ignore !== undefined && ignore >= 0 ? ignore : undefined) : null;
    const ok = !v || v.ok;
    const col = ok ? DRAW : ERROR;
    this.ov.set('op-ghost', prismEdges(wallShape(w, w.thickness + 0.06, off, off + width), this.fz + sill, this.fz + head, col));
    const L = wallLength(w), along = (t: number, out = 0): P => wallFrame(w, t, out).p;
    // a door's leaf swung open on the face the pointer is on
    if (kind === 'door' && side) {
      const k = side > 0 ? 1 : -1, r = width, hinge = along(off, (k * w.thickness) / 2), [ux, uy] = wallFrame(w, off + width / 2).u;
      const pts: [number, number, number][] = [];
      for (let i = 0; i <= 12; i++) {
        const a = (i / 12) * (Math.PI / 2);
        pts.push([hinge[0] + ux * r * Math.cos(a) - uy * k * r * Math.sin(a), hinge[1] + uy * r * Math.cos(a) + ux * k * r * Math.sin(a), this.fz + 0.03]);
      }
      pts.push([hinge[0], hinge[1], this.fz + 0.03]);
      this.ov.set('op-swing', polyline(pts, col));
    } else this.ov.set('op-swing', null);
    // dimension lines along the face: wall start → opening → wall end
    const face = (w.thickness / 2 + 0.12) * (side < 0 ? -1 : 1), dz = 0.05;
    const dim = (t0: number, t1: number): [number, number, number][] => {
      const at = (t: number, out = 0): [number, number, number] => [...along(t, face + out), this.fz + dz];
      const between = w.arc ? Array.from({ length: 15 }, (_, i) => at(t0 + (t1 - t0) * (i + 1) / 16)) : [];
      return [at(t0, -0.08), at(t0, 0.08), at(t0), ...between, at(t1), at(t1, 0.08), at(t1, -0.08)];
    };
    if (v) {
      const { before, after } = v.sides;
      this.ov.set('op-dim-before', before.width > 0.005 ? polyline(dim(before.from, before.to), col) : null);
      this.ov.set('op-dim-after', after.width > 0.005 ? polyline(dim(after.from, after.to), col) : null);
      this.ov.tag('op-before', before.width > 0.005 ? `${showLength(before.width)}` : null, this.at3(along((before.from + before.to) / 2, face), dz), 'dim');
      this.ov.tag('op-after', after.width > 0.005 ? `${showLength(after.width)}` : null, this.at3(along((after.from + after.to) / 2, face), dz), 'dim');
    }
    const centred = Math.abs(centre - L / 2) < 0.0005;
    this.ov.tag('op-at', lengthsIn(t('{a} m from the start · {b} m from the end', { a: off.toFixed(2), b: (L - off - width).toFixed(2) }), [off, L - off - width]) + (centred ? t(' · centred') : '') + (guide ? t(' · on a guide') : ''), this.at3(along(centre), head + 0.2), ok ? 'plain' : 'error');
    const errors = v?.issues.filter((i) => i.severity === 'error') ?? [];
    const warnings = v?.issues.filter((i) => i.severity === 'warning') ?? [];
    this.ov.note(errors.length ? errors.map((i) => i.message).join('; ') : warnings.length ? warnings.map((i) => i.message).join('; ') : null, errors.length ? 'error' : 'warning');
    return v;
  }

  /** How far along wall w the pointer is: in the plan straight down; in 3D where its ray passes over
   *  the wall's line between the heights z0 and z1 above the floor (on the wall, not behind it). */
  alongWall(ev: { clientX: number; clientY: number }, w: WallLine, z0 = 0.3, z1 = 1.8): number | null {
    const lo = this.vp.floorPoint(ev, this.fz + z0), hi = this.vp.floorPoint(ev, this.fz + z1);
    if (!lo && !hi) return null;
    return alongWallFromRay((lo ?? hi)!, (hi ?? lo)!, w);
  }

  /** The centre for a pointer `t` along w: the near edge on the grid (unless free), on the wall, and
   *  pulled to the wall's middle within `tol` metres. */
  centreAt(w: WallLine, t: number, width: number, free: boolean, tol = 0): number { return this.settle(w, t, width, free, tol).centre; }

  /** The same, and the construction guide a side or the middle of the opening then stands on (#376): the nearer
   *  of a guide and the wall's middle wins. */
  settle(w: WallLine, t: number, width: number, free: boolean, tol = 0): { centre: number; guide: string | null } {
    const L = wallLength(w), h = this.host(w.src), snap = !free && tol > 0;
    const middle = snap && Math.abs(t - L / 2) <= tol && width <= L ? Math.abs(t - L / 2) : Infinity;
    let best: { centre: number; guide: string } | null = null, bd = Math.min(middle, 12 * this.vp.metresPerPixel());
    for (const g of snap ? guideLayer(this.ed).shown() : []) {
      const at = crossesAt(g, w);
      for (const c of at === null ? [] : [at, at - width / 2, at + width / 2]) {
        const off = c - width / 2;
        if (Math.abs(c - t) >= bd - 1e-9 || off < -1e-6 || off + width > L + 1e-6) continue;
        if (h?.solids.length && Math.abs(settleOffset(h.solids, L, off, width) - off) > 1e-6) continue;      // held off by a joining wall
        bd = Math.abs(c - t);
        best = { centre: Math.round(c * 1e6) / 1e6, guide: g.id };
      }
    }
    return best ?? { centre: middle < Infinity ? L / 2 : this.gridCentre(w, t, width, free), guide: null };
  }

  private gridCentre(w: WallLine, t: number, width: number, free: boolean): number {
    const L = wallLength(w);
    const c = slideCentre(L, width, t, free ? 0 : this.ed.gridStep, free);
    // up to the inner face of a joining wall, not the centre line of the joint (#353)
    const h = this.host(w.src);
    if (!h || !h.solids.length) return c;
    return Math.round((settleOffset(h.solids, L, c - width / 2, width) + width / 2) * 1e6) / 1e6;
  }

  // ---- the slide --------------------------------------------------------------------------------

  /** Take a press on opening j of wall src (`t`: where along the wall the press was). */
  begin(src: string, j: number, ev: { clientX: number; clientY: number }): boolean {
    const w = this.walls.find((x) => x.src === src);
    const o = this.ed.doc!.get([...this.ed.doc!.pathOf(src), 'openings', j]) as any;
    if (!w || !o) return false;
    const kind = (o.type ?? 'window') as OpeningKind;
    const width = +(o.width ?? this.widthFor(kind)), start = +(o.offset ?? 0), centre = start + width / 2;
    const { sill, head } = this.heights(kind, o);
    const mid = (sill + head) / 2;
    const t = this.alongWall(ev, w, mid - 0.3, mid + 0.3);
    if (t === null) return false;
    this.slide = { src, j, ops: this.opsIndex(src, j), grab: t - centre, centre, start, width, kind, mid };
    return true;
  }

  /** Follow the pointer; Alt: off the grid. `tol`: the reach of the wall's middle. */
  move(ev: PointerEvent, tol: number): void {
    const s = this.slide;
    if (!s) return;
    this.ov.track(ev);
    this.hideSelectionDims();
    const w = this.walls.find((x) => x.src === s.src);
    const t = w && this.alongWall(ev, w, s.mid - 0.3, s.mid + 0.3);
    if (!w || t === null || t === undefined) return;
    const to = this.settle(w, t - s.grab, s.width, ev.altKey, ev.altKey ? 0 : tol);
    s.centre = to.centre;
    const o = this.ed.doc!.get([...this.ed.doc!.pathOf(s.src), 'openings', s.j]) as any;
    this.preview(w, s.centre, s.width, s.kind, s.ops, 0, o, to.guide);
    this.ed.live([{ op: 'opening.move', opening: `${s.src}.openings[${s.j}]`, centre: +s.centre.toFixed(3) }]);
    // a rule that holds it says so while it is slid, not only on release
    const held = Math.abs(s.centre - (s.start + s.width / 2)) < 0.0005 ? null
      : followersOf(this.ed.raw, [{ op: 'opening.move', opening: `${s.src}.openings[${s.j}]`, centre: +s.centre.toFixed(3) }], this.ed.doc!.free)?.refusal;
    if (held) this.ov.note(held, 'error');
  }

  /** The release: commit the slide when it moved; true when it changed the house. */
  end(moved: boolean): boolean {
    const s = this.slide;
    this.slide = null;
    this.clear();
    if (!s || !moved || Math.abs(s.centre - (s.start + s.width / 2)) < 0.0005) return false;
    const ok = !!this.commit([{ op: 'opening.move', opening: `${s.src}.openings[${s.j}]`, centre: +s.centre.toFixed(3) }]);
    this.ed.select(this.ed.openingSel(s.src, s.j));
    return ok;
  }

  cancel(): void {
    this.slide = null;
    this.clear();
  }
}

/** The opening a press is on: the selection's pick (plan or 3D); null when it is not an opening on the viewed floor. */
export function openingUnder(ed: Editor, ev: { clientX: number; clientY: number }): { src: string; j: number } | null {
  const sel = ed.pickSelection(ev);
  if (sel?.kind !== 'opening' || !sel.wall || sel.index === undefined) return null;
  if (!floorWalls(ed.raw, ed.vp.floor).some((w) => w.src === sel.wall)) return null;
  return { src: sel.wall, j: sel.index };
}
