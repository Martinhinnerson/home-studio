// Built-in storage that varies from house to house, kept simple on purpose (#125): a kitchen run and a closet.
// Same conventions as furniture-shapes.ts: centred on (0, 0), base at z 0, length along x, back at -y, fronts to +y.
//
// kitchen: size [length, depth, height with wall units]; `units` (fronts in the base row: a count, or a list of widths
//   from the left, each a number or {w, kind: drawers|tall|corner|door, drawers}), `handle` (bar, knob or none), `plinth` (toe kick height), `counter` (worktop top height),
//   `sink`, `hob` (drawn on the worktop: true at the left end seen from the front, `right` at the other), `upper` (wall units), `material` (fronts), `upper_material` (the wall units' fronts, default `material`), `worktop` (material).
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

/** What a base unit of a kitchen run is (#222): `door` (a door, the default), `drawers` (a stack of drawer fronts),
 *  `tall` (a tall cabinet from the plinth to the wall units' top, no worktop over it) or `corner` (a blind corner:
 *  a plain panel where another run meets this one, no handle); a `filler` is the panel left over at the right. */
export type KitchenUnitKind = 'door' | 'drawers' | 'tall' | 'corner' | 'filler';
export const KITCHEN_UNIT_KINDS = ['door', 'drawers', 'tall', 'corner', 'filler'] as const;
/** The hob's middle along the run, from its middle (+x is the left seen from the front). */
const hobX = (L: number, hob: unknown) => (hob === 'right' ? -1 : 1) * (L / 2 - 0.45);
export interface KitchenUnit { cx: number; w: number; kind: KitchenUnitKind; drawers: number }

/** A width of `units` (a number or {w, kind, drawers}), or NaN. */
const unitWidth = (u: unknown): number => (typeof u === 'number' ? u : u && typeof u === 'object' ? Number((u as Record<string, unknown>).w) : NaN);

/** A kitchen run's base units from its -x end: `units` a count (equal door fronts) or a list from the left as seen
 *  from the front (its +x end) of widths in metres or {w, kind: door|drawers|tall|corner, drawers}; a shorter list
 *  leaves a filler panel without a handle at the right. */
export function kitchenUnits(L: number, units: unknown): KitchenUnit[] {
  if (Array.isArray(units) && units.length) {
    const out: KitchenUnit[] = [];
    let x = L / 2;
    for (const u of units) {
      const w = unitWidth(u), o = u && typeof u === 'object' ? u as Record<string, unknown> : {};
      const kind = (KITCHEN_UNIT_KINDS as readonly string[]).includes(String(o.kind)) ? o.kind as KitchenUnitKind : 'door';
      const x1 = Math.max(-L / 2, x - w);
      out.push({ cx: (x1 + x) / 2, w: x - x1, kind, drawers: kind === 'drawers' ? Math.round(num(o.drawers, 3)) : 0 });
      x = x1;
      if (x <= -L / 2 + 1e-6) break;
    }
    if (x > -L / 2 + 0.005) out.push({ cx: (x - L / 2) / 2, w: x + L / 2, kind: 'filler', drawers: 0 });
    return out.reverse();
  }
  const n = Math.max(1, Math.round(num(units, L / 0.6))), uw = L / n;
  return Array.from({ length: n }, (_, k) => ({ cx: -L / 2 + (k + 0.5) * uw, w: uw, kind: 'door' as const, drawers: 0 }));
}

/** A kitchen run's fronts, [centre x, width, has a handle], from its -x end (see kitchenUnits). */
export function kitchenFronts(L: number, units: unknown): [number, number, boolean][] {
  return kitchenUnits(L, units).map((u) => [u.cx, u.w, u.kind !== 'filler' && u.kind !== 'corner']);
}

/** Whether a run's `units` list has a unit of a kind (drawers, tall, corner): then it is built unit by unit. */
const hasKinds = (units: unknown) => Array.isArray(units) && units.some((u) => u && typeof u === 'object');

/** Why a kitchen run's own keys (`units`, `plinth`, `counter`, `handle`, `upper_material`) are wrong, or null. */
export function kitchenProblem(it: Record<string, unknown>): string | null {
  const L = num((it.size as number[] | undefined)?.[0], it.type === 'island' ? 1.8 : 2.4);
  const u = it.units;
  if (Array.isArray(u)) {
    const bad = 'units is a count or a list of front widths in metres (each 0.1 to 2), from the left as seen from the front; an entry may be {w, kind: drawers|tall|corner|door|filler, drawers}';
    if (!u.length) return bad;
    for (const e of u) {
      if (typeof e === 'number') { if (!(e >= 0.1 && e <= 2)) return bad; continue; }
      if (!e || typeof e !== 'object' || Array.isArray(e)) return bad;
      const o = e as Record<string, unknown>;
      for (const k of Object.keys(o)) if (!['w', 'kind', 'drawers'].includes(k)) return `units: '${k}' is not a key of a unit (w, kind, drawers)`;
      if (!(typeof o.w === 'number' && o.w >= (o.kind === 'filler' ? 0.001 : 0.1) && o.w <= (o.kind === 'filler' ? 12 : 2))) return 'units: each unit\'s w is its width in metres, 0.1 to 2';
      if (o.kind !== undefined && !(KITCHEN_UNIT_KINDS as readonly string[]).includes(String(o.kind))) return `units: kind is ${KITCHEN_UNIT_KINDS.join(', ')}, not ${JSON.stringify(o.kind)}`;
      if (o.drawers !== undefined && (o.kind !== 'drawers' || !(Number.isInteger(o.drawers) && (o.drawers as number) >= 1 && (o.drawers as number) <= 6))) return 'units: drawers is how many drawers a drawers unit has, 1 to 6';
      if (o.kind === 'tall' && it.type === 'island') return 'units: an island has no tall units';
    }
    const sum = u.reduce((a: number, w) => a + unitWidth(w), 0);
    if (sum > L + 0.005) return `units: the fronts add up to ${Math.round(sum * 1000) / 1000} m, more than the run's ${L} m`;
    if (hasKinds(u)) {   // a sink or hob can't stand where a tall unit has no worktop
      const tall = kitchenUnits(L, u).filter((x) => x.kind === 'tall');
      const hx = hobX(L, it.hob);
      const over = (a: number, b: number) => tall.some((x) => a < x.cx + x.w / 2 - 1e-6 && b > x.cx - x.w / 2 + 1e-6);
      if (flag(it.sink, true) && over(-0.25, 0.25)) return 'units: a tall unit stands where the sink is (the middle of the run): move it to an end, or sink: false';
      if (flag(it.hob, L > 1.4) && over(hx - 0.3, hx + 0.3)) return 'units: a tall unit stands where the hob is (0.45 m from the end it is at): move it, or hob: false';
    }
  } else if (u !== undefined && u !== null && !(typeof u === 'number' && Number.isInteger(u) && u >= 1 && u <= 40)) return 'units is a count (1 to 40) or a list of front widths in metres';
  if (it.plinth !== undefined && it.plinth !== null && !(typeof it.plinth === 'number' && it.plinth >= 0 && it.plinth <= 0.3)) return 'plinth is the toe kick height, 0 to 0.3 m';
  if (it.counter !== undefined && it.counter !== null && !(typeof it.counter === 'number' && it.counter >= 0.5 && it.counter <= 1.3)) return 'counter is the worktop\'s top height, 0.5 to 1.3 m';
  if (it.handle !== undefined && it.handle !== null && !['bar', 'knob', 'none'].includes(String(it.handle))) return 'handle is bar, knob or none';
  if (it.upper_material !== undefined && it.upper_material !== null && (typeof it.upper_material !== 'string' || !it.upper_material)) return 'upper_material is the wall units\' material: a material id or "#rrggbb"';
  return null;
}

/** The stretches of a run, [x0, x1] from its -x end, not taken by tall units (where the worktop and wall units go). */
function lowSpans(L: number, units: KitchenUnit[]): [number, number][] {
  const out: [number, number][] = [];
  let x = -L / 2;
  for (const u of units) {
    if (u.kind !== 'tall') continue;
    if (u.cx - u.w / 2 > x + 1e-6) out.push([x, u.cx - u.w / 2]);
    x = u.cx + u.w / 2;
  }
  if (x < L / 2 - 1e-6) out.push([x, L / 2]);
  return out;
}

/** Whether a run in one piece has wall units. */
export const hasWallUnits = (it: Item): boolean => it.type !== 'island' && flag(it.upper, true) && size(it, 2.4, 0.62, 2.2)[2] > 1.6;

/** Where a run's wall units begin, above its base. */
const WALL_UNITS_FROM = 1.45;

/** The key that paints the part of a kitchen run at a point on it (#1000): `upper_material` a wall unit, `worktop` the
 *  worktop, `material` a front of the base or a tall unit. Told from the place, not from a mesh: a run without
 *  `upper_material` draws its wall units and its fronts as one. `it` with its component's keys; `p` in the plan's
 *  metres, its height from the floor the run stands on. */
export function kitchenPartAt(it: Item, p: [number, number, number]): 'material' | 'upper_material' | 'worktop' {
  const [L] = size(it, 2.4, 0.62, 2.2), z = p[2] - num(it.z, 0), ct = num(it.counter, 0.91), e = 0.003;
  const r = (num(it.rot, 0) * Math.PI) / 180, dx = p[0] - num(it.at?.[0], 0), dy = p[1] - num(it.at?.[1], 0);
  const x = dx * Math.cos(r) + dy * Math.sin(r);                   // along the run, from its middle
  if (hasKinds(it.units) && kitchenUnits(L, it.units).some((u) => u.kind === 'tall' && Math.abs(x - u.cx) <= u.w / 2 + e)) return 'material';
  if (hasWallUnits(it) && z >= WALL_UNITS_FROM - e) return 'upper_material';
  return z >= ct - 0.04 - e ? 'worktop' : 'material';
}

export function kitchen(b: B, it: Item): void {
  const [L, D, H] = size(it, 2.4, 0.62, 2.2);
  const front = b.M.get((it.material as string | undefined) ?? 'cabinet');
  const top = b.M.get((it.worktop as string | undefined) ?? 'worktop');
  const upper = it.upper_material == null ? front : b.M.get(String(it.upper_material));    // #1000
  const steel = b.M.get('steel'), black = b.M.get('black'), grey = b.M.get('grey');
  const handle = String(it.handle ?? 'none');
  const yb = D / 2, gap = 0.003, plinth = num(it.plinth, 0.1);
  const ct = num(it.counter, 0.91);                                // the worktop's top; 4 cm thick on the carcass
  // a height `off` from the worktop's top; without `counter` the same literal as before it existed, so old files build byte for byte
  const zc = (off: number, literal: number) => (it.counter == null ? literal : ct + off);
  const body = zc(-0.04, 0.87);
  const units = kitchenUnits(L, it.units);
  const kinds = hasKinds(it.units);
  // unit by unit (#222) only when a unit has a kind; else the run is one carcass and one worktop, as it always was
  const spans: [number, number][] = kinds ? lowSpans(L, units) : [[-L / 2, L / 2]];
  const wall = hasWallUnits(it);
  const tallTop = wall ? H : Math.max(2.0, H);
  for (const [x0, x1] of spans) b.box(x0, -D / 2, x1, yb - 0.02, plinth, body, front);
  if (plinth > 0) b.box(-L / 2, -D / 2 + 0.05, L / 2, yb - 0.06, 0, plinth, black);
  for (const [x0, x1] of spans) b.box(x0, -D / 2, x1, yb + 0.008, body, ct, top);
  const hz = zc(-0.11, 0.8);              // handles 7 cm under the worktop
  const bar = (cx: number, uw: number, z0: number, z1: number) => b.box(cx - Math.min(0.16, uw * 0.4), yb + 0.004, cx + Math.min(0.16, uw * 0.4), yb + 0.028, z0, z1, steel);
  for (const u of units) {
    const { cx, w: uw } = u;
    if (u.kind === 'tall') {             // a tall cabinet: carcass to the top, one door, a long upright handle
      b.box(cx - uw / 2, -D / 2, cx + uw / 2, yb - 0.02, plinth, tallTop, front);
      b.box(cx - uw / 2 + gap, yb - 0.02, cx + uw / 2 - gap, yb + 0.004, plinth + 0.005, tallTop - 0.005, front);
      if (handle === 'bar') b.box(cx - uw / 2 + 0.05, yb + 0.004, cx - uw / 2 + 0.07, yb + 0.028, 0.9, 1.3, steel);
      else if (handle === 'knob') b.box(cx - uw / 2 + 0.048, yb + 0.004, cx - uw / 2 + 0.072, yb + 0.03, 1.05, 1.074, steel);
      continue;
    }
    if (u.kind === 'drawers') {          // drawer fronts stacked from the plinth to the worktop, a handle near each top
      const n = Math.max(1, u.drawers), z0 = plinth + 0.005, z1 = body - 0.005, dh = (z1 - z0) / n;
      for (let k = 0; k < n; k++) {
        const a = z0 + k * dh, c = z0 + (k + 1) * dh;
        b.box(cx - uw / 2 + gap, yb - 0.02, cx + uw / 2 - gap, yb + 0.004, a + (k ? gap : 0), c - (k < n - 1 ? gap : 0), front);
        if (handle === 'bar') bar(cx, uw, c - 0.07, c - 0.056);
        else if (handle === 'knob') b.box(cx - 0.012, yb + 0.004, cx + 0.012, yb + 0.03, c - 0.075, c - 0.051, steel);
      }
      continue;
    }
    b.box(cx - uw / 2 + gap, yb - 0.02, cx + uw / 2 - gap, yb + 0.004, plinth + 0.005, body - 0.005, front);
    if (u.kind === 'filler' || u.kind === 'corner') continue;
    if (handle === 'bar') bar(cx, uw, hz, zc(-0.096, 0.814));
    else if (handle === 'knob') b.box(cx - 0.012, yb + 0.004, cx + 0.012, yb + 0.03, hz - 0.005, hz + 0.019, steel);
  }
  if (flag(it.sink, true)) b.box(-0.25, -0.15, 0.25, 0.2, zc(-0.005, 0.905), zc(0.002, 0.912), steel);
  if (flag(it.hob, L > 1.4)) {
    const hx = hobX(L, it.hob);
    b.box(hx - 0.3, -0.25, hx + 0.3, 0.25, ct, zc(0.005, 0.915), black);
    for (const sx of [-0.14, 0.14]) for (const sy of [-0.12, 0.12]) b.cyl(hx + sx, sy, 0.07, zc(0.005, 0.915), zc(0.007, 0.917), grey, 0, 16);
  }
  if (wall) {
    // wall units over the worktop: equal ones along the whole run, or along each stretch between tall units
    for (const [x0, x1] of spans) {
      const len = x1 - x0;
      if (kinds && len < 0.2) continue;
      const n = Math.max(1, Math.round(len / 0.6)), w = len / n;
      for (let k = 0; k < n; k++) {
        const cx = x0 + (k + 0.5) * w;
        b.box(cx - w / 2 + gap, -D / 2, cx + w / 2 - gap, -D / 2 + 0.35, WALL_UNITS_FROM, H, upper);
      }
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

/** A kitchen run's base units in its plan symbol (#222), in the symbol's local metres ((0, 0) its back left as seen
 *  from above at rot 0, the front at y = d): unit joints at the front edge, a tall unit as a box with a cross, a
 *  blind corner with one diagonal, drawers as two short lines along the front. null when `units` has no kinds (the
 *  plan then draws its plain joints, as before). */
export function kitchenPlanMarks(w: number, d: number, units: unknown): string | null {
  if (!hasKinds(units)) return null;
  const n = (v: number) => Number(v.toFixed(5));
  const us = kitchenUnits(w, units);
  let out = '';
  us.forEach((u, k) => {
    const x0 = u.cx - u.w / 2 + w / 2, x1 = x0 + u.w;
    if (k) out += `<path d="M${n(x0)} ${n(d - 0.03)}V${n(d)}" fill="none"/>`;
    if (u.kind === 'tall') out += `<rect x="${n(x0)}" y="0" width="${n(u.w)}" height="${n(d)}" fill="#ece6da"/><path d="M${n(x0)} 0L${n(x1)} ${n(d)}M${n(x0)} ${n(d)}L${n(x1)} 0" fill="none"/>`;
    else if (u.kind === 'corner') out += `<path d="M${n(x0)} 0L${n(x1)} ${n(d)}" fill="none"/>`;
    else if (u.kind === 'drawers') {
      const a = x0 + u.w * 0.2, b = x1 - u.w * 0.2;
      out += `<path d="M${n(a)} ${n(d - 0.07)}H${n(b)}M${n(a)} ${n(d - 0.11)}H${n(b)}" fill="none"/>`;
    }
  });
  return out;
}
