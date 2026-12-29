// Furniture that a drag puts into a wall (#361): moving a wall, a room, a stair's walls or the furniture itself. Pieces
// that get into a wall by the drag are outlined in red and named while it lasts, and once more after the release;
// nothing is refused. Only when chosen under Design rules (work-hints.ts, #827). What stood in or against a wall before is left out: a wall TV, a built-in cupboard.
import { wallFrame, wallLength, wallShape } from './snap.ts';
import { Group } from 'three';
import { uidKey, uids } from '../core/normalize.ts';
import { itemCorners } from '../core/ops/select.ts';
import { CATALOGUE } from './catalogue.ts';
import type { Editor } from './editor.ts';
import { floorWalls } from './edits.ts';
import { t, tn } from './i18n.ts';
import { polyline } from './overlay.ts';
import { toolOverlay } from './tool-overlay.ts';
import { hintsWhileWorking } from './work-hints.ts';

type P = [number, number];
export interface Piece { id: string; name: string; ring: P[] }

/** Deeper than this counts: furniture set against a wall may overlap it a little. */
const DEEP = 0.02;
const RED = '#c0392b';
const FLAT = new Set(['rug', 'mat']);        // lies under things, also under a wall

/** The furniture and devices of a floor with their outlines, at the size they are drawn. */
export function piecesOf(raw: any, fi: number, hidden: (id: string) => boolean = () => false): Piece[] {
  const f = raw?.floors?.[fi], ids = uids(raw ?? {}), out: Piece[] = [];
  for (const list of ['furniture', 'devices'] as const) (f?.[list] ?? []).forEach((it: any, i: number) => {
    const id = ids.get(uidKey(String(f.id), list, i));
    if (!id || FLAT.has(it?.type) || hidden(id)) return;
    const size = it.size ?? (it.rect || it.r !== undefined ? undefined : CATALOGUE.find((c) => c.type === it.type)?.size);
    const ring = itemCorners(size ? { ...it, size } : it);
    if (ring && ring.length >= 3) out.push({ id, name: String(it.name ?? it.type ?? id), ring: ring as P[] });
  });
  return out;
}

/** The solid parts of a floor's walls in the plan: a doorway or an opening is not one, a window is. */
export function solidWalls(raw: any, fi: number, away: (src: string) => boolean = () => false): P[][] {
  const f = raw?.floors?.[fi], out: P[][] = [];
  for (const w of floorWalls(raw, fi)) {
    const L = wallLength(w);
    if (L < 0.01 || away(w.src)) continue;
    const wall = f.walls[w.index];
    const gaps = (Array.isArray(wall) ? [] : wall.openings ?? []).filter((o: any, j: number) => (o?.type === 'door' || o?.type === 'opening') && !away(`${w.src}.openings[${j}]`))
      .map((o: any): P => [+(o.offset ?? 0), +(o.offset ?? 0) + +(o.width ?? 0.9)]).sort((a: P, b: P) => a[0] - b[0]);
    let from = 0;
    for (const [a, b] of [...gaps, [L, L] as P]) {
      // a curved wall in short straight pieces: the check is for convex outlines
      const n = w.arc ? Math.max(1, Math.ceil((a - from) / 0.3)) : 1, straight = { ...w, arc: undefined };
      if (a - from > 0.01) for (let k = 0; k < n; k++) {
        const s0 = from + (a - from) * k / n, s1 = from + (a - from) * (k + 1) / n;
        out.push(n === 1 && !w.arc ? wallShape(straight, w.thickness, s0, s1).reverse() : [wallFrame(w, s0, w.thickness / 2).p, wallFrame(w, s1, w.thickness / 2).p, wallFrame(w, s1, -w.thickness / 2).p, wallFrame(w, s0, -w.thickness / 2).p]);
      }
      from = Math.max(from, b);
    }
  }
  return out;
}

/** How deep two convex outlines are in each other (the smallest push that parts them), 0 when they are apart. */
export function overlap(a: P[], b: P[]): number {
  let least = Infinity;
  for (const ring of [a, b]) for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!, L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 1e-9) continue;
    const n: P = [-(q[1] - p[1]) / L, (q[0] - p[0]) / L], along = (r: P[]) => { const v = r.map((x) => x[0] * n[0] + x[1] * n[1]); return [Math.min(...v), Math.max(...v)] as P; };
    const [a0, a1] = along(a), [b0, b1] = along(b), d = Math.min(a1, b1) - Math.max(a0, b0);
    if (d <= 0) return 0;
    least = Math.min(least, d);
  }
  return Number.isFinite(least) ? least : 0;
}
const depth = (ring: P[], walls: P[][]): number => walls.reduce((d, w) => Math.max(d, overlap(ring, w)), 0);

/** The pieces that are in a wall now and were not, or are clearly deeper in one than they were. */
export function intoWalls(before: { pieces: Piece[]; walls: P[][] }, after: { pieces: Piece[]; walls: P[][] }): Piece[] {
  const was = new Map(before.pieces.map((p) => [p.id, p.ring]));
  return after.pieces.filter((p) => {
    const now = depth(p.ring, after.walls);
    if (now <= DEEP) return false;
    const old = was.get(p.id);
    return !old || now > depth(old, before.walls) + DEEP;
  });
}

/** The marks on the drawing, shared by every tool of an editor. */
export class WallClash {
  private shown: Piece[] = [];
  private base: { raw: any; fi: number; version: number; pieces: Piece[]; walls: P[][] } | null = null;

  constructor(private ed: Editor) {
    ed.onLive?.add(() => {
      if (!hintsWhileWorking()) return this.show([]);
      const raw = ed.raw;
      let now: any = raw;
      ed.asDrawn(() => { now = ed.raw; });
      if (now === raw || ed.vp.site || ed.vp.roof) return this.show([]);
      const from = this.before();
      this.show(intoWalls(from, { pieces: piecesOf(now, ed.vp.floor, (id) => ed.states.hides(id)), walls: solidWalls(now, ed.vp.floor, (src) => ed.states.out(src)) }));
    });
    // the release: said once more, as the marks go with the drag
    ed.on?.((what) => {
      if (what !== 'doc' || !this.shown.length) return;
      const n = this.shown.length, name = this.shown[0]!.name;
      this.show([]);
      ed.toast(tn(n, '{name} is now in a wall', '{n} things are now in a wall', { name }));
    });
  }

  /** The floor as it is, read once per version of the house. */
  private before() {
    const { ed } = this, raw = ed.raw, fi = ed.vp.floor;
    if (this.base?.raw !== raw || this.base?.fi !== fi || this.base.version !== ed.states.version) this.base = { raw, fi, version: ed.states.version, pieces: piecesOf(raw, fi, (id) => ed.states.hides(id)), walls: solidWalls(raw, fi, (src) => ed.states.out(src)) };
    return this.base!;
  }

  /** Furniture dragged to these outlines (it moves without a trial of the house); none: the drag is over. */
  moved(to: { id: string; ring: P[] }[]): void {
    if (!to.length || !hintsWhileWorking() || this.ed.vp.site || this.ed.vp.roof) return this.show([]);
    const from = this.before(), names = new Map(from.pieces.map((p) => [p.id, p.name]));
    this.show(intoWalls(from, { pieces: to.flatMap((p) => (names.has(p.id) ? [{ ...p, name: names.get(p.id)! }] : [])), walls: from.walls }));
  }

  private show(pieces: Piece[]): void {
    if (!pieces.length && !this.shown.length) return;
    this.shown = pieces;
    const { overlay, vp } = this.ed, z = vp.floorZ() + 0.06, group = new Group();
    for (const p of pieces) group.add(polyline(p.ring.map(([x, y]): [number, number, number] => [x, y, z]), RED, true));
    overlay.set('wall-clash', pieces.length ? group : null);
    const first = pieces[0];
    toolOverlay(vp).tag('wall-clash', first ? tn(pieces.length, '{name} is in the wall', '{n} things are in the wall', { name: first.name }) : null,
      first ? [first.ring.reduce((s, p) => s + p[0], 0) / first.ring.length, first.ring.reduce((s, p) => s + p[1], 0) / first.ring.length, z] : [0, 0, 0], 'error');
  }
}

const views = new WeakMap<Editor, WallClash>();
export function wallClash(ed: Editor): WallClash {
  let v = views.get(ed);
  if (!v) views.set(ed, v = new WallClash(ed));
  return v;
}
