// The floor above or below as a reference under the plan (#226), DOM-free: what is drawn, and the snap candidates it
// gives the drawing tools. The geometry is core/overlay.ts's; nothing here can change the floor it comes from. The
// candidates are of the guide kinds, so a tool only ever takes the point: it never joins, picks or edits the other
// floor's walls, and an end or crossing of the floor's own walls comes first.
import { overlayGeometry, referenceFloor } from '../core/overlay.ts';
import type { House } from '../core/spec.ts';
import { onGrid, toLine, type Line } from './guides.ts';
import { dist, snapKey, wallFrame, wallLength, wallLinesFromWalls, wallShape, type P, type SnapCandidate } from './snap.ts';

export type Which = 'above' | 'below';
export const WHICH: readonly Which[] = ['above', 'below'];
/** Marks a snap target as the other floor's; `~` sorts after the floor's own ids, so its own things win a tie. */
export const OTHER = '~floor:';

/** `face`: on a wall's face, which a wall drawn by its centre line passes over. */
export interface RefPoint { at: P; face?: true }
export interface RefLine { a: P; b: P; face?: true }

export interface FloorReference {
  which: Which;
  floor: string;
  name: string;
  walls: readonly (readonly P[])[];              // outlines
  openings: readonly { a: P; b: P }[];
  stairs: readonly { a: P; b: P }[];             // the stairs' edges and the openings over them
  corners: readonly RefPoint[];
  lines: readonly RefLine[];                     // what can be snapped to along its length
}

/** The floor above or below `floor` as drawn and snapped to; null when there is none. */
export function floorReference(house: House, floor: string, which: Which): FloorReference | null {
  const ref = referenceFloor(house, floor, which), geo = ref && overlayGeometry(house, floor, which);
  if (!ref || !geo) return null;
  const walls = wallLinesFromWalls(ref.walls), corners = new Map<string, RefPoint>();
  const corner = (p: P, face?: true) => {
    const key = `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;
    if (!face || !corners.has(key)) corners.set(key, { at: [p[0], p[1]], ...(face ? { face } : {}) });
  };
  const lines: RefLine[] = [];
  for (const w of walls) {
    corner(w.from); corner(w.to);
    const L = wallLength(w), h = w.thickness / 2;
    for (const s of [h, -h]) for (const t of [0, L]) corner(wallFrame(w, t, s).p, true);
    // a curved wall gives its ends only
    if (!w.arc) for (const s of [0, h, -h]) lines.push({ a: wallFrame(w, 0, s).p, b: wallFrame(w, L, s).p, ...(s ? { face: true as const } : {}) });
  }
  for (const e of geo.snapTargets.stairwell) { corner(e.a); corner(e.b); lines.push(e); }
  const part = (kind: string) => geo.segments.filter((s) => s.kind === kind).map((s) => ({ a: s.a, b: s.b }));
  return {
    which, floor: ref.id, name: ref.name || ref.id, walls: walls.map((w) => wallShape(w, w.thickness, 0, wallLength(w))),
    openings: part('opening'), stairs: [...part('stair'), ...geo.snapTargets.stairwell], corners: [...corners.values()], lines,
  };
}

export interface ReferenceSnapOptions {
  tolerance: number; grid?: number;
  /** for walls drawn by their centre line: leave the faces out */
  toCentre?: boolean;
  previous?: Pick<SnapCandidate, 'target' | 'kind' | 'detail'> | null;
}

/** Snap candidates near p on the references: a corner first, then along a wall or a stair's edge. */
export function referenceCandidates(p: P, refs: readonly FloorReference[], o: ReferenceSnapOptions): SnapCandidate[] {
  const out: SnapCandidate[] = [], prev = o.previous ? snapKey(o.previous) : null;
  const add = (c: SnapCandidate) => { if (c.distance <= o.tolerance + (snapKey(c) === prev ? o.tolerance / 4 : 0) + 1e-6) out.push(c); };
  for (const ref of refs) {
    const target = OTHER + ref.floor;
    ref.corners.forEach(({ at: c, face }, i) => { if (!(face && o.toCentre)) add({ target, kind: 'guide-intersection', detail: `corner${i}`, distance: dist(p, c), point: c }); });
    ref.lines.forEach((l, i) => {
      const len = dist(l.a, l.b);
      if (len < 1e-4 || (l.face && o.toCentre)) return;
      const line: Line = { o: l.a, u: [(l.b[0] - l.a[0]) / len, (l.b[1] - l.a[1]) / len] };
      const { d, foot } = toLine(p, line), t = (foot[0] - l.a[0]) * line.u[0] + (foot[1] - l.a[1]) * line.u[1];
      if (t < 0 || t > len) return;
      add({ target, kind: 'guide', detail: `line${i}`, distance: Math.abs(d), point: onGrid(foot, line, o.grid ?? 0) });
    });
  }
  return out;
}

/** The floor a candidate comes from, when it is another floor's. */
export const otherFloorOf = (c: Pick<SnapCandidate, 'target'> | null | undefined): string | null => (c?.target.startsWith(OTHER) ? c.target.slice(OTHER.length) : null);
