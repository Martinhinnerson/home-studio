// A kitchen drawn in an online kitchen planner, brought into a house (#1025). The planner keeps a project as one JSON
// file (HomeByMe's project format, `.bmproj`, version 6): walls as centre lines in millimetres, and every cabinet with
// a 4x4 placement (column-major, millimetres) and its width, depth and height. Which cabinet is which is read from its
// own options (a sink, a hob, an oven, a fridge, a dishwasher, drawers), never from a product name or number.
// Then the kitchen is fitted to the house: the turn and shift that put the most cabinet backs against the house's walls.
import type { Rect } from '../core/spec.ts';

export type PlannerUnitKind = 'base_door' | 'base_drawers' | 'base_dishwasher' | 'base_corner' | 'wall_door' | 'tall_oven' | 'tall_fridge' | 'tall_larder' | 'panel' | 'worktop';
/** One cabinet in the planner's own frame: metres, `at` the middle of its footprint, `facing` the way its front looks
 *  (degrees, counter-clockwise from +x), `z` its foot. */
export interface PlannerUnit {
  unit: PlannerUnitKind;
  at: [number, number];
  z: number;
  facing: number;
  size: [number, number, number];
  sink?: true; hob?: true; drawers?: number; corner?: 'blind';
}
export interface PlannerWall { from: [number, number]; to: [number, number]; thickness: number }
export interface PlannerKitchen {
  walls: PlannerWall[];
  units: PlannerUnit[];
  /** the worktop's thickness (m) */
  worktop: number;
  /** what was not brought in, said in words: accessories, worktop and plinth runs (drawn by each cabinet) */
  left: string[];
}

export class PlannerError extends Error {}

type Raw = Record<string, any>;
const mm = (v: number) => Math.round(v) / 1000;
const params = (f: Raw): Record<string, unknown> =>
  Object.fromEntries(((f.parametersConfig ?? []) as Raw[]).map((p) => [p.paramID, p.value && typeof p.value === 'object' && 'dbId' in p.value ? p.value.dbId : p.value]));
const tags = (f: Raw): string[] => (f.productInfo?.freeTags ?? []) as string[];
const has = (p: Record<string, unknown>, k: string) => Object.hasOwn(p, k);

/** What a planner item is, from its options; null for what is not a cabinet of its own. */
function kindOf(f: Raw, p: Record<string, unknown>, z: number, h: number): { unit: PlannerUnitKind; sink?: true; hob?: true; corner?: 'blind' } | 'filler' | null {
  const t = tags(f).join(' ');
  if (p.isKitchenLinear) return null;                                           // worktop and plinth runs
  if (has(p, 'fillerPiece') || has(p, 'coverPanel')) return 'filler';
  if (has(p, 'dishWasher') || has(p, 'dishWasherAssembly')) return { unit: 'base_dishwasher' };
  if (has(p, 'ghostFridge') || has(p, 'fridgeAssembly') || /FridgeFreezer|Fridge/.test(t)) return { unit: 'tall_fridge' };
  if (h >= 1.5 && (has(p, 'oven') || has(p, 'micro') || /Oven/.test(t))) return { unit: 'tall_oven' };
  if (h >= 1.5) return { unit: 'tall_larder' };
  if (z >= 1.0) return { unit: 'wall_door' };
  if (has(p, 'narrowDepth') || /ForCorner/.test(t)) return { unit: 'base_corner', corner: 'blind' };
  const sink = has(p, 'sink') || has(p, 'sinkAssembly') ? { sink: true as const } : {};
  const hob = has(p, 'hobAssembly') || /ForHob/.test(t) ? { hob: true as const } : {};
  const drawn = Object.keys(p).some((k) => /^drawer_(high|med|low)$|^drawerAssembly/.test(k)) || /WithDrawers/.test(t);
  return { unit: drawn ? 'base_drawers' : 'base_door', ...sink, ...hob };
}

/** Drawers in a front: the push openers it offers, one a drawer; 3 when it does not say. */
const drawersOf = (p: Record<string, unknown>): number => Object.keys(p).filter((k) => /^pushOpener_(High|Medium|Low)Drawer\d$/.test(k)).length || 3;

/** Reads a planner project. Throws PlannerError for a file that is not one. */
export function readPlannerProject(text: string): PlannerKitchen {
  let doc: Raw;
  try { doc = JSON.parse(text); } catch { throw new PlannerError('not a kitchen planner project: not JSON'); }
  const levels: Raw[] = doc?.core?.buildingDocument?.buildings?.[0]?.levels ?? [];
  if (!levels.length) throw new PlannerError('not a kitchen planner project: no building in it');
  if (levels.length > 1) throw new PlannerError('the project has more than one level: only one is brought in');
  const lv = levels[0]!, left = new Map<string, number>(), note = (s: string) => left.set(s, (left.get(s) ?? 0) + 1);
  const walls: PlannerWall[] = ((lv.walls ?? []) as Raw[]).map((w) => {
    const [a, b] = w.edge.vertices as { x: number; y: number }[];
    return { from: [mm(a!.x), mm(a!.y)], to: [mm(b!.x), mm(b!.y)], thickness: mm(w.thickness ?? 100) };
  });
  const units: PlannerUnit[] = [];
  let worktop = 0.028;
  for (const f of (lv.furnitures ?? []) as Raw[]) {
    const t = f.transfo as number[] | undefined, p = params(f);
    if (!t || t.length !== 16) { note('an item without a place'); continue; }
    if (typeof p.worktopThick === 'number') worktop = p.worktopThick / 1000;
    const w = Number(p.width), d = Number(p.depth), legs = Number(p.legHeight ?? 0), body = Number(p.height);
    const z = t[14]! / 1000;
    if (!(w > 0 && d > 0 && body > 1)) { note(p.isKitchenLinear ? 'a worktop or plinth run (each cabinet draws its own)' : 'an accessory without a size of its own'); continue; }
    const h = (body + legs) / 1000, k = kindOf(f, p, z, h);
    if (k === null) { note('a worktop or plinth run (each cabinet draws its own)'); continue; }
    if (k === 'filler') {
      // a corner filler fills the dead corner between two runs: the worktop goes over it
      if (has(p, 'leftDepth') && has(p, 'rightDepth') && f.boundingBox) { units.push(boxAt(t, f.boundingBox, 'worktop', h, worktop)); continue; }
      if (w < 40) { note('a narrow filler or cover panel'); continue; }
      units.push(unitAt(t, 'panel', w, d, z, h));
      if (z < 0.5 && d >= 450) units.push(unitAt(t, 'worktop', w, d, z + h, worktop));      // a filler in a run of base cabinets is under the worktop too
      continue;
    }
    const base = k.unit.startsWith('base_'), front = k.unit === 'panel' ? 0 : 20;
    const u = unitAt(t, k.unit, w, d + front, z, h + (base ? worktop : 0), front);
    units.push({ ...u, ...(k.sink ? { sink: true } : {}), ...(k.hob ? { hob: true } : {}), ...(k.corner ? { corner: k.corner } : {}),
      ...(k.unit === 'base_drawers' ? { drawers: drawersOf(p) } : {}) });
  }
  return { walls, units, worktop, left: [...left].map(([s, n]) => (n > 1 ? `${n} × ${s}` : s)) };
}

/** A cabinet from its placement: the planner's front looks along its own -y, and its origin is the middle of its frame;
 *  the front (`front` mm) stands out of the frame, so the footprint's middle moves that half forward. */
function unitAt(t: number[], unit: PlannerUnitKind, w: number, d: number, z: number, h: number, front = 0): PlannerUnit {
  const ang = Math.atan2(t[1]!, t[0]!), fx = Math.sin(ang), fy = -Math.cos(ang);       // (0,-1) turned by ang
  const facing = Math.round(((ang * 180) / Math.PI - 90 + 720) % 360);
  return { unit, at: [mm(t[12]! + fx * front / 2), mm(t[13]! + fy * front / 2)], z: Math.max(0, mm(z * 1000)), facing: facing === 360 ? 0 : facing,
    size: [mm(w), mm(d), mm(h * 1000)] };
}

/** A piece the size of an item's own bounding box (millimetres, in its own frame), placed as the item is. */
function boxAt(t: number[], bb: { min: { x: number; y: number }; max: { x: number; y: number } }, unit: PlannerUnitKind, z: number, h: number): PlannerUnit {
  const cx = (bb.min.x + bb.max.x) / 2, cy = (bb.min.y + bb.max.y) / 2, ang = Math.atan2(t[1]!, t[0]!);
  const facing = Math.round(((ang * 180) / Math.PI - 90 + 720) % 360);
  return { unit, at: [mm(t[0]! * cx + t[4]! * cy + t[12]!), mm(t[1]! * cx + t[5]! * cy + t[13]!)], z: mm(z * 1000), facing: facing === 360 ? 0 : facing,
    size: [mm(bb.max.x - bb.min.x), mm(bb.max.y - bb.min.y), mm(h * 1000)] };
}

// --- fitting it to the house -----------------------------------------------------------------------------------
export interface Fit { turn: 0 | 90 | 180 | 270; shift: [number, number]; against: number; of: number }

const rot = ([x, y]: [number, number], deg: number): [number, number] => {
  const r = (deg * Math.PI) / 180, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r));
  return [x * c - y * s, x * s + y * c];
};
export const place = (p: [number, number], fit: Pick<Fit, 'turn' | 'shift'>): [number, number] => {
  const [x, y] = rot(p, fit.turn);
  return [Math.round((x + fit.shift[0]) * 1000) / 1000, Math.round((y + fit.shift[1]) * 1000) / 1000];
};
const back = (u: PlannerUnit): [number, number] => {
  const r = (u.facing * Math.PI) / 180;
  return [u.at[0] - Math.cos(r) * u.size[1] / 2, u.at[1] - Math.sin(r) * u.size[1] / 2];
};
const dist = ([x, y]: [number, number], r: Rect) => Math.hypot(Math.max(r[0] - x, 0, x - r[2]), Math.max(r[1] - y, 0, y - r[3]));
const inside = ([x, y]: [number, number], r: Rect, e = 0.01) => x > r[0] + e && x < r[2] - e && y > r[1] + e && y < r[3] - e;

/** The planner's wall faces turned by `turn`: the x of those that run north-south, the y of those that run east-west. */
function faces(walls: PlannerWall[], turn: number): { xs: number[]; ys: number[] } {
  const xs = new Set<number>(), ys = new Set<number>();
  for (const w of walls) {
    const a = rot(w.from, turn), b = rot(w.to, turn);
    if (Math.abs(a[0] - b[0]) < 0.001) for (const s of [-1, 1]) xs.add(a[0] + s * w.thickness / 2);
    else if (Math.abs(a[1] - b[1]) < 0.001) for (const s of [-1, 1]) ys.add(a[1] + s * w.thickness / 2);
  }
  return { xs: [...xs], ys: [...ys] };
}

/** The turn and shift that put the most cabinet backs against the house's walls (within 3 cm), with no cabinet's middle
 *  or the inside of its back in a wall. `walls` are the footprints of one floor's walls. `near` keeps the kitchen's middle within 2.5 m of it. */
export function fitKitchen(k: PlannerKitchen, walls: Rect[], near?: [number, number], turns: readonly Fit['turn'][] = [0, 90, 180, 270]): Fit | null {
  const backed = k.units.filter((u) => u.unit !== 'panel' && u.unit !== 'worktop');
  if (!backed.length || !walls.length) return null;
  const mid: [number, number] = [backed.reduce((s, u) => s + u.at[0], 0) / backed.length, backed.reduce((s, u) => s + u.at[1], 0) / backed.length];
  const hx = [...new Set(walls.flatMap((r) => [r[0], r[2]]))], hy = [...new Set(walls.flatMap((r) => [r[1], r[3]]))];
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  let best: Fit | null = null;
  for (const turn of turns) {
    const f = faces(k.walls, turn), m = rot(mid, turn);
    // no walls in the project: line the cabinets' backs up with the house's walls instead
    const px = f.xs.length ? f.xs : backed.map((u) => rot(back(u), turn)[0]), py = f.ys.length ? f.ys : backed.map((u) => rot(back(u), turn)[1]);
    const dxs = [...new Set(px.flatMap((a) => hx.map((b) => r3(b - a))))].filter((d) => !near || Math.abs(m[0] + d - near[0]) <= 2.5);
    const dys = [...new Set(py.flatMap((a) => hy.map((b) => r3(b - a))))].filter((d) => !near || Math.abs(m[1] + d - near[1]) <= 2.5);
    for (const dx of dxs) for (const dy of dys) {
      const fit = { turn, shift: [dx, dy] as [number, number] };
    let against = 0, bad = false;
    for (const u of backed) {
      const c = place(u.at, fit), p = place(back(u), fit), q: [number, number] = [p[0] + (c[0] - p[0]) * 0.2, p[1] + (c[1] - p[1]) * 0.2];
      if (walls.some((r) => inside(c, r) || inside(q, r, 0))) { bad = true; break; }      // its middle, and just inside its back
      if (walls.some((r) => dist(p, r) <= 0.03)) against++;
    }
    if (!bad && (!best || against > best.against)) best = { turn, shift: fit.shift, against, of: backed.length };
    }
  }
  return best;
}

/** The pieces that stand in a wall once placed by `fit` (#1028): each piece's footprint, 1 cm in from every side, against
 *  the floor's wall footprints. Empty when all are in the room. */
export function piecesInWalls(k: PlannerKitchen, fit: Pick<Fit, 'turn' | 'shift'>, walls: Rect[]): PlannerUnit[] {
  return k.units.filter((u) => {
    const c = place(u.at, fit), across = Math.round((u.facing + fit.turn) / 90) % 2 === 0;      // its depth runs along x
    const hx = (across ? u.size[1] : u.size[0]) / 2 - 0.01, hy = (across ? u.size[0] : u.size[1]) / 2 - 0.01;
    return walls.some((r) => c[0] + hx > r[0] && c[0] - hx < r[2] && c[1] + hy > r[1] && c[1] - hy < r[3]);
  });
}

/** The house's items for the kitchen, placed by `fit`. A house's `rot` 0 faces +y, so it is the facing less 90. */
export function kitchenItems(k: PlannerKitchen, fit: Pick<Fit, 'turn' | 'shift'>, { prefix = 'kok', material, worktop, handle }: { prefix?: string; material?: string; worktop?: string; handle?: string } = {}): Record<string, unknown>[] {
  return k.units.map((u, i) => {
    const rot = (((u.facing + fit.turn - 90) % 360) + 540) % 360 - 180;
    const at = place(u.at, fit);
    return {
      type: 'kitchen_unit', id: `${prefix}-${i + 1}`, unit: u.unit, at, rot: rot === -180 ? 180 : rot,
      ...(u.z > 0 ? { z: u.z } : {}), size: u.size,
      ...(u.sink ? { sink: true } : {}), ...(u.hob ? { hob: true } : {}), ...(u.drawers ? { drawers: u.drawers } : {}), ...(u.corner ? { corner: u.corner } : {}),
      ...(material ? { material } : {}), ...(worktop && u.unit.startsWith('base_') ? { worktop } : {}), ...(handle ? { handle } : {}),
    };
  });
}

/** The house items a fitted kitchen becomes, as edit ops: with `replace`, first the floor's kitchen units that stand where
 *  it lands (within 0.5 m of its pieces' middles). Ids `<prefix>-<n>`, with a prefix no item of the floor has yet. */
export function kitchenOps(k: PlannerKitchen, fit: Pick<Fit, 'turn' | 'shift'>, { floor, items, replace = false, prefix = 'kitchen', names, held, kept, ...look }:
  { floor: string; items: readonly { uid: string; type: string; at?: number[] }[]; replace?: boolean; prefix?: string;
    /** the name each piece gets, in the house's language */
    names?: (u: PlannerUnit, n: number) => string;
    /** units the owner confirmed or locked: Replace leaves them, and `kept` hears their ids */
    held?: ReadonlySet<string>; kept?: (ids: string[]) => void;
    material?: string; worktop?: string; handle?: string }): Record<string, unknown>[] {
  const taken = new Set(items.map((i) => i.uid));
  let p = prefix;
  for (let n = 2; [...taken].some((id) => id.startsWith(`${p}-`)); n++) p = `${prefix}${n}`;
  const made = kitchenItems(k, fit, { prefix: p, ...look }).map((it, i) => (names ? { ...it, name: names(k.units[i]!, i) } : it));
  const ops: Record<string, unknown>[] = [];
  if (replace && made.length) {
    const xs = made.map((i) => (i.at as number[])[0]!), ys = made.map((i) => (i.at as number[])[1]!), m = 0.5;
    const [x0, y0, x1, y1] = [Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m];
    const stay: string[] = [];
    for (const it of items) if (it.type === 'kitchen_unit' && it.at && it.at[0]! >= x0 && it.at[0]! <= x1 && it.at[1]! >= y0 && it.at[1]! <= y1) {
      if (held?.has(it.uid)) stay.push(it.uid); else ops.push({ op: 'item.delete', id: it.uid });
    }
    kept?.(stay);
  }
  for (const it of made) ops.push({ op: 'item.add', floor, ...it });
  return ops;
}
