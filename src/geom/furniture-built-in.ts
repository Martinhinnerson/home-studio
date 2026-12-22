// Built-in storage that varies from house to house, kept simple on purpose (#125): a kitchen run and a closet.
// Same conventions as furniture-shapes.ts: centred on (0, 0), base at z 0, length along x, back at -y, fronts to +y.
//
// kitchen: size [length, depth, height with wall units]; `units` (fronts in the base row), `handle` (bar or none),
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

export function kitchen(b: B, it: Item): void {
  const [L, D, H] = size(it, 2.4, 0.62, 2.2);
  const front = b.M.get((it.material as string | undefined) ?? 'cabinet');
  const top = b.M.get((it.worktop as string | undefined) ?? 'worktop');
  const steel = b.M.get('steel'), black = b.M.get('black'), grey = b.M.get('grey');
  const bars = String(it.handle ?? 'none') === 'bar';
  const yb = D / 2, gap = 0.003, plinth = 0.1;
  b.box(-L / 2, -D / 2, L / 2, yb - 0.02, plinth, 0.87, front);
  b.box(-L / 2, -D / 2 + 0.05, L / 2, yb - 0.06, 0, plinth, black);
  b.box(-L / 2, -D / 2, L / 2, yb + 0.008, 0.87, 0.91, top);
  const units = Math.max(1, Math.round(num(it.units, L / 0.6)));
  const uw = L / units;
  for (let k = 0; k < units; k++) {
    const cx = -L / 2 + (k + 0.5) * uw;
    b.box(cx - uw / 2 + gap, yb - 0.02, cx + uw / 2 - gap, yb + 0.004, plinth + 0.005, 0.865, front);
    if (bars) b.box(cx - Math.min(0.16, uw * 0.4), yb + 0.004, cx + Math.min(0.16, uw * 0.4), yb + 0.028, 0.80, 0.814, steel);
  }
  if (flag(it.sink, true)) b.box(-0.25, -0.15, 0.25, 0.2, 0.905, 0.912, steel);
  if (flag(it.hob, L > 1.4)) {
    const hx = L / 2 - 0.45;
    b.box(hx - 0.3, -0.25, hx + 0.3, 0.25, 0.91, 0.915, black);
    for (const sx of [-0.14, 0.14]) for (const sy of [-0.12, 0.12]) b.cyl(hx + sx, sy, 0.07, 0.915, 0.917, grey, 0, 16);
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
