// Built-in storage that varies from house to house, kept simple on purpose (#125): a kitchen run and a closet.
// Same conventions as furniture-shapes.ts: centred on (0, 0), base at z 0, length along x, back at -y, fronts to +y.
//
// kitchen: size [length, depth, height with wall units]; `units` (fronts in the base row: a count, or a list of widths
//   from the left), `handle` (bar, knob or none), `plinth` (toe kick height), `counter` (worktop top height),
//   `sink`, `hob` (drawn on the worktop), `upper` (wall units), `material` (fronts), `worktop` (material).
// closet: size [width, depth, height]; `doors` (count), `door_style` (sliding or hinged), `material` (doors),
//   `frame` (carcass), `sensor_doors` (1-based from the left: sliding doors an `entity` (binary_sensor) opens; each
//   slides one door width towards its left neighbour, the first one to the right, while the sensor is on; left is as seen
//   from the front, so door 1 is the closet's +x end).

import type { B } from './furniture-shapes.ts';
import { Mesh } from './mesh.ts';
import type { Materials } from './materials.ts';
import type { SceneNode } from './scene.ts';
import type { Item } from '../core/spec.ts';

const num = (v: unknown, d: number): number => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
const size = (it: Item, w: number, d: number, h: number): [number, number, number] => {
  const s = (it.size ?? []) as number[];
  return [num(s[0], w), num(s[1], d), num(s[2], h)];
};
const flag = (v: unknown, d: boolean): boolean => (v === undefined || v === null ? d : v !== false && v !== 0 && v !== 'false');

/** A kitchen run's fronts, [centre x, width, has a handle], from its -x end: `units` a count (equal fronts) or a list
 *  of widths in metres from the left as seen from the front (its +x end); a shorter list leaves a filler panel without
 *  a handle at the right. */
export function kitchenFronts(L: number, units: unknown): [number, number, boolean][] {
  if (Array.isArray(units) && units.length) {
    const out: [number, number, boolean][] = [];
    let x = L / 2;
    for (const w of units.map(Number)) { const x1 = Math.max(-L / 2, x - w); out.push([(x1 + x) / 2, x - x1, true]); x = x1; if (x <= -L / 2 + 1e-6) break; }
    if (x > -L / 2 + 0.005) out.push([(x - L / 2) / 2, x + L / 2, false]);
    return out.reverse();
  }
  const n = Math.max(1, Math.round(num(units, L / 0.6))), uw = L / n;
  return Array.from({ length: n }, (_, k) => [-L / 2 + (k + 0.5) * uw, uw, true]);
}

/** Why a kitchen run's own keys (`units`, `plinth`, `counter`, `handle`) are wrong, or null. */
export function kitchenProblem(it: Record<string, unknown>): string | null {
  const L = num((it.size as number[] | undefined)?.[0], it.type === 'island' ? 1.8 : 2.4);
  const u = it.units;
  if (Array.isArray(u)) {
    if (!u.length || !u.every((w) => typeof w === 'number' && w >= 0.1 && w <= 2)) return 'units is a count or a list of front widths in metres (each 0.1 to 2), from the left as seen from the front';
    const sum = u.reduce((a: number, w) => a + (w as number), 0);
    if (sum > L + 0.005) return `units: the fronts add up to ${Math.round(sum * 1000) / 1000} m, more than the run's ${L} m`;
  } else if (u !== undefined && u !== null && !(typeof u === 'number' && Number.isInteger(u) && u >= 1 && u <= 40)) return 'units is a count (1 to 40) or a list of front widths in metres';
  if (it.plinth !== undefined && it.plinth !== null && !(typeof it.plinth === 'number' && it.plinth >= 0 && it.plinth <= 0.3)) return 'plinth is the toe kick height, 0 to 0.3 m';
  if (it.counter !== undefined && it.counter !== null && !(typeof it.counter === 'number' && it.counter >= 0.5 && it.counter <= 1.3)) return 'counter is the worktop\'s top height, 0.5 to 1.3 m';
  if (it.handle !== undefined && it.handle !== null && !['bar', 'knob', 'none'].includes(String(it.handle))) return 'handle is bar, knob or none';
  return null;
}

export function kitchen(b: B, it: Item): void {
  const [L, D, H] = size(it, 2.4, 0.62, 2.2);
  const front = b.M.get((it.material as string | undefined) ?? 'cabinet');
  const top = b.M.get((it.worktop as string | undefined) ?? 'worktop');
  const steel = b.M.get('steel'), black = b.M.get('black'), grey = b.M.get('grey');
  const handle = String(it.handle ?? 'none');
  const yb = D / 2, gap = 0.003, plinth = num(it.plinth, 0.1);
  const ct = num(it.counter, 0.91);                                // the worktop's top; 4 cm thick on the carcass
  // a height `off` from the worktop's top; without `counter` the same literal as before it existed, so old files build byte for byte
  const zc = (off: number, literal: number) => (it.counter == null ? literal : ct + off);
  const body = zc(-0.04, 0.87);
  b.box(-L / 2, -D / 2, L / 2, yb - 0.02, plinth, body, front);
  if (plinth > 0) b.box(-L / 2, -D / 2 + 0.05, L / 2, yb - 0.06, 0, plinth, black);
  b.box(-L / 2, -D / 2, L / 2, yb + 0.008, body, ct, top);
  const hz = zc(-0.11, 0.8);              // handles 7 cm under the worktop
  for (const [cx, uw, grip] of kitchenFronts(L, it.units)) {
    b.box(cx - uw / 2 + gap, yb - 0.02, cx + uw / 2 - gap, yb + 0.004, plinth + 0.005, body - 0.005, front);
    if (!grip) continue;
    if (handle === 'bar') b.box(cx - Math.min(0.16, uw * 0.4), yb + 0.004, cx + Math.min(0.16, uw * 0.4), yb + 0.028, hz, zc(-0.096, 0.814), steel);
    else if (handle === 'knob') b.box(cx - 0.012, yb + 0.004, cx + 0.012, yb + 0.03, hz - 0.005, hz + 0.019, steel);
  }
  if (flag(it.sink, true)) b.box(-0.25, -0.15, 0.25, 0.2, zc(-0.005, 0.905), zc(0.002, 0.912), steel);
  if (flag(it.hob, L > 1.4)) {
    const hx = L / 2 - 0.45;
    b.box(hx - 0.3, -0.25, hx + 0.3, 0.25, ct, zc(0.005, 0.915), black);
    for (const sx of [-0.14, 0.14]) for (const sy of [-0.12, 0.12]) b.cyl(hx + sx, sy, 0.07, zc(0.005, 0.915), zc(0.007, 0.917), grey, 0, 16);
  }
  if (flag(it.upper, true) && H > 1.6) {
    const n = Math.max(1, Math.round(L / 0.6)), w = L / n;
    for (let k = 0; k < n; k++) {
      const cx = -L / 2 + (k + 0.5) * w;
      b.box(cx - w / 2 + gap, -D / 2, cx + w / 2 - gap, -D / 2 + 0.35, 1.45, H, front);
    }
  }
}

interface Closet { W: number; D: number; H: number; n: number; sliding: boolean; sensor: number[] }
function closetOf(it: Item): Closet {
  const [W, D, H] = size(it, 2.4, 0.6, 2.4);
  const n = Math.max(1, Math.min(8, Math.round(num(it.doors, Math.max(2, Math.round(W / 0.8))))));
  const sliding = String(it.door_style ?? 'sliding') !== 'hinged';
  const list = Array.isArray(it.sensor_doors) ? it.sensor_doors : [];
  const sensor = !sliding || !it.entity ? [] : [...new Set(list.map(Number))].filter((j) => Number.isInteger(j) && j >= 1 && j <= n).map((j) => n - j).sort((a, b) => a - b);
  return { W, D, H, n, sliding, sensor };
}

/** The 0-based doors (from its -x end, door n - j of n for the viewer's door j) of a closet that an entity drives (none unless it is sliding and has `entity` and `sensor_doors`). */
export const closetSensorDoors = (it: Item): number[] => closetOf(it).sensor;

/** A sliding door of a closet: two lanes, neighbours overlap a little. */
function slidingDoor(b: B, c: Closet, k: number, mat: ReturnType<Materials['get']>): { cx: number; pitch: number } {
  const t = 0.02, plinth = 0.06, pitch = (c.W - 2 * t) / c.n;
  const cx = -c.W / 2 + t + (k + 0.5) * pitch;
  const yo = c.D / 2 - 0.065 + (k % 2) * 0.03;
  b.box(cx - pitch / 2 - (k > 0 ? 0.03 : 0), yo - 0.011, cx + pitch / 2 + (k < c.n - 1 ? 0.03 : 0), yo + 0.011, plinth + 0.005, c.H - t, mat);
  return { cx, pitch };
}

/** The sensor doors as parts of their own (kind slide, the item's entity), for the viewer to slide. */
export function closetSensorNodes(it: Item, mats: Materials, name: string, make: (m: Mesh) => B): SceneNode[] {
  const c = closetOf(it);
  const doorM = mats.get((it.material as string | undefined) ?? 'white');
  return c.sensor.map((k) => {
    const mesh = new Mesh();
    const { pitch } = slidingDoor(make(mesh), c, k, doorM);
    return { name: `${name} door ${c.n - k}`, mesh, loc: [0, 0, 0] as [number, number, number],
             extras: { entity_id: it.entity, kind: 'slide', slide: Math.round((k < c.n - 1 ? pitch : -pitch) * 1000) / 1000 } };
  });
}

export function closet(b: B, it: Item): void {
  const c = closetOf(it);
  const { W, D, H } = c;
  const frame = b.M.get((it.frame as string | undefined) ?? 'white');
  const doorM = b.M.get((it.material as string | undefined) ?? 'white');
  const black = b.M.get('black'), steel = b.M.get('steel');
  const { n, sliding } = c;
  const t = 0.02, plinth = 0.06, pitch = (W - 2 * t) / n;
  b.box(-W / 2, -D / 2, W / 2, D / 2 - 0.08, plinth, H, frame);           // carcass, one block
  b.box(-W / 2, -D / 2 + 0.03, W / 2, D / 2 - 0.03, 0, plinth, black);
  for (let k = 0; k < n; k++) {
    const cx = -W / 2 + t + (k + 0.5) * pitch;
    if (sliding) {
      if (!c.sensor.includes(k)) slidingDoor(b, c, k, doorM);   // sensor doors are parts of their own
    } else {
      b.box(cx - pitch / 2 + 0.002, D / 2 - 0.08, cx + pitch / 2 - 0.002, D / 2, plinth + 0.005, H - t, doorM);
      const hx = cx + (k % 2 ? -1 : 1) * (pitch / 2 - 0.04);
      b.box(hx - 0.008, D / 2, hx + 0.008, D / 2 + 0.025, 0.85, 1.25, steel);
    }
  }
}
