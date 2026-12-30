// What small things stand on (#492): the table, desk, chest of drawers or worktop under a point, and how high its top
// is. A table lamp placed over a table stands on it, dragged to another it takes that one's height, and a table
// that is moved takes along what stands on it. Pure: reads the raw house, writes nothing.
import { lightIn } from '../../geom/model-lights.ts';
import { LIB } from '../../geom/furniture.ts';
import { uidKey, uids } from '../normalize.ts';
import type { P2 } from '../spec.ts';

/** Lamp kinds that stand on something (the others hang, stand on the floor or sit on a wall). */
export const RESTING_LAMPS: readonly string[] = ['table', 'mushroom', 'ball', 'candles'];

export interface Surface {
  /** uid of the thing whose top it is. */
  id: string;
  name: string;
  /** Its top, metres above the floor. */
  top: number;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const LISTS = ['furniture', 'devices'] as const;
/** Types with a flat top to put things on, and the size they are drawn at when the file gives none. */
const TOPS: Record<string, [number, number, number]> = {
  round_table: [1.1, 1.1, 0.74], kitchen: [2.4, 0.62, 2.2], kitchen_unit: [0.6, 0.62, 0.91], island: [1.8, 0.9, 0.91], box: [1, 0.5, 0.8], cylinder: [0.6, 0.6, 0.8],
  ...Object.fromEntries(['table', 'desk', 'sideboard', 'washer'].map((k) => [k, LIB[k]![1]!])),
};
/** A model drawn in a type's place: its file name says whether it has a top (a glass-door cabinet is too tall, below). */
const TOP_MODEL = /table|desk|sideboard|drawer|dresser|cabinet|counter|bench|washer|dryer|stool|shelf/i;
const NOT_TOP = /lamp|chair|sofa|bed(?!side|room)|hood|sink|computer|hat-shelf/i;
/** Lower is a rug or a plinth, higher is a cupboard: nobody puts a lamp there by pointing at it from above. */
const LOW = 0.2, HIGH = 1.35;
/** Things this near a top are standing on it. */
const TOUCH = 0.015;
const WORKTOP = 0.91;

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Where an item is and how large, as it is drawn: centre, half width and depth, rotation, height. */
function shapeOf(it: any): { at: P2; w: number; d: number; h: number; rot: number } | null {
  const def = TOPS[String(it?.type)];
  const rect = Array.isArray(it?.rect) && it.rect.length >= 4 ? it.rect.map(Number) : null;
  const at: P2 | null = Array.isArray(it?.at) ? [Number(it.at[0]), Number(it.at[1])] : rect ? [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2] : null;
  if (!at || !at.every(Number.isFinite)) return null;
  const r = num(it.r);
  const w = num(it.size?.[0]) ?? (rect && !it.at ? Math.abs(rect[2] - rect[0]) : r ? r * 2 : def?.[0]);
  const d = num(it.size?.[1]) ?? (rect && !it.at ? Math.abs(rect[3] - rect[1]) : r ? r * 2 : def?.[1]);
  const h = num(it.size?.[2]) ?? num(it.h) ?? def?.[2];
  return w && d && h ? { at, w, d, h, rot: num(it.rot) ?? 0 } : null;
}

const inside = (s: { at: P2; w: number; d: number; rot: number }, p: P2): boolean => {
  const a = s.rot * Math.PI / 180, dx = p[0] - s.at[0], dy = p[1] - s.at[1];
  return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) <= s.w / 2 + 1e-6 && Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) <= s.d / 2 + 1e-6;
};

/** The top of an item things can stand on, metres above the floor; null when it has none. `any`: at whatever height. */
function topOf(it: any, list: string, any = false): number | null {
  const type = String(it?.type ?? ''), model = typeof it?.model === 'string' ? it.model : '';
  if (model ? !TOP_MODEL.test(model) || NOT_TOP.test(model) : !(type in TOPS)) return null;
  const s = shapeOf(it), z = num(it.z) ?? 0;
  if (!s || (list === 'devices' && z > 0.02)) return null;         // a TV box on a desk is not a place for a lamp
  const top = r3(z + (!model && (type === 'kitchen' || type === 'island') ? WORKTOP : s.h));
  return any || (top >= LOW && top <= HIGH) ? top : null;
}
/** The top of an item with something flat to stand on, when `at` is over it; null otherwise (#1001). */
export function flatTop(it: any, list: string, at: P2): number | null {
  const top = topOf(it, list, true), s = top === null ? null : shapeOf(it);
  return s && inside(s, at) ? top : null;
}
/** Points spread over the ground a piece covers, its middle first; only the middle when its size is not known (#1001). */
export function spread(it: any): P2[] {
  const own = LIB[String(it?.type)]?.[1], s = shapeOf(it) ?? shapeOf({ ...it, size: [it?.size?.[0] ?? own?.[0], it?.size?.[1] ?? own?.[1], it?.size?.[2] ?? own?.[2] ?? 1] });
  const at: P2 | null = s?.at ?? (Array.isArray(it?.at) ? [Number(it.at[0]), Number(it.at[1])] : null);
  if (!at) return [];
  if (!s) return [at];
  const a = s.rot * Math.PI / 180, out: P2[] = [at];
  for (const i of [-2, -1, 0, 1, 2]) for (const j of [-2, -1, 0, 1, 2]) {
    const x = i / 4.4 * s.w, y = j / 4.4 * s.d;
    if (i || j) out.push([s.at[0] + x * Math.cos(a) - y * Math.sin(a), s.at[1] + x * Math.sin(a) + y * Math.cos(a)]);
  }
  return out;
}

/** The highest top under a point of a floor. `skip`: uids that do not count (the thing itself, what moves with it). */
export function surfaceUnder(raw: any, floor: any, at: P2, skip: ReadonlySet<string> = new Set(), ids = uids(raw)): Surface | null {
  let best: Surface | null = null;
  for (const list of LISTS) (floor?.[list] ?? []).forEach((it: any, i: number) => {
    const top = topOf(it, list);
    if (top === null || (best && top <= best.top)) return;
    const s = shapeOf(it)!, id = ids.get(uidKey(String(floor.id), list, i));
    if (id && !skip.has(id) && inside(s, at)) best = { id, name: String(it.name ?? it.type ?? id), top };
  });
  return best;
}

interface Small { id: string; list: 'lamps' | 'devices' | 'furniture'; it: any; at: P2; floor: any }
/** Everything of a floor that could stand on something, with its place. */
function* small(raw: any, ids: Map<string, string>): Generator<Small> {
  for (const floor of raw?.floors ?? []) for (const list of ['lamps', 'devices', 'furniture'] as const) {
    for (const [i, it] of (floor?.[list] ?? []).entries()) {
      const id = ids.get(uidKey(String(floor.id), list, i)), at = Array.isArray(it?.at) ? it.at : list === 'lamps' && it?.points?.length === 1 ? it.points[0] : null;
      if (id && at && Number.isFinite(at[0]) && Number.isFinite(at[1])) yield { id, list, it, at: [at[0], at[1]], floor };
    }
  }
}
const standsAt = (t: Small, top: number): boolean => { const z = num(t.it.z); return z !== undefined && z > 0 && Math.abs(z - top) <= TOUCH; };

export interface LampPair { floor: any; item: any; itemId: string; lamp: any; lampId: string }
/** A lamp drawn as a model (#459) is two entries: the piece that is seen, and at the same place a light without a
 *  fitting (`mesh: false`). The pairs of a house, by either's uid. */
export function lampPairs(raw: any, ids = uids(raw)): Map<string, LampPair> {
  const out = new Map<string, LampPair>();
  for (const floor of raw?.floors ?? []) for (const [i, lamp] of (floor?.lamps ?? []).entries()) {
    const k = (floor.furniture ?? []).findIndex((it: any) => lightIn(it, lamp));
    const itemId = k < 0 ? undefined : ids.get(uidKey(String(floor.id), 'furniture', k)), lampId = ids.get(uidKey(String(floor.id), 'lamps', i));
    if (!itemId || !lampId || out.has(itemId)) continue;
    const pair = { floor, item: floor.furniture[k], itemId, lamp, lampId };
    out.set(itemId, pair).set(lampId, pair);
  }
  return out;
}

/** The lamps, devices and furniture that stand on these things and are not among them, and the light in a
 *  lamp drawn as a model: what goes along when they move. */
export function standingOn(raw: any, things: readonly string[]): string[] {
  const ids = uids(raw), set = new Set(things), out: string[] = [], pairs = lampPairs(raw, ids);
  for (const t of small(raw, ids)) {
    if (set.has(t.id)) continue;
    const s = surfaceUnder(raw, t.floor, t.at, new Set([t.id]), ids);
    if (s && set.has(s.id) && standsAt(t, s.top)) out.push(t.id);
  }
  for (const id of [...things, ...out]) {
    const light = pairs.get(id)?.lampId;
    if (light && !set.has(light) && !out.includes(light)) out.push(light);
  }
  return out;
}

/** The commands that set the height of moved things that stand on something: a table lamp always, anything else when it
 *  stood on something before. Off every top they keep the height they had. */
export function restCommands(raw: any, moves: readonly { id: string; at: P2 }[]): Record<string, unknown>[] {
  const ids = uids(raw), moved = new Set(moves.map((m) => m.id)), to = new Map(moves.map((m) => [m.id, m.at])), out: Record<string, unknown>[] = [];
  if (!moves.length) return out;
  for (const t of small(raw, ids)) {
    const at = to.get(t.id);
    if (!at) continue;
    const before = surfaceUnder(raw, t.floor, t.at, new Set([t.id]), ids);
    if (before && moved.has(before.id)) continue;                    // its table comes along
    if (!(t.list === 'lamps' && RESTING_LAMPS.includes(String(t.it.kind))) && !(before && standsAt(t, before.top))) continue;
    const top = surfaceUnder(raw, t.floor, at, moved, ids)?.top;
    if (top === undefined || top === num(t.it.z)) continue;
    out.push({ op: t.list === 'lamps' ? 'lamp.set' : t.list === 'devices' ? 'device.set' : 'item.set', id: t.id, z: top });
    const pair = t.list === 'furniture' ? lampPairs(raw, ids).get(t.id) : undefined, z = num(pair?.lamp.points[0][2]);
    if (pair && z !== undefined) out.push({ op: 'lamp.set', id: pair.lampId, points: [[...at, r3(z + top - (num(t.it.z) ?? 0))]] });       // the light in it
  }
  return out;
}
