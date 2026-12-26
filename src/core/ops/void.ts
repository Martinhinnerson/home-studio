// Floor openings without a stair as commands (#475): void.add, void.set and void.delete on
// floors[i].voids. A void (double-height space, gallery edge) or hatch (loft hatch) cuts that floor's
// slab and room floors like a stairwell (geom/stairwell.ts); a void has a balustrade along its open
// edges unless `guard: false`. A void is its id, "<floor>.voids[k]" or an alias.
import type { HouseDocument, Path } from '../document.ts';
import { OpError, floorIndex } from '../edit-ops.ts';
import { roomInside } from '../../geom/room-inside.ts';
import { railingComponentProblem } from '../components.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
export const VOID_KEYS = ['id', 'name', 'kind', 'rect', 'points', 'guard'] as const;
type Pt = [number, number];

/** An outline without repeated points and without points in the middle of a straight side. One that turns
 *  back on itself keeps that point, so that `outlineProblem` finds it. */
export function tidyOutline(points: readonly (readonly number[])[]): Pt[] {
  const out = points.map((p) => [p[0]!, p[1]!] as Pt);
  const same = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 5e-4 && Math.abs(a[1] - b[1]) < 5e-4;
  for (let i = 0; out.length > 2 && i < out.length;) {
    const a = out[(i + out.length - 1) % out.length]!, p = out[i]!, b = out[(i + 1) % out.length]!;
    const straight = [0, 1].some((k) => Math.abs(a[k]! - p[k]!) < 5e-4 && Math.abs(b[k]! - p[k]!) < 5e-4
      && (p[1 - k]! - a[1 - k]!) * (b[1 - k]! - p[1 - k]!) > 0);
    if (same(p, b) || straight) { out.splice(i, 1); i = Math.max(0, i - 1); } else i++;
  }
  return out;
}

/** Why an outline along x and y cannot be an opening (the command's refusal), or null: too small, or sides
 *  that cross, touch or lie on each other. */
export function outlineProblem(points: readonly (readonly number[])[]): string | null {
  const p = tidyOutline(points), xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  if (!(Math.max(...xs) - Math.min(...xs) > 0.05 && Math.max(...ys) - Math.min(...ys) > 0.05)) return 'the rect must be more than 5 cm each way';
  const n = p.length, box = (i: number) => {
    const a = p[i]!, b = p[(i + 1) % n]!;
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] as const;
  };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = box(i), b = box(j);
    const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
    if (w < -5e-4 || h < -5e-4) continue;
    const next = j === i + 1 || (i === 0 && j === n - 1);
    if (!next || w > 5e-4 || h > 5e-4) return 'the outline crosses itself';     // neighbours share only their corner
  }
  return null;
}

export type VoidCommand = { op: string; [k: string]: unknown };
export type VoidTarget = { kind: 'void'; fi: number; k: number };
type Aliases = Map<string, { kind: string; [k: string]: unknown }>;
type Len = (v: unknown, field: string, signed?: boolean) => number;

const REF = /^([^.\s]+)\.voids\[(\d+)\]$/;
const src = (raw: any, fi: number, k: number) => `${raw.floors[fi].id}.voids[${k}]`;

function target(doc: HouseDocument, v: unknown, aliases: Aliases): { fi: number; k: number } {
  if (typeof v !== 'string' || !v) throw new OpError('void is its id, "upper.voids[0]" or an alias', 'void');
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'void') throw new OpError(`${v} is not a void alias from this batch`, 'void');
    return { fi: t.fi as number, k: t.k as number };
  }
  const raw = doc.raw(), m = REF.exec(v);
  if (m) {
    const fi = floorIndex(raw, m[1]), k = Number(m[2]);
    if (!isObj(raw.floors[fi].voids?.[k])) throw new OpError(`there is no void ${v}`, 'void');
    return { fi, k };
  }
  const floors: any[] = Array.isArray(raw.floors) ? raw.floors : [];
  for (let fi = 0; fi < floors.length; fi++) {
    const k = (Array.isArray(floors[fi]?.voids) ? floors[fi].voids : []).findIndex((x: any) => isObj(x) && x.id === v);
    if (k >= 0) return { fi, k };
  }
  throw new OpError(`there is no void ${v}`, 'void');
}

/** What the void does once the file is normalized: its rects, balustrade length and the rooms' areas (whole, open, left). */
function report(doc: HouseDocument, fi: number, k: number) {
  let h;
  try { h = doc.house(); } catch (e) { throw new OpError((e as Error).message); }
  const f = h.floors[fi], s = `${f.id}.voids[${k}]`, w = f.wells?.find((x) => x.src === s);
  const rail = w ? r3(w.rail.reduce((a, [x0, y0, x1, y1]) => a + Math.hypot(x1 - x0, y1 - y0), 0)) : 0;
  const rooms = f.rooms.map((r) => { const { area, open, net } = roomInside(f, r); return { room: r.key, area, open, net }; }).filter((r) => r.open > 1e-4);   // inside the walls
  return { rects: w?.rects ?? [], rail, rooms };
}

export function voidCommand(doc: HouseDocument, c: VoidCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: VoidTarget } {
  const given: Record<string, unknown> = {};
  for (const k of VOID_KEYS) if (c[k] !== undefined) given[k] = c[k];
  if (given.rect != null) {
    if (!Array.isArray(given.rect) || given.rect.length !== 4) throw new OpError('rect is [x0, y0, x1, y1] in metres', 'rect');
    const [a, b, d, e] = given.rect.map((v) => r3(len(v, 'rect', true)));
    given.rect = [Math.min(a, d), Math.min(b, e), Math.max(a, d), Math.max(b, e)];
  }
  if (given.points != null) {
    if (!Array.isArray(given.points) || given.points.length < 4 || !given.points.every((p) => Array.isArray(p) && p.length === 2)) throw new OpError('points is a list of at least four [x, y], each edge along x or y', 'points');
    const points = (given.points as unknown[][]).map((p) => p.map((v) => r3(len(v, 'points', true))));
    // a slanted side is refused by the file's own rules below, with its own words
    const square = points.every((p, i) => { const q = points[(i + 1) % points.length]!; return p[0] === q[0] || p[1] === q[1]; });
    const problem = square ? outlineProblem(points) : null;
    if (problem) throw new OpError(problem, 'points');
    given.points = points;
  }
  if (given.kind != null && given.kind !== 'void' && given.kind !== 'hatch') throw new OpError('kind is void or hatch', 'kind');
  const gc = railingComponentProblem(doc.raw(), given.guard);   // guard: {component: <railing component>} (#222)
  if (gc) throw new OpError(gc, 'guard');
  if (gc === undefined && given.guard != null && typeof given.guard !== 'boolean' && !(isObj(given.guard) && Object.keys(given.guard).every((k) => k === 'height' || k === 'material')))
    throw new OpError('guard is true, false, {height, material} or {component: <railing component>} (null: the default, a void yes, a hatch no)', 'guard');
  for (const f of ['id', 'name']) if (given[f] != null && (typeof given[f] !== 'string' || !(given[f] as string).trim())) throw new OpError(`${f} must be a non-empty string`, f);
  const raw = doc.raw();
  if (given.id != null && (raw.floors ?? []).some((f: any) => (f?.voids ?? []).some((v: any) => v?.id === given.id)) && c.op === 'void.add') throw new OpError(`there is a void ${given.id} already`, 'id');
  if (c.op === 'void.add') {
    if (typeof c.floor !== 'string' || !c.floor) throw new OpError('floor must be a floor id', 'floor');
    if ((given.rect == null) === (given.points == null)) throw new OpError('give rect or points (one of them)', 'rect');
    const fi = floorIndex(raw, c.floor), ordered: Record<string, unknown> = {};
    for (const k of VOID_KEYS) if (given[k] != null && !(k === 'kind' && given[k] === 'void')) ordered[k] = given[k];
    const list = raw.floors[fi].voids, k = Array.isArray(list) ? list.length : 0;
    doc.insert(['floors', fi, 'voids'], k, ordered);
    return { change: { id: src(raw, fi, k), kind: ordered.kind ?? 'void', ...report(doc, fi, k) }, target: { kind: 'void', fi, k } };
  }
  const t = target(doc, c.void, aliases);
  const path: Path = ['floors', t.fi, 'voids', t.k];
  const id = src(raw, t.fi, t.k);
  if (c.op === 'void.delete') {
    if (raw.floors[t.fi].voids.length > 1) doc.remove(path); else doc.remove(['floors', t.fi, 'voids']);
    for (const [a, v] of aliases) {
      if (v.kind !== 'void' || v.fi !== t.fi) continue;
      if (v.k === t.k) aliases.delete(a); else if ((v.k as number) > t.k) aliases.set(a, { ...v, k: (v.k as number) - 1 });
    }
    try { doc.house(); } catch (e) { throw new OpError((e as Error).message); }
    return { change: { id, removed: true } };
  }
  const fields = Object.keys(given);
  if (!fields.length) throw new OpError(`give a field to set: ${VOID_KEYS.join(', ')}`, 'void');
  const cur = raw.floors[t.fi].voids[t.k];
  for (const f of ['rect', 'points']) if (given[f] === null) throw new OpError(`a void keeps its outline: give the other of rect and points instead of removing ${f}`, f);
  if (given.rect != null && cur.points !== undefined && given.points == null) doc.remove([...path, 'points']);
  if (given.points != null && cur.rect !== undefined && given.rect == null) doc.remove([...path, 'rect']);
  for (const [f, v] of Object.entries(given)) {
    if (v === null || (f === 'kind' && v === 'void')) { if (cur[f] !== undefined) doc.remove([...path, f]); } else doc.set([...path, f], v);
  }
  return { change: { id, fields, ...report(doc, t.fi, t.k) }, target: { kind: 'void', ...t } };
}

export const VOID_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'void.add', fields: ['floor', ...VOID_KEYS], summary: 'open a floor without a stair: kind void (double-height space, gallery; default) or hatch (loft hatch); rect [x0, y0, x1, y1] or points (edges along x or y). Cuts the floor\'s slab and room floors (the room below sees up); guard (default: void true, hatch false) a balustrade along its open edges, not along walls: true, false, {height, material} or {component: <railing component>}. Reports rects, rail length and the rooms\' area, open and net. Alias names it', example: '{"op":"void.add","floor":"upper","rect":[1,1,4,3.5],"as":"gallery"}' },
  { op: 'void.set', fields: ['void', ...VOID_KEYS], summary: 'change a void (its id, "upper.voids[0]" or alias); null removes an optional key (guard: back to the default)', example: '{"op":"void.set","void":"upper.voids[0]","guard":false}' },
  { op: 'void.delete', fields: ['void'], summary: 'delete a void: the floor is closed again', example: '{"op":"void.delete","void":"upper.voids[0]"}' },
];
