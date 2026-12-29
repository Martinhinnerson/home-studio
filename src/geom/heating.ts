// Fires, the sauna and the technical things to place (#879, #880): a wood stove, an open fireplace or an insert, a
// tiled stove, a sauna heater and benches, a water heater and a wall heat pump, and the simple shapes of a
// dishwasher and an oven. Coordinates as the other built-in shapes: centred on (0, 0), base at z 0, width along x,
// front towards +y at rot 0, so a wall behind is at -y. All of them are mirror-symmetric, so mirroring a house
// needs nothing of its own here.

import { type V2, type V3 } from './mesh.ts';
import type { Floor, Item } from '../core/spec.ts';
import { rng, sz, type B } from './furniture-shapes.ts';

/** Default width, depth and height of each, in metres: common product sizes. */
export const HEATING_SIZES: Record<string, V3> = {
  wood_stove: [0.5, 0.4, 1.0],          // compact stoves are 45-60 cm wide and 90-120 high
  fireplace: [1.2, 0.55, 1.1],          // the surround of a 70-80 cm opening, with its hearth
  tiled_stove: [0.7, 0.7, 2.1],         // a round kakelugn is 60-80 cm across and 2-2.4 m high
  sauna_heater: [0.45, 0.4, 0.75],      // a floor-standing electric heater of 6-9 kW
  sauna_bench: [2.0, 1.2, 0.9],         // two steps of 60 cm, the upper one 90 cm up
  water_heater: [0.57, 0.57, 1.5],      // a standing 200 l tank
  wall_heat_pump: [0.8, 0.22, 0.3],     // the indoor unit of an air-to-air pump
  dishwasher: [0.6, 0.6, 0.85],         // the standard 60 cm module under a worktop
  oven: [0.6, 0.6, 2.1],                // a tall cabinet with a built-in oven
};

/** The fires: a stove's flue pipe goes up to the ceiling or out through the wall behind, a fireplace has a chimney
 *  breast up to the ceiling. */
export const HAS_FLUE = new Set(['wood_stove', 'fireplace', 'tiled_stove']);

/** A wall heat pump hangs high on its wall: the height of its underside when placed. */
export const HEAT_PUMP_Z = 2.0;

export interface Flue {
  /** The ceiling over the pipe, above the thing's base. */
  top: number;
  /** How far behind the thing's middle a pipe through the wall ends: inside the wall behind. */
  back: number;
  /** A fireplace's chimney breast: the ceiling over it, above the thing's base, on a grid across the shaft
   *  (rows from back to front, each from -x to +x), so its top follows a sloping ceiling. */
  breast?: number[][];
}
/** How far into the wall a pipe goes, and how far behind a thing a wall is looked for. */
const INTO_WALL = 0.1, WALL_REACH = 1.5;
/** The ceiling assumed where there is none to read: outdoors, a thumbnail, the piece editor. */
const NO_CEILING = 2.4;

/** Where the pipe leaves the thing, behind its middle (the local y). */
const pipeY = (type: string, d: number): number => (type === 'tiled_stove' ? 0 : -d / 2 + 0.12);

/** A fireplace's chimney breast in plan: narrower than the mantel shelf and flush with the back. */
const breastRect = (w: number, d: number) => ({ x: w * 0.31, y0: -d / 2, y1: d / 2 - 0.24 });
/** The grid's steps across and from back to front: fine enough to follow where a ceiling bends at a knee wall. */
const ACROSS = 8, DEEP = 4;

/** The corners of a wall's footprint (a curved wall by its chord: near enough for where a pipe goes in). */
function wallOutline(w: Floor['walls'][number]): V2[] {
  if (w.origin && w.length !== undefined && w.angle !== undefined) {
    const a = (w.angle * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), h = (w.thickness ?? 0.1) / 2;
    return ([[0, -h], [w.length, -h], [w.length, h], [0, h]] as V2[]).map(([u, v]) => [w.origin![0] + u * c - v * s, w.origin![1] + u * s + v * c]);
  }
  const [x0, y0, x1, y1] = w.rect;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** How far from `p` along the unit `dir` the nearest wall starts, or null when none is within reach. */
export function wallDistance(walls: Floor['walls'], p: V2, dir: V2): number | null {
  let best: number | null = null;
  for (const w of walls) {
    const q = wallOutline(w);
    q.forEach((a, i) => {
      const b = q[(i + 1) % q.length]!, ex = b[0] - a[0], ey = b[1] - a[1], den = dir[0] * ey - dir[1] * ex;
      if (Math.abs(den) < 1e-9) return;
      const ax = a[0] - p[0], ay = a[1] - p[1];
      const t = (ax * ey - ay * ex) / den, u = (ax * dir[1] - ay * dir[0]) / den;
      if (t > -1e-6 && u >= -1e-6 && u <= 1 + 1e-6 && t <= WALL_REACH && (best === null || t < best)) best = Math.max(0, t);
    });
  }
  return best;
}

/** Where this fire's pipe ends, from the ceiling over it and the walls behind it. */
export function flueOf(it: Item, type: string, where: { ceiling?: (x: number, y: number) => number; walls?: Floor['walls']; zBase: number }): Flue {
  const [w, d] = sz(it, HEATING_SIZES[type]![0], HEATING_SIZES[type]![1]);
  const at = (it.at ?? [0, 0]) as number[], a = (Number(it.rot ?? 0) * Math.PI) / 180;
  const back: V2 = [Math.sin(a), -Math.cos(a)], fromMiddle = -pipeY(type, type === 'tiled_stove' ? Math.min(w, d) : d);
  const p: V2 = [Number(at[0]) + back[0] * fromMiddle, Number(at[1]) + back[1] * fromMiddle];
  const wall = it.flue === 'wall' ? wallDistance(where.walls ?? [], [Number(at[0]), Number(at[1])], back) : null;
  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  /** The ceiling over a point of the floor, above the thing's base. */
  const over = (x: number, y: number) => {
    const c = where.ceiling?.(x, y);
    return c === undefined ? NO_CEILING : round3(c - Number(it.z ?? 0) - where.zBase);
  };
  const out: Flue = { top: over(p[0], p[1]), back: round3((wall ?? d / 2) + INTO_WALL) };
  if (type === 'fireplace') {
    const r = breastRect(w, d), c = Math.cos(a), s = Math.sin(a);
    out.breast = Array.from({ length: DEEP + 1 }, (_, j) => Array.from({ length: ACROSS + 1 }, (_, i) => {
      const x = -r.x + (2 * r.x * i) / ACROSS, y = r.y0 + ((r.y1 - r.y0) * j) / DEEP;
      return over(Number(at[0]) + x * c - y * s, Number(at[1]) + x * s + y * c);
    }));
  }
  return out;
}

/** The fireplace's chimney breast, from the mantel shelf at `z0` to the ceiling, in the surround's material. */
function breast(b: B, it: Item, w: number, d: number, z0: number, m: Parameters<B['poly']>[2]): void {
  if (it.flue === 'none') return;
  const r = breastRect(w, d);
  const tops = b.flue?.breast ?? Array.from({ length: DEEP + 1 }, () => Array<number>(ACROSS + 1).fill(NO_CEILING));
  const x = (i: number) => -r.x + (2 * r.x * i) / ACROSS, y = (j: number) => r.y0 + ((r.y1 - r.y0) * j) / DEEP;
  const top = (i: number, j: number): V3 => [x(i), y(j), Math.max(z0, tops[j]![i]!)];
  const low = (i: number, j: number): V3 => [x(i), y(j), z0];
  if (tops.every((row) => row.every((v) => v <= z0 + 0.02))) return;      // a ceiling no higher than the mantel
  if (tops.every((row) => row.every((v) => v === tops[0]![0]))) return void b.box(-r.x, r.y0, r.x, r.y1, z0, tops[0]![0]!, m);   // a flat ceiling
  const verts: V3[] = [], faces: number[][] = [];
  const face = (...pts: V3[]) => { faces.push(pts.map((p) => verts.push(p) - 1)); };
  for (let i = 0; i < ACROSS; i++) {
    face(low(i, 0), low(i + 1, 0), top(i + 1, 0), top(i, 0));                              // the back
    face(low(i + 1, DEEP), low(i, DEEP), top(i, DEEP), top(i + 1, DEEP));                  // the front
    for (let j = 0; j < DEEP; j++) {
      face(top(i, j), top(i + 1, j), top(i + 1, j + 1));
      face(top(i, j), top(i + 1, j + 1), top(i, j + 1));
    }
  }
  for (let j = 0; j < DEEP; j++) {
    face(low(ACROSS, j), low(ACROSS, j + 1), top(ACROSS, j + 1), top(ACROSS, j));
    face(low(0, j + 1), low(0, j), top(0, j), top(0, j + 1));
  }
  face(low(0, 0), low(0, DEEP), low(ACROSS, DEEP), low(ACROSS, 0));
  b.poly(verts, faces, m);
}

/** The flue pipe from a stove's top at `z0`: to the ceiling (the default), or a bend and through the wall behind. */
function flue(b: B, it: Item, type: string, d: number, z0: number, colour: string): void {
  const way = String(it.flue ?? 'ceiling');
  if (way === 'none') return;
  const { top, back } = b.flue ?? { top: NO_CEILING, back: d / 2 + INTO_WALL };
  const r = 0.075, y = pipeY(type, d), m = b.M.get(colour);   // 150 mm, the usual stove pipe
  if (top <= z0 + 0.02) return;
  b.cyl(0, y, r + 0.012, z0, z0 + 0.03, m, 0, 20);             // the collar on the stove
  if (way === 'wall') {
    const zc = Math.max(z0 + 0.03, Math.min(z0 + 0.35, top - r - 0.02));
    b.cyl(0, y, r, z0, zc, m, 0, 20);
    b.ball(0, y, zc, r * 1.04, m, 1, 2);                        // the bend
    const length = y + back;
    b.hcyl(0, y - length / 2, zc, r, length, m, 'y', 20);
    b.hcyl(0, -(back - INTO_WALL) + 0.006, zc, r + 0.04, 0.012, m, 'y', 20);   // the plate on the wall
    return;
  }
  b.cyl(0, y, r, z0, top, m, 0, 20);
  b.cyl(0, y, r + 0.035, top - 0.012, top, m, 0, 20);           // the ring under the ceiling
}

const IRON = '#26272a', IRON_LIGHT = '#3a3c40', SOOT = '#2b2522';

export function woodStove(b: B, it: Item): void {
  const [w, d, h0] = sz(it, ...HEATING_SIZES.wood_stove!), h = h0!;
  const iron = b.M.get((it.material as string | undefined) ?? IRON), trim = b.M.get(IRON_LIGHT), steel = b.M.get('steel');
  const foot = Math.min(0.2, h * 0.18), front = d / 2 - 0.035, top = h - 0.035;
  if (it.base === 'pedestal') {
    b.box(-w * 0.36, -d * 0.4, w * 0.36, d * 0.36, 0, 0.025, iron);
    b.box(-w * 0.27, -d * 0.32, w * 0.27, d * 0.26, 0.025, foot, iron);
  } else {
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const x = sx * (w / 2 - 0.05), y = sy < 0 ? -d / 2 + 0.05 : front - 0.04;
      b.cone(x, y, 0.016, 0.028, 0, foot, iron, 10);
    }
  }
  b.box(-w / 2 + 0.015, -d / 2 + 0.015, w / 2 - 0.015, front, foot, top, iron);
  b.box(-w / 2, -d / 2, w / 2, d / 2 - 0.01, top, h, trim);                       // the top plate
  const z0 = foot + (top - foot) * 0.2, z1 = top - 0.07, x = w / 2 - 0.045;
  b.box(-x, front, x, front + 0.012, z0, z1, trim);                               // the door
  b.box(-x + 0.035, front + 0.012, x - 0.035, front + 0.015, z0 + 0.06, z1 - 0.035, b.M.get('car_glass'));
  b.hcyl(0, front + 0.028, z0 + 0.03, 0.009, x * 1.2, steel, 'x', 10);            // the handle
  for (const sx of [-1, 1]) b.box(sx * x * 0.5 - 0.006, front + 0.012, sx * x * 0.5 + 0.006, front + 0.03, z0 + 0.024, z0 + 0.036, steel);
  b.box(-w * 0.18, front, w * 0.18, front + 0.008, foot + 0.025, foot + 0.06, trim);   // the air control
  flue(b, it, 'wood_stove', d, h, IRON);
}

export function fireplace(b: B, it: Item): void {
  const [w, d, h0] = sz(it, ...HEATING_SIZES.fireplace!), h = h0!;
  const wall = b.M.get((it.material as string | undefined) ?? 'render'), stone = b.M.get('stone'), soot = b.M.get(SOOT), iron = b.M.get(IRON);
  const side = Math.min(0.22, w * 0.18), face = d / 2 - 0.18, hearth = 0.07, lintel = h - 0.3, x = w / 2 - side;
  b.box(-w / 2, -d / 2, w / 2, d / 2, 0, hearth, stone);                           // the hearth
  b.box(-w / 2, -d / 2, w / 2, -d / 2 + 0.07, hearth, h - 0.05, wall);             // the back
  for (const sx of [-1, 1]) b.box(Math.min(sx * x, sx * w / 2), -d / 2 + 0.07, Math.max(sx * x, sx * w / 2), face, hearth, lintel, wall);
  b.box(-w / 2, -d / 2 + 0.07, w / 2, face, lintel, h - 0.05, wall);
  b.box(-w / 2, -d / 2, w / 2, face + 0.06, h - 0.05, h, stone);                   // the mantel shelf
  // the firebox lining, sooted
  b.box(-x, -d / 2 + 0.07, x, -d / 2 + 0.09, hearth, lintel, soot);
  for (const sx of [-1, 1]) b.box(Math.min(sx * x, sx * (x - 0.02)), -d / 2 + 0.09, Math.max(sx * x, sx * (x - 0.02)), face - 0.03, hearth, lintel, soot);
  b.box(-x + 0.02, -d / 2 + 0.09, x - 0.02, face, hearth, hearth + 0.004, soot);
  // the grate and three logs
  const gy = -d / 2 + 0.2, length = Math.min(0.5, x * 1.4);
  for (const sx of [-1, -0.33, 0.33, 1]) b.box(sx * length / 2 - 0.008, gy - 0.09, sx * length / 2 + 0.008, gy + 0.09, hearth + 0.02, hearth + 0.04, iron);
  const log = b.M.get('trunk');
  b.hcyl(0, gy - 0.045, hearth + 0.082, 0.042, length, log, 'x', 10);
  b.hcyl(0, gy + 0.045, hearth + 0.078, 0.038, length * 0.9, log, 'x', 10);
  b.hcyl(0, gy, hearth + 0.15, 0.036, length * 0.8, log, 'x', 10);
  if (it.front === 'insert') {                                                      // an insert: a glazed door in the opening
    const y0 = face - 0.035, y1 = face - 0.005, f = 0.05;
    b.box(-x, y0, x, y1, hearth, hearth + f, iron);
    b.box(-x, y0, x, y1, lintel - f, lintel, iron);
    for (const sx of [-1, 1]) b.box(Math.min(sx * x, sx * (x - f)), y0, Math.max(sx * x, sx * (x - f)), y1, hearth + f, lintel - f, iron);
    b.box(-x + f, y0 + 0.012, x - f, y0 + 0.018, hearth + f, lintel - f, b.M.get('glass'));
    b.hcyl(0, face + 0.012, hearth + f * 0.55, 0.009, x, b.M.get('steel'), 'x', 10);
  }
  breast(b, it, w, d, h, wall);
}

export function tiledStove(b: B, it: Item): void {
  const [w, d, h0] = sz(it, ...HEATING_SIZES.tiled_stove!), h = h0!;
  const tile = b.M.get((it.material as string | undefined) ?? 'porcelain'), joint = b.M.get('#c9ccc8'), brass = b.M.get('brass'), stone = b.M.get('stone');
  const square = it.shape === 'square', r = Math.min(w, d) / 2;
  const plinth = 0.12, waist = h * 0.5, crown = h - 0.1;
  /** A layer `inset` in from the stove's outline. */
  const layer = (inset: number, z0: number, z1: number, m = tile): void => {
    if (square) b.box(-w / 2 + inset, -d / 2 + inset, w / 2 - inset, d / 2 - inset, z0, z1, m);
    else b.cyl(0, 0, r - inset, z0, z1, m, 0, 32);
  };
  /** The tiles between two heights: joints every course, staggered. */
  const courses = (inset: number, z0: number, z1: number): void => {
    layer(inset, z0, z1);
    const n = Math.max(1, Math.round((z1 - z0) / 0.2)), step = (z1 - z0) / n;
    for (let k = 1; k < n; k++) layer(inset - 0.0015, z0 + k * step - 0.003, z0 + k * step + 0.003, joint);
    for (let k = 0; k < n; k++) {
      const za = z0 + k * step + 0.003, zb = z0 + (k + 1) * step - 0.003;
      if (square) {
        const xs = k % 2 ? [0] : [-w / 6, w / 6], ys = k % 2 ? [0] : [-d / 6, d / 6];
        for (const x of xs) for (const sy of [-1, 1]) b.box(x - 0.003, sy * (d / 2 - inset) - 0.0015, x + 0.003, sy * (d / 2 - inset) + 0.0015, za, zb, joint);
        for (const y of ys) for (const sx of [-1, 1]) b.box(sx * (w / 2 - inset) - 0.0015, y - 0.003, sx * (w / 2 - inset) + 0.0015, y + 0.003, za, zb, joint);
      } else {
        for (let i = 0; i < 12; i++) {
          const a = ((i + (k % 2) / 2 + 0.25) * Math.PI) / 6;
          b.cyl(Math.cos(a) * (r - inset), Math.sin(a) * (r - inset), 0.003, za, zb, joint, 0, 6);
        }
      }
    }
  };
  layer(0.01, 0, plinth, stone);
  courses(0.025, plinth, waist);
  layer(0, waist, waist + 0.03);
  layer(0.012, waist + 0.03, waist + 0.06);
  courses(0.065, waist + 0.06, crown);
  layer(0.035, crown, crown + 0.04);
  layer(0.005, crown + 0.04, crown + 0.07);
  layer(0.05, crown + 0.07, h);
  // the brass doors of the firebox and the ash pit, flat on the front
  const front = (square ? d / 2 : r) - 0.025;
  const door = (half: number, z0: number, z1: number): void => {
    b.box(-half - 0.02, front - 0.05, half + 0.02, front + 0.008, z0 - 0.02, z1 + 0.02, brass);
    for (const sx of [-1, 1]) {
      b.box(Math.min(sx * 0.004, sx * half), front + 0.008, Math.max(sx * 0.004, sx * half), front + 0.016, z0, z1, brass);
      b.ball(sx * 0.025, front + 0.022, (z0 + z1) / 2, 0.011, b.M.get('steel'), 1, 1);
    }
  };
  const half = Math.min(0.13, w * 0.2);
  door(half, plinth + 0.22, Math.min(waist - 0.12, plinth + 0.52));
  door(half * 0.7, plinth + 0.04, plinth + 0.12);
  flue(b, it, 'tiled_stove', Math.min(w, d), h, '#e6e4de');
}

export function saunaHeater(b: B, it: Item): void {
  const [w, d, h0] = sz(it, ...HEATING_SIZES.sauna_heater!), h = h0!;
  const steel = b.M.get((it.material as string | undefined) ?? 'steel'), dark = b.M.get('door_dark');
  // the upper stones reach the heater's height; the lower ones sit in the basket with the upper ones in their hollows
  const stone = Math.min(w, d) * 0.155, upper = h - stone * 0.75, lower = upper - stone * 0.85;
  const foot = 0.06, deck = lower - stone * 0.5, rim = lower + stone * 0.5;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) b.cyl(sx * (w / 2 - 0.05), sy * (d / 2 - 0.05), 0.018, 0, foot, dark, 0, 10);
  b.box(-w / 2 + 0.02, -d / 2 + 0.02, w / 2 - 0.02, d / 2 - 0.02, foot, deck, steel);
  // air slots down the front and the sides
  const slot = (x0: number, y0: number, x1: number, y1: number) => b.box(x0, y0, x1, y1, foot + h * 0.2, deck - 0.05, dark);
  for (let k = 1; k <= 6; k++) slot(-w / 2 + 0.02 + (k * (w - 0.04)) / 7 - 0.008, d / 2 - 0.02, -w / 2 + 0.02 + (k * (w - 0.04)) / 7 + 0.008, d / 2 - 0.017);
  for (let k = 1; k <= 4; k++) for (const sx of [-1, 1]) {
    const y = -d / 2 + 0.02 + (k * (d - 0.04)) / 5;
    slot(Math.min(sx * (w / 2 - 0.02), sx * (w / 2 - 0.017)), y - 0.008, Math.max(sx * (w / 2 - 0.02), sx * (w / 2 - 0.017)), y + 0.008);
  }
  for (const sx of [-1, 1]) b.hcyl(sx * w * 0.2, d / 2 - 0.008, foot + h * 0.1, 0.022, 0.016, dark, 'y', 12);   // the knobs
  // the basket round the stones: a post at each corner and a rail
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) b.box(sx * (w / 2 - 0.012) - 0.012, sy * (d / 2 - 0.012) - 0.012, sx * (w / 2 - 0.012) + 0.012, sy * (d / 2 - 0.012) + 0.012, deck - 0.02, rim, steel);
  for (const sy of [-1, 1]) b.box(-w / 2, Math.min(sy * d / 2, sy * (d / 2 - 0.02)), w / 2, Math.max(sy * d / 2, sy * (d / 2 - 0.02)), rim - 0.025, rim, steel);
  for (const sx of [-1, 1]) b.box(Math.min(sx * w / 2, sx * (w / 2 - 0.02)), -d / 2 + 0.02, Math.max(sx * w / 2, sx * (w / 2 - 0.02)), d / 2 - 0.02, rim - 0.025, rim, steel);
  // the stones: two layers, each in its own place but the same every time
  const random = rng(it), colours = ['#77736c', '#8d877e', '#5f5d57'].map((c) => b.M.get(c));
  // 4 by 3 below; the 3 by 2 above are on the same steps, so each is between four of those
  const stepX = (w - 0.06 - 2 * stone) / 3, stepY = (d - 0.06 - 2 * stone) / 2;
  for (const [nx, ny, z] of [[4, 3, lower], [3, 2, upper]] as const) {
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const r = stone * random.uniform(0.95, 1.05);
      const x = (i - (nx - 1) / 2) * stepX + random.uniform(-0.006, 0.006), y = (j - (ny - 1) / 2) * stepY + random.uniform(-0.006, 0.006);
      b.ball(x, y, z, r, colours[(i * 2 + j + nx) % 3]!, 0.75, 2);
    }
  }
}

export function saunaBench(b: B, it: Item): void {
  const [w, d, h0] = sz(it, ...HEATING_SIZES.sauna_bench!), h = h0!;
  const wood = b.M.get((it.material as string | undefined) ?? '#d9b98a');     // aspen
  const levels = Number(it.levels ?? 2) >= 2 ? 2 : 1;
  const thick = 0.032, gap = 0.012, leg = 0.055;
  /** One step: slats along the whole width, a board under its front edge and legs. */
  const step = (y0: number, y1: number, top: number): void => {
    const n = Math.max(1, Math.round((y1 - y0 + gap) / (0.095 + gap))), slat = (y1 - y0 - (n - 1) * gap) / n;
    for (let k = 0; k < n; k++) b.box(-w / 2, y0 + k * (slat + gap), w / 2, y0 + k * (slat + gap) + slat, top - thick, top, wood);
    b.box(-w / 2, y1 - 0.022, w / 2, y1, top - thick - 0.07, top - thick, wood);
    const bays = Math.max(1, Math.ceil((w - leg) / 1.4));
    for (let k = 0; k <= bays; k++) {
      const x = -w / 2 + 0.02 + (k * (w - 0.04 - leg)) / bays;
      for (const y of [y0 + 0.01, y1 - 0.022 - leg]) b.box(x, y, x + leg, y + leg, 0, top - thick, wood);
      b.box(x, y0 + 0.01 + leg, x + leg, y1 - 0.022 - leg, top - thick - 0.06, top - thick, wood);
    }
  };
  if (levels === 1) return step(-d / 2, d / 2, h);
  step(-d / 2, 0, h);
  step(0, d / 2, h / 2);
}

export function waterHeater(b: B, it: Item): void {
  const [w, d, h0] = sz(it, ...HEATING_SIZES.water_heater!), h = h0!, r = Math.min(w, d) / 2;
  const body = b.M.get((it.material as string | undefined) ?? 'white'), dark = b.M.get('door_dark'), steel = b.M.get('steel');
  for (const a of [90, 210, 330]) b.cyl(Math.cos((a * Math.PI) / 180) * r * 0.65, Math.sin((a * Math.PI) / 180) * r * 0.65, 0.022, 0, 0.07, dark, 0, 10);
  b.cyl(0, 0, r, 0.07, h - 0.11, body, 0, 32);
  b.cone(0, 0, r, r * 0.6, h - 0.11, h - 0.07, body, 32);
  for (const sx of [-1, 1]) b.cyl(sx * r * 0.3, 0, 0.018, h - 0.07, h, steel, 0, 12);      // cold in, hot out
  b.box(-0.07, r - 0.03, 0.07, r, 0.2, 0.34, dark);                                         // the thermostat cover
}

export function wallHeatPump(b: B, it: Item): void {
  const [w, d, h0] = sz(it, ...HEATING_SIZES.wall_heat_pump!), h = h0!;
  const body = b.M.get((it.material as string | undefined) ?? 'white'), dark = b.M.get('door_dark'), line = b.M.get('#c6c9cc');
  // flat against the wall, its front rounded off below where the air comes out
  b.prism([[-d / 2, 0], [0, 0], [d / 2, h * 0.34], [d / 2, h * 0.93], [d / 2 - 0.025, h], [-d / 2, h]], -w / 2, w / 2, body, 'x');
  const at = (t: number): V2 => [t * d / 2, t * h * 0.34];                                   // a point along the slope
  const [y0, z0] = at(0.2), [y1, z1] = at(0.75);
  b.prism([[y0, z0], [y1, z1], [y1 + 0.006, z1 - 0.007], [y0 + 0.006, z0 - 0.007]], -w / 2 + 0.06, w / 2 - 0.06, dark, 'x');   // the outlet
  b.box(-w / 2 + 0.02, d / 2, w / 2 - 0.02, d / 2 + 0.002, h * 0.66, h * 0.675, line);      // the joint of the front panel
  b.box(w * 0.28, d / 2, w * 0.34, d / 2 + 0.002, h * 0.46, h * 0.5, dark);                 // the display
}

export function dishwasher(b: B, it: Item): void {
  const [w, d, h0] = sz(it, ...HEATING_SIZES.dishwasher!), h = h0!;
  const body = b.M.get((it.material as string | undefined) ?? 'white'), plinth = Math.min(0.09, h * 0.12);
  b.box(-w / 2, -d / 2, w / 2, d / 2 - 0.08, 0, plinth, b.M.get('door_dark'));
  b.box(-w / 2, -d / 2, w / 2, d / 2 - 0.02, plinth, h, body);
  b.hcyl(0, d / 2 - 0.01, h - 0.08, 0.01, w * 0.7, b.M.get('steel'), 'x', 12);
}

export function oven(b: B, it: Item): void {
  const [w, d, h0] = sz(it, ...HEATING_SIZES.oven!), h = h0!;
  const body = b.M.get((it.material as string | undefined) ?? 'white'), dark = b.M.get('black'), front = d / 2 - 0.02;
  b.box(-w / 2, -d / 2, w / 2, front, 0, h, body);
  const z0 = h * 0.4, z1 = z0 + Math.min(0.6, h * 0.3);
  b.box(-w / 2 + 0.01, front, w / 2 - 0.01, front + 0.008, z0, z1, dark);
  b.box(-w / 2 + 0.07, front + 0.008, w / 2 - 0.07, front + 0.01, z0 + 0.06, z1 - 0.12, b.M.get('car_glass'));
  b.hcyl(0, front + 0.01, z1 - 0.08, 0.01, w * 0.7, b.M.get('steel'), 'x', 12);
}
