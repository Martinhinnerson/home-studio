// Snapping and plan geometry for the editor's tools. Pure functions on house coordinates (metres,
// x east, y north), tested in test/app-snap.test.ts.

export type P = [number, number];

export interface WallLine {
  src: string;              // "ground.walls[3]"
  index: number;            // its index in the floor's walls
  from: P;
  to: P;
  thickness: number;
  outer: boolean;
}

export interface Snapped {
  p: P;
  kind: 'none' | 'grid' | 'end' | 'face' | 'line' | 'axis';
  wall?: WallLine;
}

export const round = (v: number, step = 0.001): number => Math.round(v / step) * step;
export const r3 = (v: number): number => Math.round(v * 1000) / 1000;
export const dist = (a: P, b: P): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function snapGrid(p: P, step: number): P {
  if (!(step > 0)) return [p[0], p[1]];
  return [r3(Math.round(p[0] / step) * step), r3(Math.round(p[1] / step) * step)];
}

/** Where p falls on the wall's centre line: t (metres from `from`, unclamped), the foot of the
 *  perpendicular, the signed distance (positive on the left, seen from `from`) and the length. */
export function project(p: P, w: { from: P; to: P }): { t: number; foot: P; d: number; len: number } {
  const dx = w.to[0] - w.from[0], dy = w.to[1] - w.from[1];
  const len = Math.hypot(dx, dy) || 1e-9;
  const ux = dx / len, uy = dy / len;
  const t = (p[0] - w.from[0]) * ux + (p[1] - w.from[1]) * uy;
  const d = -(p[0] - w.from[0]) * uy + (p[1] - w.from[1]) * ux;
  return { t, foot: [w.from[0] + ux * t, w.from[1] + uy * t], d, len };
}

/** The wall nearest p within tol of its body (its centre line plus half its thickness). */
export function wallAt(p: P, walls: WallLine[], tol = 0.15): { wall: WallLine; t: number; d: number } | null {
  let best: { wall: WallLine; t: number; d: number } | null = null;
  let bestErr = Infinity;
  for (const w of walls) {
    const { t, d, len } = project(p, w);
    if (t < -w.thickness / 2 - tol || t > len + w.thickness / 2 + tol) continue;
    const err = Math.max(0, Math.abs(d) - w.thickness / 2);
    if (err <= tol && err < bestErr) {
      bestErr = err;
      best = { wall: w, t, d };
    }
  }
  return best;
}

/** The wall a point of the model lies on or in (a hit on the walls' shared objects): the one whose
 *  body is nearest, counting how far the point is outside it across and along the wall, so that at
 *  a junction the wall that runs on past the point wins over one that ends there. */
export function wallUnder(p: P, walls: WallLine[], tol = 0.2): { wall: WallLine; t: number } | null {
  let best: { wall: WallLine; t: number } | null = null;
  let bestErr = Infinity;
  for (const w of walls) {
    const { t, d, len } = project(p, w);
    const across = Math.max(0, Math.abs(d) - w.thickness / 2);
    const along = Math.max(0, -t, t - len);
    if (across > tol || along > w.thickness / 2 + tol) continue;
    const err = across + along;
    if (err < bestErr - 1e-9) {
      bestErr = err;
      best = { wall: w, t };
    }
  }
  return best;
}

/** Snap a point for drawing walls and rooms: wall ends first, then wall faces and centre lines,
 *  then the grid. `exclude` leaves out the wall being dragged. */
export function snapPoint(p: P, walls: WallLine[], opts: { grid: number; tol: number; exclude?: string }): Snapped {
  const ws = walls.filter((w) => w.src !== opts.exclude);
  let best: Snapped | null = null;
  let bd = opts.tol;
  for (const w of ws)
    for (const e of [w.from, w.to]) {
      const d = dist(p, e);
      if (d <= bd) {
        bd = d;
        best = { p: [e[0], e[1]], kind: 'end', wall: w };
      }
    }
  if (best) return best;
  bd = opts.tol;
  for (const w of ws) {
    const { t, d, len } = project(p, w);
    if (t < 0 || t > len) continue;
    const dx = (w.to[0] - w.from[0]) / len, dy = (w.to[1] - w.from[1]) / len;
    const nx = -dy, ny = dx;
    const g = opts.grid > 0 ? r3(Math.round(t / opts.grid) * opts.grid) : t;
    const tt = Math.min(len, Math.max(0, Math.abs(g - t) <= opts.tol ? g : t));
    for (const [off, kind] of [[0, 'line'], [w.thickness / 2, 'face'], [-w.thickness / 2, 'face']] as [number, 'line' | 'face'][]) {
      const e = Math.abs(d - off);
      if (e <= bd) {
        bd = e;
        best = { p: [r3(w.from[0] + dx * tt + nx * off), r3(w.from[1] + dy * tt + ny * off)], kind, wall: w };
      }
    }
  }
  if (best) return best;
  if (opts.grid > 0) return { p: snapGrid(p, opts.grid), kind: 'grid' };
  return { p: [p[0], p[1]], kind: 'none' };
}

/** Keep a new segment from `a` horizontal or vertical when it is nearly so (within `deg`). */
export function snapAxis(a: P, p: P, deg = 8): P {
  const dx = p[0] - a[0], dy = p[1] - a[1];
  const ang = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI);
  if (ang < deg || ang > 180 - deg) return [p[0], a[1]];
  if (Math.abs(ang - 90) < deg) return [a[0], p[1]];
  return p;
}

/** An item of footprint w × d (turned by rot degrees) centred near c: if one of its sides comes
 *  within tol of a wall face, push it flush against that face (axis-aligned walls and turns of 90°). */
export function snapToWalls(c: P, size: [number, number], rot: number, walls: WallLine[], tol = 0.2): P {
  const quarter = ((Math.round(rot / 90) % 4) + 4) % 4;
  const [hw, hd] = quarter % 2 ? [size[1] / 2, size[0] / 2] : [size[0] / 2, size[1] / 2];
  let [x, y] = c;
  let bestX = tol, bestY = tol;
  let nx: number | null = null, ny: number | null = null;
  for (const w of walls) {
    const horiz = Math.abs(w.to[1] - w.from[1]) < 1e-6, vert = Math.abs(w.to[0] - w.from[0]) < 1e-6;
    const h = w.thickness / 2;
    if (horiz) {
      const lo = Math.min(w.from[0], w.to[0]) - h, hi = Math.max(w.from[0], w.to[0]) + h;
      if (x + hw < lo || x - hw > hi) continue;
      const wy = w.from[1];
      for (const [face, cand] of [[wy + h, wy + h + hd], [wy - h, wy - h - hd]]) {
        const e = Math.min(Math.abs(y - hd - face), Math.abs(y + hd - face));
        if (e < bestY) { bestY = e; ny = cand; }
      }
    } else if (vert) {
      const lo = Math.min(w.from[1], w.to[1]) - h, hi = Math.max(w.from[1], w.to[1]) + h;
      if (y + hd < lo || y - hd > hi) continue;
      const wx = w.from[0];
      for (const [face, cand] of [[wx + h, wx + h + hw], [wx - h, wx - h - hw]]) {
        const e = Math.min(Math.abs(x - hw - face), Math.abs(x + hw - face));
        if (e < bestX) { bestX = e; nx = cand; }
      }
    }
  }
  if (nx !== null) x = nx;
  if (ny !== null) y = ny;
  return [r3(x), r3(y)];
}

/** The side of a wall a point is on, as the house file names a face: n/s on an east-west wall,
 *  e/w on a north-south one, left/right (seen from `from`) on a wall at an angle. */
export function faceSide(p: P, w: { from: P; to: P }): 'n' | 's' | 'e' | 'w' | 'left' | 'right' {
  const dx = w.to[0] - w.from[0], dy = w.to[1] - w.from[1];
  if (Math.abs(dy) < 1e-6) return p[1] >= w.from[1] ? 'n' : 's';
  if (Math.abs(dx) < 1e-6) return p[0] >= w.from[0] ? 'e' : 'w';
  return project(p, w).d >= 0 ? 'left' : 'right';
}
