// Adjacent-floor overlay (B2, #226): the walls, openings and stairs of the floor above or below as a faint,
// read-only reference under the current floor, in the current floor's coordinates (all floors share one origin).
// `overlayGeometry` gives the reference segments and the snap targets (corners, wall faces, stairwell outline) for
// editors and the plan drawing; `stairwellProblems` warns when a stair and the void over it do not line up
// (a floor's declared voids, #475, count as openings: they are not out-of-line stairwells and they open a stair).
// Pure. Tested in test/overlay.test.ts.

import type { Floor, House, Rect } from './spec.ts';
import { planOpenings } from './auto-dims.ts';
import { wallLinesFromWalls, type P } from '../app/snap.ts';
import { alongWall } from '../app/plan-dims.ts';
import { floorReached } from '../geom/stairwell.ts';
import { stairLayout } from '../geom/stair-layout.ts';

/** Which floor: 'above' / 'below' the current one (in the same building), or a floor id. */
export type OverlayWhich = 'above' | 'below' | (string & {});
/** One overlay request: which floor, how opaque (0..1). */
export interface OverlaySpec { floor: OverlayWhich; opacity: number }

export interface OverlaySegment { kind: 'wall' | 'opening' | 'stair'; a: P; b: P; thickness?: number; src: string }
export interface OverlayGeometry {
  floor: string;                       // the reference floor's id
  label: string;                       // "Reference: upper floor"
  segments: readonly OverlaySegment[]; // frozen
  snapTargets: { corners: readonly P[]; faces: readonly { a: P; b: P }[]; stairwell: readonly { a: P; b: P }[] };
}

const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};

/** The floor `which` of `current`, or undefined (no such floor, or the same one). */
export function referenceFloor(house: House, current: string, which: OverlayWhich): Floor | undefined {
  const cur = house.floors.find((f) => f.id === current);
  if (!cur) return undefined;
  if (which === 'above' || which === 'below') {
    const same = house.floors.filter((f) => (f.building ?? null) === (cur.building ?? null) && f.id !== cur.id);
    if (which === 'above') return same.filter((f) => f.z > cur.z).sort((p, q) => p.z - q.z)[0];
    return same.filter((f) => f.z < cur.z).sort((p, q) => q.z - p.z)[0];
  }
  const f = house.floors.find((x) => x.id === which);
  return f && f.id !== cur.id ? f : undefined;
}

export const overlayLabel = (house: House, current: string, ref: Floor): string => {
  const cur = house.floors.find((f) => f.id === current);
  return `Reference: ${cur && ref.z > cur.z ? 'upper' : 'lower'} floor`;
};

const rectEdges = (r: Rect): { a: P; b: P }[] => [
  { a: [r[0], r[1]], b: [r[2], r[1]] }, { a: [r[2], r[1]], b: [r[2], r[3]] },
  { a: [r[2], r[3]], b: [r[0], r[3]] }, { a: [r[0], r[3]], b: [r[0], r[1]] },
];

/** The reference geometry of floor `which` seen from floor `floor`, or null when there is none. Everything returned is
 *  frozen: editors can draw and snap to it but cannot change it (a write throws in strict mode, else does nothing). */
export function overlayGeometry(house: House, floor: string, which: OverlayWhich): OverlayGeometry | null {
  const ref = referenceFloor(house, floor, which);
  if (!ref) return null;
  const lines = wallLinesFromWalls(ref.walls);
  const segments: OverlaySegment[] = [];
  const corners: P[] = [], faces: { a: P; b: P }[] = [];
  const seen = new Set<string>();
  const corner = (p: P) => { const k = `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`; if (!seen.has(k)) { seen.add(k); corners.push([p[0], p[1]]); } };
  for (const l of lines) {
    segments.push({ kind: 'wall', a: [...l.from] as P, b: [...l.to] as P, thickness: l.thickness, src: l.src });
    const L = Math.hypot(l.to[0] - l.from[0], l.to[1] - l.from[1]) || 1, h = l.thickness / 2;
    const nx = -(l.to[1] - l.from[1]) / L * h, ny = (l.to[0] - l.from[0]) / L * h;
    for (const s of [1, -1]) {
      const a: P = [l.from[0] + s * nx, l.from[1] + s * ny], b: P = [l.to[0] + s * nx, l.to[1] + s * ny];
      faces.push({ a, b }); corner(a); corner(b);
    }
  }
  for (const op of planOpenings(ref.walls, lines)) {
    const l = lines.find((x) => x.src === op.wall)!;
    segments.push({ kind: 'opening', a: alongWall(l, op.a), b: alongWall(l, op.b), thickness: l.thickness, src: `${op.wall}:${op.index}` });
  }
  const stairwell: { a: P; b: P }[] = [];
  for (const st of ref.stairs) for (const e of rectEdges(st.rect)) { segments.push({ kind: 'stair', ...e, src: st.src }); stairwell.push(e); }
  // the opening this floor has over a stair of the reference floor below it, and the one the reference floor has
  for (const w of ref.wells ?? []) for (const r of w.rects) stairwell.push(...rectEdges(r));
  const cur = house.floors.find((f) => f.id === floor);
  for (const w of cur?.wells ?? []) if (w.from === ref.id) for (const r of w.rects) stairwell.push(...rectEdges(r));
  return deepFreeze({ floor: ref.id, label: overlayLabel(house, floor, ref), segments, snapTargets: { corners, faces, stairwell } });
}

/** `above:0.3`, `below`, `first-floor:.5` -> specs; opacity defaults to 0.3. */
export function parseOverlay(text: string): OverlaySpec[] {
  return text.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    const i = s.lastIndexOf(':'), name = i < 0 ? s : s.slice(0, i), op = i < 0 ? 0.3 : Number(s.slice(i + 1));
    if (!name || !Number.isFinite(op) || op < 0 || op > 1) throw Error(`Overlay '${s}': use above|below|<floor id>[:opacity 0..1]`);
    return { floor: name, opacity: op };
  });
}

// --- stairwell alignment ----------------------------------------------------------------------
export const ALIGN_TOLERANCE = 0.05;   // m
export interface StairwellProblem { stair: string; floor: string; upper: string; offset: number; message: string }

const R4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** The hole in the rooms of `up` around the open treads `well` of a stair, as a bounding box, or null when `up` has no
 *  hole there (its room floors cover the well: the opening is cut by the stair itself, nothing to compare). */
function voidAround(up: Floor, well: Rect): Rect | null {
  // a declared void or hatch (#475) is an opening of its own: the hole round the stair stops at it
  const M = 1, x0 = well[0] - M, y0 = well[1] - M, x1 = well[2] + M, y1 = well[3] + M, C = 0.01;
  const nx = Math.ceil((x1 - x0) / C), ny = Math.ceil((y1 - y0) / C);
  const solid = new Uint8Array(nx * ny);
  const fill = (r: Rect) => {
    const i0 = Math.max(0, Math.floor((r[0] - x0) / C)), i1 = Math.min(nx, Math.ceil((r[2] - x0) / C));
    const j0 = Math.max(0, Math.floor((r[1] - y0) / C)), j1 = Math.min(ny, Math.ceil((r[3] - y0) / C));
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) solid[j * nx + i] = 1;
  };
  for (const r of up.rooms) for (const q of r.rects ?? []) fill(q);
  for (const w of up.walls) fill(w.rect);
  for (const w of up.wells ?? []) if (w.kind) for (const r of w.rects) fill(r as Rect);
  // the empty cells connected to the well's centre, not leaving the window
  const ci = Math.floor(((well[0] + well[2]) / 2 - x0) / C), cj = Math.floor(((well[1] + well[3]) / 2 - y0) / C);
  if (solid[cj * nx + ci]) return null;
  const seen = new Uint8Array(nx * ny), stack = [cj * nx + ci];
  seen[stack[0]] = 1;
  let a = nx, b = ny, c = 0, d = 0;
  while (stack.length) {
    const k = stack.pop()!, i = k % nx, j = (k - i) / nx;
    if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) return null;   // open space, not a void
    a = Math.min(a, i); b = Math.min(b, j); c = Math.max(c, i + 1); d = Math.max(d, j + 1);
    for (const n of [k - 1, k + 1, k - nx, k + nx]) if (!seen[n] && !solid[n]) { seen[n] = 1; stack.push(n); }
  }
  return [R4(x0 + a * C), R4(y0 + b * C), R4(x0 + c * C), R4(y0 + d * C)];
}

/** Stairs whose opening on the floor above (the hole in its rooms over the stair's treads) is not where the stair is:
 *  the largest edge offset is over 5 cm. A stair whose opening the floor above cuts itself is aligned by definition. */
export function stairwellProblems(house: House): StairwellProblem[] {
  const out: StairwellProblem[] = blockedStairs(house);
  for (const up of house.floors) for (const w of up.wells ?? []) {
    if (w.kind) continue;                          // a void (#475) has no stair to line up with
    const rects = w.rects as Rect[];
    const box: Rect = [Math.min(...rects.map((r) => r[0])), Math.min(...rects.map((r) => r[1])), Math.max(...rects.map((r) => r[2])), Math.max(...rects.map((r) => r[3]))];
    const hole = voidAround(up, box);
    if (!hole) continue;
    const offset = Math.max(...hole.map((v, i) => Math.abs(v - box[i])));
    if (offset <= ALIGN_TOLERANCE) continue;
    const cm = Math.round(offset * 100);
    out.push({ stair: w.src, floor: w.from, upper: up.id, offset, message: `Stair ${w.src} on '${w.from}' and its opening on '${up.id}' are ${cm} cm out of line (limit ${ALIGN_TOLERANCE * 100} cm)` });
  }
  return out;
}

/** A stair with `well: false` whose treads run up into the floor above, where the rooms cover them: nothing is open there. */
export function blockedStairs(house: House): StairwellProblem[] {
  const out: StairwellProblem[] = [];
  house.floors.forEach((A, fi) => {
    for (const st of A.stairs) {
      if (st.well !== false) continue;           // otherwise the opening is cut from the stair itself
      const bi = floorReached(house.floors, fi, st);
      if (bi < 0) continue;
      const B = house.floors[bi], gap = B.z - A.z;
      const voids = (B.wells ?? []).filter((w) => w.kind).flatMap((w) => w.rects as Rect[]);
      const inVoid = (t: Rect) => voids.some((v) => t[0] >= v[0] - 0.01 && t[2] <= v[2] + 0.01 && t[1] >= v[1] - 0.01 && t[3] <= v[3] + 0.01);
      // treads under a void of the floor above (#475) are open: the void is their opening
      const open = stairLayout(st, A.height).parts.flatMap((p) => p.treads).filter((t) => t.z < gap - 0.02).map((t) => t.rect as Rect).filter((t) => !inVoid(t));
      const covered = open.some((t) => B.rooms.some((r) => (r.rects ?? []).some((q) => Math.min(t[2], q[2]) - Math.max(t[0], q[0]) > 0.05 && Math.min(t[3], q[3]) - Math.max(t[1], q[1]) > 0.05)));
      if (covered) out.push({ stair: st.src, floor: A.id, upper: B.id, offset: 0, message: `No opening in '${B.id}' above stair ${st.src}; the stair runs into the floor` });
    }
  });
  return out;
}
