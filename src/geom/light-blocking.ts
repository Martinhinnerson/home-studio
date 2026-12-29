// What walls do to direct light (G2, #386). A ray from a lamp to a point is stopped by solid wall. It passes a
// window between its sill and head, an open passage, and a door that is drawn open (`open` above 0 degrees),
// below the door's height. A closed door stops it (glass in a door is ignored). Pure: no I/O.
import type { Door, Floor, P2, Wall } from '../core/spec.ts';
import { resolveOpening } from './openings.ts';
import { sideLightSpans } from './plan-walls.ts';

export interface Blocker {
  quad: P2[];
  box: [number, number, number, number];
  /** light passes at heights lo..hi (above the floor); null: solid */
  pass: [number, number] | null;
  /** a low wall's top (#888): light passes over it */
  top?: number;
}

const D2R = Math.PI / 180;

/** The door hung in an opening of this wall (none: a hole without a leaf). */
function doorIn(floor: Floor, w: Wall, a: number, b: number): Door | undefined {
  return floor.doors.find((d) => {
    if (!d.src.startsWith(w.src + '.')) return false;
    const x = (d.hinge[0] + d.free[0]) / 2, y = (d.hinge[1] + d.free[1]) / 2;
    const u = w.angle != null && w.origin ? (x - w.origin[0]) * Math.cos(w.angle * D2R) + (y - w.origin[1]) * Math.sin(w.angle * D2R) : w.horiz ? x : y;
    return u > a - 1e-3 && u < b + 1e-3;
  });
}

function wallBlockers(floor: Floor, w: Wall): Blocker[] {
  let u0: number, u1: number, quadOf: (a: number, b: number) => P2[];
  if (w.angle != null && w.origin && w.length != null) {
    const c = Math.cos(w.angle * D2R), s = Math.sin(w.angle * D2R), h = (w.thickness ?? 0.12) / 2, o = w.origin;
    const at = (u: number, t: number): P2 => [o[0] + c * u - s * t, o[1] + s * u + c * t];
    u0 = 0; u1 = w.length; quadOf = (a, b) => [at(a, -h), at(b, -h), at(b, h), at(a, h)];
  } else {
    const [x0, y0, x1, y1] = w.rect;
    u0 = w.horiz ? x0 : y0; u1 = w.horiz ? x1 : y1;
    quadOf = w.horiz ? (a, b) => [[a, y0], [b, y0], [b, y1], [a, y1]] : (a, b) => [[x0, a], [x0, b], [x1, b], [x1, a]];
  }
  const out: Blocker[] = [];
  const add = (a: number, b: number, pass: Blocker['pass']) => {
    if (b - a <= 1e-6) return;
    const quad = quadOf(a, b), xs = quad.map((p) => p[0]), ys = quad.map((p) => p[1]);
    out.push({ quad, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], pass, ...(w.height !== undefined ? { top: w.height } : {}) });
  };
  let cur = u0;
  for (const op of [...(w.ops ?? [])].sort((p, q) => p.a - q.a)) {
    const r = resolveOpening(op, floor), a = Math.max(r.a, cur), b = Math.min(r.b, u1);
    if (b <= a) continue;
    let pass: Blocker['pass'] = [r.sill, r.head];
    if (op.kind === 'door') {
      const door = doorIn(floor, w, r.a, r.b);
      if (door) pass = door.open > 0 ? [0, door.height] : null;   // no door: a hole without a leaf
    }
    add(cur, a, null);
    // the glass beside a door (#883) lets light by whether the door is open or not
    const [s0, s1] = [op.side_lights?.a, op.side_lights?.b], glass = sideLightSpans(op);
    const from = s0 ? glass[0][1] : a, to = s1 ? glass[glass.length - 1][0] : b;
    if (s0) add(a, from, [0, r.head]);
    add(from, to, pass);
    if (s1) add(to, b, [0, r.head]);
    cur = b;
  }
  add(cur, u1, null);
  return out;
}

export const floorBlockers = (floor: Floor): Blocker[] => floor.walls.flatMap((w) => wallBlockers(floor, w));

/** Is `p` inside this footprint by more than `by` metres (negative: on the edge counts)? */
function within(p: P2, q: P2[], by: number): boolean {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < q.length; i++) {
    const a = q[i], b = q[(i + 1) % q.length];
    const d = ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
    lo = Math.min(lo, d); hi = Math.max(hi, d);
  }
  return lo > by || hi < -by;
}

export const insideSolid = (p: P2, list: Blocker[]): boolean => list.some((b) => !b.pass && within(p, b.quad, -1e-9));
/** The blockers that can shade a source at `p`: not those it is set inside (a fitting sunk in a wall). */
export const blockersFor = (p: P2, list: Blocker[]): Blocker[] => list.filter((b) => !within(p, b.quad, 1e-3));

/** Is the straight line from `s` to `t` ([x, y, height]) stopped? */
export function rayBlocked(s: readonly number[], t: readonly number[], list: Blocker[]): boolean {
  const dx = t[0] - s[0], dy = t[1] - s[1];
  const x0 = Math.min(s[0], t[0]), x1 = Math.max(s[0], t[0]), y0 = Math.min(s[1], t[1]), y1 = Math.max(s[1], t[1]);
  for (const b of list) {
    if (b.box[2] < x0 || b.box[0] > x1 || b.box[3] < y0 || b.box[1] > y1) continue;
    const q = b.quad;
    for (let i = 0; i < q.length; i++) {
      const a = q[i], c = q[(i + 1) % q.length], ex = c[0] - a[0], ey = c[1] - a[1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const k = ((a[0] - s[0]) * ey - (a[1] - s[1]) * ex) / den;       // along the ray
      const m = ((a[0] - s[0]) * dy - (a[1] - s[1]) * dx) / den;       // along the edge
      if (k <= 1e-9 || k >= 1 - 1e-9 || m < 0 || m > 1) continue;
      const z = s[2] + (t[2] - s[2]) * k;
      if (b.top !== undefined && z > b.top + 1e-6) continue;
      if (!b.pass) return true;
      if (z < b.pass[0] - 1e-6 || z > b.pass[1] + 1e-6) return true;
    }
  }
  return false;
}
