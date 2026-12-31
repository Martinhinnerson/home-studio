// One kitchen cabinet at a time (#937): modules that stand side by side as in a flat-pack kitchen, beside the `kitchen`
// type, which draws a whole run at once. Centred on (0, 0), base at z 0, back at -y, fronts to +y.
//
// What makes them line up (KITCHEN_GRID): every base and tall unit has its front plane `lip` behind its size's front edge,
// the same plinth and the same worktop; bodies are 80 cm high on an 8 cm plinth under a 3 cm worktop, so the worktop is
// at 91 cm as a `kitchen` run's is; wall units hang so that their tops meet the tall units' (z 1.48 + 0.6, 0.8 or 1.0 =
// 2.08, 2.28 or 2.48 = plinth + 2.0, 2.2 or 2.4). A unit fills its width exactly: neighbours at the sum of half their
// widths meet with no gap. Fronts divide in steps of 20 cm, so drawers in one unit meet the lines of the next.
//
// The sizes are the usual metric ones of modular kitchens (bodies 60 deep, 37 for wall units; widths in steps of 20 cm,
// 30 for a pull-out): function and size only, no maker's design.
import type { B } from './furniture-shapes.ts';
import type { Item } from '../core/spec.ts';
import { Mesh, type V2, type V3 } from './mesh.ts';
import type { Material } from './materials.ts';
import { bend, tube } from './sweep.ts';
import { worktopSlab } from './kitchen-counter.ts';

export const KITCHEN_GRID = { depth: 0.62, wallDepth: 0.39, plinth: 0.08, body: 0.8, worktop: 0.03, counter: 0.91, wallZ: 1.48, lip: 0.015, front: 0.02, step: 0.2 } as const;
/** The widths such cabinets are sold in, metres. */
export const KITCHEN_WIDTHS = [0.2, 0.3, 0.4, 0.6, 0.8] as const;

export const KITCHEN_UNITS = ['base_door', 'base_drawers', 'base_oven', 'base_dishwasher', 'base_pullout', 'base_corner', 'base_open',
  'wall_door', 'wall_glass', 'wall_open', 'wall_corner', 'wall_hood', 'tall_larder', 'tall_fridge', 'tall_oven', 'worktop', 'plinth', 'panel'] as const;
export type KitchenUnitName = (typeof KITCHEN_UNITS)[number];
const G = KITCHEN_GRID;

/** The size each kind has when its item writes none. */
export const UNIT_SIZES: Record<KitchenUnitName, V3> = {
  base_door: [0.6, G.depth, G.counter], base_drawers: [0.6, G.depth, G.counter], base_oven: [0.6, G.depth, G.counter], base_dishwasher: [0.6, G.depth, G.counter],
  base_pullout: [0.3, G.depth, G.counter], base_corner: [0.88, 0.88, G.counter], base_open: [0.4, G.depth, G.counter],
  wall_door: [0.6, G.wallDepth, 0.8], wall_glass: [0.8, G.wallDepth, 0.8], wall_open: [0.4, G.wallDepth, 0.8], wall_corner: [0.65, 0.65, 0.8], wall_hood: [0.6, G.wallDepth, 0.6],
  tall_larder: [0.6, G.depth, 2.28], tall_fridge: [0.6, G.depth, 2.28], tall_oven: [0.6, G.depth, 2.28],
  worktop: [1.8, G.depth, G.worktop], plinth: [1.8, 0.02, G.plinth], panel: [0.015, G.depth, G.counter],
};
/** How high each kind hangs or lies above the floor. */
export const unitZ = (unit: string): number => (unit === 'wall_hood' ? 1.68 : unit.startsWith('wall_') ? G.wallZ : unit === 'worktop' ? 0.88 : 0);

/** How a corner cabinet meets the room (#944): two fronts at a right angle, one across the corner, or a blind one, which
 *  stands along one wall and whose hidden end the other wall's cabinets hide (base only). A blind one's size is what it
 *  takes along each wall: 1.28 × 0.68 stands along the left wall seen from the front, 0.68 × 1.28 along the right. */
export const CORNER_KINDS = ['square', 'diagonal', 'blind'] as const;
export type CornerKind = (typeof CORNER_KINDS)[number];
/** What corner cabinets are sold as, metres along each wall, the first the one a new cabinet gets. */
export const CORNER_SIZES: Record<'base' | 'wall', Partial<Record<CornerKind, readonly (readonly [number, number])[]>>> = {
  base: { square: [[0.88, 0.88], [0.9, 0.9]], diagonal: [[0.9, 0.9], [0.88, 0.88]], blind: [[1.28, 0.68]] },
  wall: { square: [[0.65, 0.65], [0.6, 0.6], [0.68, 0.68]], diagonal: [[0.6, 0.6], [0.65, 0.65], [0.68, 0.68]] },
};
export const isCorner = (unit: unknown): boolean => unit === 'base_corner' || unit === 'wall_corner';
export const cornerKind = (it: Record<string, unknown>): CornerKind => ((CORNER_KINDS as readonly unknown[]).includes(it.corner) && !(it.corner === 'blind' && it.unit === 'wall_corner') ? it.corner as CornerKind : 'square');
/** A corner cabinet's kind, how deep the rows are that it joins, and how far its fronts stand behind that. */
export function cornerFront(it: Record<string, unknown>, w: number, d: number): { kind: CornerKind; leg: number; lip: number } {
  const base = it.unit !== 'wall_corner', kind = cornerKind(it);
  return { kind, lip: base ? G.lip : 0, leg: Math.min(base ? G.depth : G.wallDepth, (kind === 'blind' ? 1 : 0.8) * Math.min(w, d)) };
}
/** What a joined worktop leaves in the drawing (src/geom/kitchen-counter.ts), never in the file: `shared` on a cabinet
 *  under one, and the slab itself. */
export interface RunTop { outline: V2[]; cuts: { kind: 'sink' | 'hob'; ring: V2[] }[]; over: string[] }
const topOf = (it: Record<string, unknown>): RunTop | null => (it.run_top && typeof it.run_top === 'object' ? it.run_top as RunTop : null);

export const FRONT_STYLES = ['flat', 'framed'] as const;
export const unitOf = (it: Record<string, unknown>): KitchenUnitName => ((KITCHEN_UNITS as readonly unknown[]).includes(it.unit) ? it.unit as KitchenUnitName : 'base_door');
const isBase = (u: string): boolean => u.startsWith('base_');
const on = (v: unknown): boolean => v === true || v === 'right' || v === 'true' || v === 1;
const count = (it: Record<string, unknown>): number => { const n = Math.round(Number(it.drawers ?? 3)); return Number.isFinite(n) ? Math.min(6, Math.max(1, n)) : 3; };

/** Why a kitchen unit's own keys are wrong, or null. */
export function kitchenUnitProblem(it: Record<string, unknown>): string | null {
  const bad = (k: string, list: readonly string[]) => (it[k] !== undefined && it[k] !== null && !list.includes(String(it[k])) ? `${k} is ${list.join(', ')}, not ${JSON.stringify(it[k])}` : null);
  const d = it.drawers, p = it.plinth;
  return bad('unit', KITCHEN_UNITS) ?? bad('front_style', FRONT_STYLES) ?? bad('handle', ['bar', 'knob', 'none']) ?? bad('hinge', ['left', 'right']) ?? bad('corner', CORNER_KINDS)
    ?? (it.corner === 'blind' && it.unit === 'wall_corner' ? 'corner blind is for a base cabinet: a wall one is square or diagonal' : null)
    ?? bad('downdraft', ['true', 'false']) ?? bad('microwave', ['true', 'false'])
    ?? (d !== undefined && d !== null && !(Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 6) ? 'drawers is how many drawers it has, 1 to 6' : null)
    ?? (p !== undefined && p !== null && !(typeof p === 'number' && p >= 0 && p <= 0.3) ? 'plinth is the toe kick height, 0 to 0.3 m' : null);
}

/** Where `n` drawer fronts divide a front, as shares from the bottom: three are one deep and two shallow, so that they
 *  meet the lines of two and of four; else equal. */
export const drawerShares = (n: number): number[] => (n === 3 ? [0, 0.5, 0.75, 1] : Array.from({ length: n + 1 }, (_, i) => i / n));

interface Look { door: Material; body: Material; top: Material | null; metal: Material; black: Material; grey: Material; glass: Material; framed: boolean; handle: string }
type Pull = 'top' | 'left' | 'right' | 'low-left' | 'low-right' | null;

/** A front between x0..x1 and z0..z1 whose face is at y = yf, with its handle. `glass`: a frame with a pane. */
function front(m: Mesh, L: Look, x0: number, x1: number, z0: number, z1: number, yf: number, pull: Pull, glass = false): void {
  const g = 0.0015, a = x0 + g, b = x1 - g, c = z0 + g, d = z1 - g, back = yf - G.front, w = b - a, h = d - c;
  const rail = Math.min(0.06, w * 0.28, h * 0.3);
  if ((L.framed || glass) && w > 0.12 && h > 0.12) {
    m.box(a, back, a + rail, yf, c, d, L.door);
    m.box(b - rail, back, b, yf, c, d, L.door);
    m.box(a + rail, back, b - rail, yf, c, c + rail, L.door);
    m.box(a + rail, back, b - rail, yf, d - rail, d, L.door);
    m.box(a + rail, glass ? back + 0.006 : back, b - rail, glass ? back + 0.01 : yf - 0.007, c + rail, d - rail, glass ? L.glass : L.door);
  } else m.box(a, back, b, yf, c, d, L.door);
  if (!pull || L.handle === 'none') return;
  const across = pull === 'top', low = pull.startsWith('low'), inset = Math.min(0.035, rail / 2 + 0.005);
  const px = across ? (a + b) / 2 : pull.endsWith('left') ? b - inset : a + inset;          // left as seen from the front is +x
  const half = Math.min(0.08, (across ? w : h) * 0.3), y = yf + 0.026;
  const pz = across ? d - Math.min(0.045, h * 0.25) : low ? c + 0.04 + half : d - 0.04 - half;
  if (L.handle === 'knob') return m.hcyl(px, yf + 0.013, across && h < 0.25 ? (c + d) / 2 : pz, 0.013, 0.026, L.metal, 'y', 10);
  if (across) m.hcyl(px, y, pz, 0.006, half * 2 + 0.02, L.metal, 'x', 8); else m.cyl(px, y, 0.006, pz - half - 0.01, pz + half + 0.01, L.metal, 8);
  for (const s of [-half, half]) {
    const x = across ? px + s : px, z = across ? pz : pz + s;
    m.box(x - 0.004, yf, x + 0.004, y, z - 0.004, z + 0.004, L.metal);
  }
}

/** One door, or two when it is wider than 60 cm; the handles up at a base unit's top, down at a wall unit's foot. */
function doors(m: Mesh, L: Look, x0: number, x1: number, z0: number, z1: number, yf: number, low: boolean, hinge: unknown, glass = false): void {
  const pull = (side: 'left' | 'right') => (low ? `low-${side}` : side) as Pull, c = (x0 + x1) / 2;
  if (x1 - x0 > 0.601) {
    front(m, L, x0, c, z0, z1, yf, pull('left'), glass);
    front(m, L, c, x1, z0, z1, yf, pull('right'), glass);
  } else front(m, L, x0, x1, z0, z1, yf, pull(hinge === 'right' ? 'left' : 'right'), glass);
}

function drawers(m: Mesh, L: Look, x0: number, x1: number, z0: number, z1: number, yf: number, shares: number[]): void {
  for (let i = 0; i + 1 < shares.length; i++) front(m, L, x0, x1, z0 + (z1 - z0) * shares[i]!, z0 + (z1 - z0) * shares[i + 1]!, yf, 'top');
}

/** An open body: sides, back, bottom, top and shelves. */
export function openBody(m: Mesh, mat: Material, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, shelves: number, t = 0.018): void {
  m.box(x0, y0, x0 + t, y1, z0, z1, mat);
  m.box(x1 - t, y0, x1, y1, z0, z1, mat);
  m.box(x0 + t, y0, x1 - t, y0 + 0.006, z0, z1, mat);
  for (let i = 0; i < shelves + 2; i++) {
    const z = z0 + ((z1 - z0 - t) * i) / (shelves + 1), inner = i > 0 && i < shelves + 1;
    m.box(x0 + t, y0 + 0.006, x1 - t, y1 - (inner ? 0.012 : 0), z, z + t, mat);
  }
}

/** A built-in oven's front: a control strip, a dark door and its handle. */
function ovenFront(m: Mesh, L: Look, x0: number, x1: number, z0: number, z1: number, yf: number): void {
  const a = x0 + 0.002, b = x1 - 0.002, h = z1 - z0, w = b - a, cx = (a + b) / 2, strip = Math.min(0.1, h * 0.24), zs = z1 - strip;
  m.box(a, yf - G.front, b, yf, zs, z1 - 0.002, L.metal);
  m.box(a, yf - G.front, b, yf, z0 + 0.002, zs - 0.003, L.black);
  m.box(a + 0.06, yf, b - 0.06, yf + 0.001, z0 + 0.06, zs - 0.09, L.grey);
  m.hcyl(cx, yf + 0.032, zs - 0.04, 0.008, w * 0.78, L.metal, 'x', 8);
  for (const s of [-0.34, 0.34]) m.box(cx + s * w - 0.005, yf, cx + s * w + 0.005, yf + 0.03, zs - 0.045, zs - 0.035, L.metal);
  m.box(cx - 0.05, yf, cx + 0.05, yf + 0.001, z1 - strip * 0.72, z1 - strip * 0.28, L.black);
  for (const s of [-0.36, 0.36]) m.hcyl(cx + s * w, yf + 0.009, z1 - strip / 2, Math.min(0.017, strip * 0.3), 0.018, L.black, 'y', 12);
}

/** A built-in microwave's front (#1030): a dark door with its window on the left, the controls in a strip on the right. */
function microFront(m: Mesh, L: Look, x0: number, x1: number, z0: number, z1: number, yf: number): void {
  const a = x0 + 0.002, b = x1 - 0.002, c = z0 + 0.002, d = z1 - 0.002, xs = b - Math.min(0.13, (b - a) * 0.24);
  m.box(a, yf - G.front, xs - 0.002, yf, c, d, L.black);
  m.box(xs, yf - G.front, b, yf, c, d, L.metal);
  m.box(a + 0.05, yf, xs - 0.05, yf + 0.001, c + 0.05, d - 0.05, L.grey);
  const mx = (xs + b) / 2;
  m.box(mx - 0.03, yf, mx + 0.03, yf + 0.001, d - 0.08, d - 0.04, L.black);
  m.hcyl(mx, yf + 0.009, (c + d) / 2 + 0.02, Math.min(0.02, (b - xs) * 0.25), 0.018, L.black, 'y', 12);
  m.box(mx - 0.025, yf, mx + 0.025, yf + 0.004, c + 0.05, c + 0.075, L.black);
}

const SINK_DEEP = 0.17;
/** The bowl's opening in a worktop w wide and d deep: x0, y0, x1, y1. */
export function sinkBowl(w: number, d: number): [number, number, number, number] {
  const bw = Math.min(0.5, w - 0.12), bd = Math.min(0.38, d * 0.62), cy = d * 0.03;
  return [-bw / 2, cy - bd / 2, bw / 2, cy + bd / 2];
}

/** Half the size of the hob's plate on a cabinet w wide and d deep. */
const hobHalf = (w: number, d: number): V2 => [Math.min(0.58, w - 0.06) / 2, Math.min(0.5, d * 0.8) / 2];
const hasSink = (it: Record<string, unknown>, w: number) => isBase(unitOf(it)) && !isCorner(it.unit) && on(it.sink) && w > 0.3;
/** The hole a cabinet's sink or hob needs in its worktop, in its own axes: x0, y0, x1, y1. A hob's plate covers its hole by 1 cm. */
export function cutOut(it: Record<string, unknown>, w: number, d: number): { kind: 'sink' | 'hob'; box: [number, number, number, number] } | null {
  if (hasSink(it, w)) return { kind: 'sink', box: sinkBowl(w, d) };
  if (!isBase(unitOf(it)) || isCorner(it.unit) || !on(it.hob)) return null;
  const [hw, hd] = hobHalf(w, d);
  return hw > 0.02 ? { kind: 'hob', box: [-hw + 0.01, -hd + 0.01, hw - 0.01, hd - 0.01] } : null;
}

/** The bowl and its tap; `slab`: with its own piece of worktop round it. */
function sinkTop(m: Mesh, L: Look, w: number, d: number, z0: number, z1: number, slab: boolean): void {
  const [x0, y0, x1, y1] = sinkBowl(w, d), top = L.top!, s = L.metal, zb = z1 - SINK_DEEP;
  if (slab) {
    m.box(-w / 2, -d / 2, w / 2, y0, z0, z1, top);
    m.box(-w / 2, y1, w / 2, d / 2, z0, z1, top);
    m.box(-w / 2, y0, x0, y1, z0, z1, top);
    m.box(x1, y0, w / 2, y1, z0, z1, top);
  }
  const r = 0.014, zr = z1 + 0.002;                                            // the rim, 2 mm up, and the bowl's inside
  m.box(x0 - r, y0 - r, x1 + r, y0, z1, zr, s); m.box(x0 - r, y1, x1 + r, y1 + r, z1, zr, s);
  m.box(x0 - r, y0, x0, y1, z1, zr, s); m.box(x1, y0, x1 + r, y1, z1, zr, s);
  m.surface([[x0, y0, zb], [x1, y0, zb], [x1, y1, zb], [x0, y1, zb], [x0, y0, zr], [x1, y0, zr], [x1, y1, zr], [x0, y1, zr]],
    [[0, 1, 2, 3], [0, 4, 5, 1], [2, 6, 7, 3], [1, 5, 6, 2], [3, 7, 4, 0]], s);
  m.cyl(0, (y0 + y1) / 2, 0.03, zb, zb + 0.003, L.grey, 12);
  const ty = (-d / 2 + y0) / 2, H = z1 + 0.3;
  m.cyl(0, ty, 0.022, z1, z1 + 0.03, s, 12);
  tube(m, [[0, ty, z1 + 0.03], ...bend([0, ty, H - 0.08], [0, ty, H], [0, ty + 0.08, H], 3), ...bend([0, ty + 0.1, H], [0, ty + 0.18, H], [0, ty + 0.18, H - 0.09], 3)], 0.011, s, 8);
  m.box(0.02, ty - 0.006, 0.075, ty + 0.006, z1 + 0.018, z1 + 0.028, s);
}

/** The hob; `downdraft` (#1030): its own extractor, a grille from front to back between the zones, so no hood over it. */
function hobOn(m: Mesh, L: Look, w: number, d: number, z: number, downdraft: boolean): void {
  const [hw, hd] = hobHalf(w, d), out = downdraft ? 0.62 : 0.5;
  m.box(-hw, -hd, hw, hd, z, z + 0.006, L.black);
  for (const [x, y, r] of [[-out, -0.42, 0.075], [out, -0.42, 0.09], [-out, 0.42, 0.09], [out, 0.42, 0.075]] as const) m.cyl(x * hw, y * hd, Math.min(r, hw * (downdraft ? 0.3 : 0.36)), z + 0.006, z + 0.0072, L.grey, 16);
  if (!downdraft) return;
  const gw = Math.min(0.045, hw * 0.16);
  m.box(-gw, -hd + 0.03, gw, hd - 0.03, z + 0.006, z + 0.0075, L.metal);
  for (let y = -hd + 0.05; y < hd - 0.045; y += 0.025) m.box(-gw + 0.006, y, gw - 0.006, y + 0.012, z + 0.0075, z + 0.008, L.black);
}

/** A corner cabinet: its back corner at (-x, -y), the rows it joins going to +x and to +y. */
function cornerUnit(m: Mesh, L: Look, it: Item, w: number, d: number, h: number, plinth: number, shared: boolean): void {
  const X = w / 2, Y = d / 2, base = it.unit !== 'wall_corner', { kind, leg, lip } = cornerFront(it, w, d), low = base ? '' : 'low-';
  const xf = -X + leg - lip, yf = -Y + leg - lip, z0 = base ? plinth : 0, z1 = base ? h - G.worktop : h, k = G.front;
  const shape = (x: number, y: number): V2[] => (kind === 'diagonal' ? [[-X, -Y], [X, -Y], [X, y], [x, Y], [-X, Y]] : [[-X, -Y], [X, -Y], [X, y], [x, y], [x, Y], [-X, Y]]);
  // across the corner, `in` behind the front plane is further along both sides
  const behind = (v: number) => (kind === 'diagonal' ? v * Math.SQRT2 : v);
  m.slab(shape(xf - behind(k), yf - behind(k)), z0, z1, L.body);
  if (base && plinth > 0) m.slab(shape(xf - 0.05, yf - 0.05), 0, plinth, L.black);
  if (base && L.top && !shared) m.slab(shape(-X + leg, -Y + leg), z1, h, L.top);
  if (kind === 'diagonal') {
    const face = new Mesh(), long = Math.hypot(X - xf, Y - yf) / 2;
    front(face, L, -long, long, z0, z1, 0, `${low}${it.hinge === 'right' ? 'left' : 'right'}` as Pull);
    return m.add(face, [(X + xf) / 2, (Y + yf) / 2, 0], (Math.atan2(yf - Y, X - xf) * 180) / Math.PI);
  }
  // a blind one has its door past what the other row hides, and a filler on each side of the inner corner
  const alongX = kind !== 'blind' || w >= d, alongY = kind !== 'blind' || w < d, hidden = Math.min(w, d);
  const xDoor = kind === 'blind' && alongX ? -X + hidden : xf, yDoor = kind === 'blind' && alongY ? -Y + hidden : yf;
  if (kind === 'blind') m.box(xf + 0.0015, yf - k, alongX ? xDoor : X, yf, z0 + 0.0015, z1 - 0.0015, L.door);
  if (alongX && X - xDoor > 0.01) front(m, L, xDoor, X, z0, z1, yf, `${low}left` as Pull);
  const side = new Mesh(), half = (Y - yDoor) / 2;
  if (alongY && half > 0.005) front(side, L, -half, half, z0, z1, 0, `${low}right` as Pull);
  m.add(side, [xf, yDoor + half, 0], -90);
  if (kind === 'blind') m.box(xf - k, yf + 0.0015, xf, alongY ? yDoor : Y, z0 + 0.0015, z1 - 0.0015, L.door);
}

export function kitchenUnit(b: B, it: Item): void {
  const unit = unitOf(it), size = (it.size ?? []) as number[];
  const [w, d, h] = UNIT_SIZES[unit].map((v, i) => (Number(size[i]) > 0 ? Number(size[i]) : v)) as V3;
  const m = b.mesh, get = (k: string, fallback: string) => b.M.get((it[k] as string | undefined) ?? fallback);
  const door = get('material', 'cabinet'), none = it.worktop === 'none' || (it.worktop as unknown) === false;
  const L: Look = { door, body: it.frame ? get('frame', 'white') : door, top: none ? null : get('worktop', 'worktop'), metal: get('metal', 'steel'),
    black: b.M.get('black'), grey: b.M.get('grey'), glass: b.M.get('glass'), framed: it.front_style === 'framed', handle: String(it.handle ?? 'bar') };
  const X = w / 2, Y = d / 2, plinth = Math.min(it.plinth == null ? G.plinth : Math.max(0, Number(it.plinth) || 0), h / 2);

  const joined = topOf(it), shared = it.run_top === 'shared';      // under a worktop it shares with its neighbours (#944)
  if (joined) return worktopSlab(m, joined, 0, h, L.top ?? b.M.get('worktop'));
  if (unit === 'worktop') return m.box(-X, -Y, X, Y, 0, h, L.top ?? b.M.get('worktop'));
  if (unit === 'plinth') return m.box(-X, -Y, X, Y, 0, h, it.material ? door : L.black);
  if (unit === 'panel') return m.box(-X, -Y, X, Y - (d > 0.45 ? G.lip : 0), 0, h, door);

  if (isCorner(unit)) return cornerUnit(m, L, it, w, d, h, plinth, shared);

  if (unit.startsWith('wall_')) {
    const back = Y - G.front, shelves = Math.max(1, Math.round(h / 0.36) - 1);
    if (unit === 'wall_open') return openBody(m, L.door, -X, -Y, X, Y, 0, h, shelves);
    if (unit === 'wall_glass') { openBody(m, L.body, -X, -Y, X, back, 0, h, shelves); return doors(m, L, -X, X, 0, h, Y, true, it.hinge, true); }
    const hood = unit === 'wall_hood' ? 0.05 : 0;
    m.box(-X, -Y, X, back, hood, h, L.body);
    doors(m, L, -X, X, hood, h, Y, true, it.hinge);
    if (hood) {
      m.box(-X, -Y, X, Y, 0.012, hood, L.metal);
      m.box(-X + 0.05, -Y + 0.05, X - 0.05, Y - 0.05, 0, 0.012, L.grey);
      m.box(-0.09, Y, 0.09, Y + 0.003, 0.024, 0.038, L.black);
    }
    return;
  }

  const yf = Y - G.lip, back = yf - G.front;
  if (plinth > 0) m.box(-X, -Y + 0.02, X, yf - 0.05, 0, plinth, L.black);
  if (!isBase(unit)) {                               // tall: from the plinth to the top, fronts in the base units' lines
    const at = (v: number) => plinth + v * Math.min(1, (h - plinth) / 2);      // lower than 2 m: everything comes closer
    m.box(-X, -Y, X, back, plinth, h, L.body);
    if (unit === 'tall_oven') {
      drawers(m, L, -X, X, plinth, at(0.6), yf, [0, 2 / 3, 1]);
      ovenFront(m, L, -X, X, at(0.6), at(1.2), yf);
      // a microwave over the oven (`microwave: true`, #1030); without one the doors come down to the oven
      const micro = on(it.microwave);
      if (micro) microFront(m, L, -X, X, at(1.2), at(1.6), yf);
      doors(m, L, -X, X, at(micro ? 1.6 : 1.2), h, yf, true, it.hinge);
    } else {
      const split = at(unit === 'tall_fridge' ? 0.8 : 1.4);
      doors(m, L, -X, X, plinth, split, yf, false, it.hinge);
      doors(m, L, -X, X, split, h, yf, true, it.hinge);
    }
    return;
  }

  const z1 = h - G.worktop, sink = on(it.sink) && !!L.top && w > 0.3, hob = on(it.hob) && !!L.top && !sink;
  if (unit === 'base_open') openBody(m, L.door, -X, -Y, X, yf, plinth, z1, 1);
  else if (sink) {                                   // the bowl hangs in the body, whose top is left out
    const zt = z1 - SINK_DEEP, t = 0.018;
    m.box(-X, -Y, X, back, plinth, zt, L.body);
    m.box(-X, -Y, -X + t, back, zt, z1, L.body); m.box(X - t, -Y, X, back, zt, z1, L.body);
    m.box(-X + t, -Y, X - t, -Y + 0.006, zt, z1, L.body);
  } else m.box(-X, -Y, X, back, plinth, z1, L.body);
  if (unit === 'base_drawers') drawers(m, L, -X, X, plinth, z1, yf, drawerShares(count(it)));
  else if (unit === 'base_door') doors(m, L, -X, X, plinth, z1, yf, false, it.hinge);
  else if (unit === 'base_pullout' || unit === 'base_dishwasher') front(m, L, -X, X, plinth, z1, yf, 'top');
  else if (unit === 'base_oven') {
    front(m, L, -X, X, plinth, plinth + (z1 - plinth) / 4, yf, 'top');
    ovenFront(m, L, -X, X, plinth + (z1 - plinth) / 4, z1, yf);
  }
  if (sink) sinkTop(m, L, w, d, z1, h, !shared); else if (L.top && !shared) m.box(-X, -Y, X, Y, z1, h, L.top);
  if (hob) hobOn(m, L, w, d, h, on(it.downdraft));
}

/** A joined worktop's outline in the plan (#944), in its first cabinet's axes: over the cabinets, which draw the rest. */
export function worktopPlan(top: RunTop): string {
  return `<path d="M${top.outline.map((p) => p.map((v) => Number(v.toFixed(4))).join(' ')).join('L')}Z" fill="none"/>`;
}

/** Its plan symbol in local metres ((0, 0) its back left, the front at y = d). What hangs over the cut is dashed. */
export function kitchenUnitPlan(w: number, d: number, it: Partial<Item> | undefined): string {
  const unit = unitOf(it ?? {}), n = (v: number) => Number(v.toFixed(4)), paper = '#faf9f5', dash = ' stroke-dasharray=".05 .035"';
  const rect = (x: number, y: number, a: number, c: number, fill = 'none', r = 0) => `<rect x="${n(x)}" y="${n(y)}" width="${n(a)}" height="${n(c)}" rx="${r}" fill="${fill}"/>`;
  const line = (p: string, dashed = false) => `<path d="${p}" fill="none"${dashed ? dash : ''}/>`;
  const wall = unit.startsWith('wall_');
  const shared = it?.run_top === 'shared', bare = shared ? ' stroke="none"' : '';     // one outline is drawn round the whole worktop (#944)
  if (isCorner(unit)) {
    const { kind, leg } = cornerFront(it ?? {}, w, d), diagonal = kind === 'diagonal', f = leg - 0.035;
    const body = `<path d="M0 0H${n(w)}V${n(leg)}${diagonal ? '' : `H${n(leg)}`}L${n(leg)} ${n(d)}H0Z" fill="${paper}"${wall ? ` fill-opacity=".35"${dash}` : bare}/>`;
    let marks = `M0 0L${n(diagonal ? (leg + w) / 2 : leg)} ${n(diagonal ? (leg + d) / 2 : leg)}`;
    if (shared) marks += `M${n(w)} ${n(f)}${diagonal ? '' : `H${n(f)}`}L${n(f)} ${n(d)}M${n(f)} ${n(d)}H${n(leg)}`;
    if (kind === 'blind') marks += w >= d ? `M${n(d)} ${n(f)}V${n(leg)}` : `M${n(f)} ${n(w)}H${n(leg)}`;
    return body + line(marks, wall);
  }
  const crossed = `M0 0L${n(w)} ${n(d)}M0 ${n(d)}L${n(w)} 0`;
  if (wall) return `<rect x="0" y="0" width="${n(w)}" height="${n(d)}" fill="${paper}" fill-opacity=".35"${dash}/>` + line(unit === 'wall_hood' ? crossed : `M0 ${n(d)}L${n(w)} 0`, true);
  if (unit.startsWith('tall_')) return rect(0, 0, w, d, '#ece6da') + line(crossed);
  if (!isBase(unit)) return rect(0, 0, w, d, paper);
  let out = (shared ? `<rect x="0" y="0" width="${n(w)}" height="${n(d)}" fill="${paper}" stroke="none"/>` : rect(0, 0, w, d, paper)) + line(`M0 ${n(d - 0.035)}H${n(w)}${shared ? `M0 ${n(d - 0.035)}V${n(d)}` : ''}`);
  const top = it?.worktop !== 'none', sink = on(it?.sink) && top && w > 0.3, hob = on(it?.hob) && top && !sink;
  if (sink) {
    const [x0, y0, x1, y1] = sinkBowl(w, d);
    out += rect(x0 + w / 2, y0 + d / 2, x1 - x0, y1 - y0, '#e5eeee', 0.04) + `<circle cx="${n(w / 2)}" cy="${n((y0 + y1) / 2 + d / 2)}" r=".025" fill="none"/>` + line(`M${n(w / 2)} ${n(y0 + d / 2 - 0.05)}v.12`);
  } else if (hob) {
    const hw = Math.min(0.58, w - 0.06), hd = Math.min(0.5, d * 0.8);
    out += rect((w - hw) / 2, (d - hd) / 2, hw, hd, 'none', 0.02);
    const dd = on(it?.downdraft), gx = Math.min(0.045, hw * 0.08);
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) out += `<circle cx="${n(w / 2 + sx * hw * (dd ? 0.31 : 0.25))}" cy="${n(d / 2 + sy * hd * 0.21)}" r="${n(Math.min(dd ? 0.07 : 0.08, hw * (dd ? 0.15 : 0.17)))}" fill="none"/>`;
    if (dd) out += rect(w / 2 - gx, (d - hd) / 2 + 0.03, gx * 2, hd - 0.06);           // the extractor's grille
  } else if (unit === 'base_dishwasher') out += line([1, 2, 3, 4, 5].map((i) => `M${n(w * (0.14 + i * 0.12))} ${n(d * 0.2)}V${n(d * 0.66)}`).join(''));
  else if (unit === 'base_drawers') out += line(`M${n(w * 0.2)} ${n(d - 0.075)}H${n(w * 0.8)}M${n(w * 0.2)} ${n(d - 0.11)}H${n(w * 0.8)}`);
  else if (unit === 'base_pullout') out += line(`M${n(w / 2)} ${n(d * 0.25)}V${n(d * 0.75)}`);
  return out;
}
