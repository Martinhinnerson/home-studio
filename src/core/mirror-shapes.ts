// What it takes for one piece to be the mirror image of itself across its own middle (#210): the reflection of a
// selection moves and turns a piece, and this says what else its shape needs, when the house file can say it. A
// kitchen run's units and hob change ends, a closet's sensor doors are counted from the other side, a `parts`
// piece and a house model are reflected part by part. A corner sofa (or another library corner piece that is the
// same across its diagonal) is its own mirror image turned a quarter with width and depth swapped. A library model
// with a left and a right that cannot be said keeps its shape, and `note` says so.
import { defaultSize, drawnFromModel, LIB } from '../geom/furniture.ts';
import modelIndex from '../../library/models/index.json';
import { resolveComponents } from './components.ts';
import { UNIT_SIZES, unitOf } from '../geom/kitchen-unit.ts';
import { HOUSE_MODEL, type ModelPart, type ModelSpec } from './model-spec.ts';

// Measured from the files in library/ (test/mirror.test.ts checks them again): pieces the same across their
// diagonal (x <-> y) or their other diagonal, and pieces whose two sides differ enough to see.
export const SAME_ACROSS_DIAGONAL = ['loungeSofaCorner', 'loungeDesignSofaCorner', 'kitchenCabinetCornerRound', 'kitchenCabinetCornerInner'];
export const SAME_ACROSS_ANTIDIAGONAL = ['floorCorner', 'floorCornerRound', 'wallCorner', 'wallCornerRond'];
export const HANDED = [
  'stairsOpen', 'stairsOpenSingle', 'stairsCorner', 'stairs', 'ceilingFan', 'kitchenBarEnd', 'kitchenBlender', 'books', 'showerRound', 'deskCorner',
  'toaster', 'kitchenCabinetUpperCorner', 'loungeSofaLong', 'kitchenMicrowave', 'doorwayFront', 'desk', 'televisionVintage', 'cardboardBoxClosed',
  'lib:garden-tap', 'lib:piano-upright', 'lib:cooker-hood', 'lib:kettle', 'lib:ev-charger', 'lib:entry-storage', 'lib:tv-wall', 'lib:flower-bed',
  'lib:robot-mower-dock', 'lib:electrical-panel', 'lib:sofa-jattebo', 'lib:garden-pond', 'lib:oven-cabinet', 'lib:planter-pallet-medium',
  'lib:planter-pallet-small', 'lib:planter-pallet-large', 'lib:dresser-oak',
];

export const NO_MIRRORED_FORM = 'keeps its shape: its model has no mirrored form';

export interface ShapeMirror {
  /** keys of the entry to write (null removes one) */
  set?: Record<string, unknown>;
  /** a house model to add (when it is not there already) for the entry to use */
  model?: { id: string; spec: ModelSpec };
  /** degrees to turn it beyond the reflection of its rotation */
  turn?: number;
  /** it could not be made the mirror image; why */
  note?: string;
}

const r4 = (v: number) => Math.round(v * 10000) / 10000 + 0;
const neg = (v: unknown) => r4(-Number(v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A house model reflected across x = 0. */
export function mirrorSpec(spec: ModelSpec): ModelSpec {
  const flip = (p: ModelPart): ModelPart => {
    const out: any = structuredClone(p);
    out.at = [neg(p.at[0]), p.at[1], p.at[2]];
    if (p.rot) out.rot = [p.rot[0], neg(p.rot[1]), neg(p.rot[2])];
    if (p.repeat) out.repeat = { count: p.repeat.count, step: [neg(p.repeat.step[0]), p.repeat.step[1], p.repeat.step[2]] };
    if (p.shape === 'panel' && p.plane !== 'yz') out.points = p.points.map(([u, v]) => [neg(u), v]).reverse();
    return out;
  };
  return { ...structuredClone(spec), parts: spec.parts.map(flip) };
}
/** Whether two specs draw the same solids: part order, a mirrored part's side and a polygon's start do not count. */
function sameSolids(a: ModelSpec, b: ModelSpec): boolean {
  const key = (s: ModelSpec) => s.parts.map((p: any) => JSON.stringify([
    p.shape, p.material, p.size, p.round, p.top, p.profile, p.thick, p.plane, p.mirror, p.repeat ?? null, (p.rot ?? [0, 0, 0]).map(r4),
    p.mirror?.includes('x') ? [Math.abs(p.at[0]), p.at[1], p.at[2]] : p.at.map(r4), p.points?.map((q: number[]) => q.map(r4).join(',')).sort(),
  ])).sort();
  return same(key(a), key(b));
}

/** The closet's door count, as src/geom/furniture-built-in.ts counts them. */
const doorsOf = (e: Record<string, any>) => Math.max(1, Math.min(8, Math.round(Number(e.doors ?? Math.max(2, Math.round(Number(e.size?.[0] ?? 2.4) / 0.8))))));

/** What `entry` (an item as the file has it) needs besides its place and turn to be mirrored. */
export function mirrorShape(raw: any, entry: any): ShapeMirror {
  const comp = typeof entry?.component === 'string' ? resolveComponents(raw?.components).defs[entry.component] : undefined;
  const e: Record<string, any> = { ...(comp ?? {}), ...entry };
  const type = String(e.type ?? 'box'), set: Record<string, unknown> = {};
  const out = (): ShapeMirror => (Object.keys(set).length ? { set } : {});
  if ((type === 'kitchen' || type === 'island') && !e.model) {
    const L = Number(e.size?.[0] ?? (type === 'island' ? 1.8 : 2.4)), D = Number(e.size?.[1] ?? 0.62);
    if (Array.isArray(e.units) && e.units.length) {
      // what was left over at the right of the run is at the left now, where the list starts
      const gap = L - e.units.reduce((sum: number, u: any) => sum + Number(typeof u === 'number' ? u : u?.w), 0);
      const list: any[] = [...e.units].reverse();
      if (gap > 0.005) list.unshift({ w: r4(gap), kind: 'filler' });
      while (list.at(-1)?.kind === 'filler') list.pop();
      if (!same(list, e.units)) set.units = list;
    }
    const hob = e.hob === undefined || e.hob === null ? type === 'kitchen' && L > 1.4 : e.hob !== false && e.hob !== 'false' && e.hob !== 0;
    // at the middle of a short run there are no two ends to tell apart
    if (hob && D > 0 && Math.abs(L / 2 - 0.45) > 0.001) set.hob = e.hob === 'right' ? true : 'right';
    return out();
  }
  if (type === 'kitchen_unit' && !e.model) {       // one cabinet: its single door hangs on the other side; a corner is the same across its diagonal
    const unit = unitOf(e), [w, d] = [0, 1].map((i) => Number(e.size?.[i] ?? UNIT_SIZES[unit][i]));
    if (unit === 'base_corner' || unit === 'wall_corner') { if (Math.abs(w! - d!) > 1e-6) set.size = [d, w, ...(e.size ?? UNIT_SIZES[unit]).slice(2)]; return { ...out(), turn: 90 }; }
    if (/_(door|glass|hood|larder|fridge|oven)$/.test(unit) && unit !== 'base_oven' && w! <= 0.601) set.hinge = e.hinge === 'right' ? 'left' : 'right';
    return out();
  }
  if (type === 'closet' && !e.model) {
    if (Array.isArray(e.sensor_doors) && e.sensor_doors.length) {
      const n = doorsOf(e), list = e.sensor_doors.map((j: unknown) => n + 1 - Number(j)).sort((a: number, b: number) => a - b);
      if (!same(list, e.sensor_doors)) set.sensor_doors = list;
    }
    return out();
  }
  if (type === 'pergola' && !e.model) {
    if (e.open === 'e' || e.open === 'w') set.open = e.open === 'e' ? 'w' : 'e';
    return out();
  }
  if (type === 'shed' && !e.model) return Number(e.size?.[0] ?? 2.6) > 1.8 ? { note: 'keeps its shape: its window stays on the same side of the door' } : {};
  if ((type === 'sport_boat' || type === 'small_motorboat') && !e.model) return { note: 'keeps its shape: its helm stays on the starboard side' };
  if (type === 'parts' && !e.model && Array.isArray(e.parts)) {
    const list = e.parts.map((p: any) => {
      if (Array.isArray(p?.box)) return { ...p, box: [neg(p.box[3]), p.box[1], p.box[2], neg(p.box[0]), p.box[4], p.box[5]] };
      if (Array.isArray(p?.cyl)) return { ...p, cyl: [neg(p.cyl[0]), ...p.cyl.slice(1)] };
      if (Array.isArray(p?.ball)) return { ...p, ball: [neg(p.ball[0]), ...p.ball.slice(1)] };
      return p;
    });
    if (!same(list, e.parts)) set.parts = list;
    return out();
  }
  const model: unknown = e.model ?? (drawnFromModel(e, raw?.defaults?.furniture) ? LIB[type]?.[0] : undefined);
  const size = e.size as number[] | undefined;
  const name = typeof model === 'function' ? String(model(Number(size?.[0] ?? LIB[type]?.[1]?.[0] ?? 1), Number(size?.[1] ?? 1))) : typeof model === 'string' ? model : null;
  if (type === 'import') return { note: NO_MIRRORED_FORM };
  if (!name) return {};
  if (name.startsWith(HOUSE_MODEL)) {
    const id = name.slice(HOUSE_MODEL.length), models = raw?.models ?? {}, spec: ModelSpec | undefined = models[id];
    if (!spec?.parts) return {};
    const flipped = mirrorSpec(spec);
    if (sameSolids(spec, flipped)) return {};
    const back = id.endsWith('-mirrored') ? id.slice(0, -'-mirrored'.length) : null;
    if (back && models[back]?.parts && sameSolids(models[back], flipped)) return { set: { model: HOUSE_MODEL + back } };
    let next = `${id.slice(0, 38)}-mirrored`;
    for (let n = 2; models[next] && !sameSolids(models[next], flipped); n++) next = `${id.slice(0, 36)}-mirrored-${n}`;
    flipped.name = `${String(spec.name).replace(/ \(mirrored\)$/, '')} (mirrored)`.slice(0, 80);
    return { set: { model: HOUSE_MODEL + next }, ...(models[next] ? {} : { model: { id: next, spec: flipped } }) };
  }
  const library = name.startsWith('lib:') ? (modelIndex.models as { model: string; mirror?: string }[]).find((m) => m.model === name)?.mirror : undefined;
  const diagonal = SAME_ACROSS_DIAGONAL.includes(name) || library === 'diagonal', anti = SAME_ACROSS_ANTIDIAGONAL.includes(name);
  if (diagonal || anti) {
    const lib = (modelIndex.models as { model: string; size: number[] }[]).find((m) => m.model === name);
    const full = size && size.length > 1 ? size : defaultSize(type, e, lib?.size).size;
    const [w, d] = [Number(full[0]), Number(full[1])];
    const marked = Array.isArray(e.confirmed) && e.confirmed.includes('size');
    if (Math.abs(w - d) > 1e-6 && (marked || !Array.isArray(e.at))) return { note: marked ? 'keeps its shape: mirroring it would swap its confirmed width and depth' : NO_MIRRORED_FORM };
    if (Math.abs(w - d) > 1e-6) set.size = [d, w, ...full.slice(2).map(Number)];
    return { ...out(), turn: diagonal ? 90 : -90 };
  }
  if (HANDED.includes(name) || library === 'handed' || /\.(glb|gltf)$/i.test(name)) return { note: NO_MIRRORED_FORM };
  return {};
}
