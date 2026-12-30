// floor.insert, floor.delete and floor.move (#472): add a floor above or below another (a basement
// under the lowest), delete one, and reorder the floors. A floor's level is its `z`; the floors of a
// stack (the house, or one detached building) sit on each other, each `pitch` above the one below
// (the next floor's z minus its own: its height, plus any slab gap). Inserting, deleting and moving
// keep every floor's pitch and restack the z's in the new order, so the floors that need not move
// keep their absolute heights. Stairs reach a floor by geometry (geom/stairwell.ts floorReached), so
// each op reports the stairs whose top floor changed. floor.delete refuses while other parts of the
// file name the floor or what is on it (sheets, views, constraints, roofs, refs like "upper.walls[0]",
// HA bindings on it) unless `force`, which drops or repairs them and lists what changed.
import { rehomeChimneys } from './chimney.ts';
import { releaseBelongs } from '../belongs.ts';
import type { HouseDocument, Path } from '../document.ts';
import { DEFAULTS, HouseError } from '../normalize.ts';
import type { House } from '../spec.ts';
import { OpError, floorIndex } from '../edit-ops.ts';
import { buildingEntry, dropEmptyEntry } from '../building-foundation.ts';
import { stackOf } from '../outbuild.ts';
import { floorReached } from '../../geom/stairwell.ts';
import { isRoofLevel, roofLevelIndex } from '../roof-level.ts';
import { floorIdProblem } from '../stable-ids.ts';
import { rawGrade } from '../within.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const EPS = 1e-6;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const ID = /^[A-Za-z][\w-]{0,40}$/;

export type FloorCommand =
  | { op: 'floor.insert'; above?: string; below?: string; id?: string; name?: string; height?: number; shift?: boolean; facade?: string | false; gap?: number }
  | { op: 'floor.delete'; floor: string; force?: boolean }
  | { op: 'floor.move'; floor: string; to?: number | 'up' | 'down' | 'above' | 'below'; above?: string; below?: string };

function house(doc: HouseDocument): House {
  try { return doc.house(); } catch (e) {
    if (e instanceof HouseError) throw new OpError(e.message);
    throw e;
  }
}

interface Level { id: string; z: number; pitch: number; height: number }

/** The stack `id` belongs to, bottom up, each floor with its pitch. */
function stack(h: House, id: string): Level[] {
  const f = h.floors.find((x) => x.id === id);
  if (!f) throw new OpError(`there is no floor '${id}'`, 'floor');
  const s = stackOf(h.floors, f).map((x, i) => ({ x, i })).sort((a, b) => a.x.z - b.x.z || a.i - b.i).map(({ x }) => x);
  return s.map((x, k) => ({ id: x.id, z: x.z, height: x.height, pitch: k + 1 < s.length ? s[k + 1].z - x.z : x.height }));
}

/** Writes the z's of `order` stacked from `base`; returns the floors whose level changed. */
function restack(doc: HouseDocument, order: Level[], base: number, skip?: string) {
  const moved: { floor: string; z: number; was: number }[] = [];
  let z = base;
  for (const l of order) {
    if (l.id !== skip && Math.abs(l.z - z) > EPS) {
      doc.set(['floors', floorIndex(doc.raw(), l.id), 'z'], r3(z));
      moved.push({ floor: l.id, z: r3(z), was: r3(l.z) });
    }
    z += l.pitch;
  }
  return moved;
}

/** Every stair's src -> the floor it climbs to (null: none). */
function reach(h: House): Map<string, string | null> {
  const out = new Map<string, string | null>();
  h.floors.forEach((f, fi) => f.stairs.forEach((st) => {
    const bi = floorReached(h.floors, fi, st);
    out.set(st.src, bi < 0 ? null : h.floors[bi].id);
  }));
  return out;
}
function stairChanges(before: Map<string, string | null>, after: House) {
  const now = reach(after);
  const out: { stair: string; was: string | null; now: string | null }[] = [];
  for (const [s, was] of before) if (now.has(s) && now.get(s) !== was) out.push({ stair: s, was, now: now.get(s)! });
  return out;
}

/** Puts the raw floor entries of `ids` (in this order) into the slots they hold now; the rest stay. */
function reorder(doc: HouseDocument, ids: string[]) {
  const now = (doc.raw().floors as any[]).map((f) => String(f?.id));
  const want = new Set(ids);
  let k = 0;
  const final = now.map((id) => (want.has(id) ? ids[k++] : id));
  final.forEach((id, i) => {
    const from = (doc.raw().floors as any[]).findIndex((f) => String(f?.id) === id);
    if (from !== i) doc.move(['floors'], from, i);
  });
}

function freeId(raw: any, want: string): string {
  const have = new Set((raw.floors ?? []).map((f: any) => String(f?.id)));
  if (!have.has(want)) return want;
  for (let k = 2; ; k++) if (!have.has(`${want}${k}`)) return `${want}${k}`;
}

// ---- floor.insert ------------------------------------------------------------------------------

/** The `facade:` of the first of these floors that there is (undefined: it has none of its own). */
export function facadeFrom(raw: any, ids: (string | undefined)[]): unknown {
  const id = ids.find((x) => x !== undefined);
  return id === undefined ? undefined : (raw.floors as any[]).find((f) => String(f?.id) === id)?.facade ?? undefined;
}

/** The `corner_boards:` of the first of these floors that there is, as facadeFrom (#885). */
export function cornersFrom(raw: any, ids: (string | undefined)[]): unknown {
  const id = ids.find((x) => x !== undefined), v = (raw.floors as any[]).find((f) => String(f?.id) === id)?.corner_boards;
  return v == null ? undefined : structuredClone(v);
}

export function insertFloor(doc: HouseDocument, c: { above?: string; below?: string; id?: string; name?: string; height?: number; shift?: boolean; facade?: string | false; gap?: number }) {
  if ((c.above === undefined) === (c.below === undefined)) throw new OpError('give one of above or below: the floor the new one goes next to', c.above === undefined ? 'above' : 'below');
  const side = c.above !== undefined ? 'above' : 'below';
  const ref = String(c[side]);
  const raw = doc.raw();
  const ri = floorIndex(raw, ref);
  if (isRoofLevel(raw.floors[ri])) throw new OpError(`${ref} is the roof level; insert next to a floor`, side);
  const reserved = typeof c.id === 'string' ? floorIdProblem(c.id) : null;
  if (reserved) throw new OpError(reserved, 'id');
  if (c.id !== undefined && (typeof c.id !== 'string' || !ID.test(c.id))) throw new OpError('a floor id is a short id: a letter, then letters, digits, _ or -', 'id');
  if (c.id !== undefined && (raw.floors ?? []).some((f: any) => String(f?.id) === c.id)) throw new OpError(`floor '${c.id}' already exists`, 'id');
  if (c.height !== undefined && !(c.height > 0.5 && c.height < 20)) throw new OpError('height is a floor height in metres, more than 0.5', 'height');
  const h = house(doc), before = reach(h);
  const s = stack(h, ref), p = s.findIndex((l) => l.id === ref);
  const height = c.height ?? Number(raw.defaults?.height ?? DEFAULTS.height);
  const at = side === 'above' ? p + 1 : p;
  const bottom = at === 0 && !c.shift;                // a basement: the floors over it stay where they are
  const id = c.id ?? freeId(raw, bottom ? 'basement' : 'floor');
  // the slab between it and the floor next to it: the top floor of a stack has none over it yet
  if (c.gap !== undefined && !(c.gap >= 0 && c.gap <= 1)) throw new OpError('gap is the slab between two floors, 0 to 1 m', 'gap');
  const gap = c.gap ?? 0, last = at === s.length;
  if (last && at > 0) s[at - 1] = { ...s[at - 1], pitch: s[at - 1].pitch + gap };
  const fresh: Level = { id, z: NaN, height, pitch: last ? height : height + gap };
  const order = [...s.slice(0, at), fresh, ...s.slice(at)];
  const base = bottom ? s[0].z - fresh.pitch : s[0].z;
  const z = r3(base + order.slice(0, at).reduce((a, l) => a + l.pitch, 0));
  const moved = restack(doc, order, base, id);
  const entry: Record<string, unknown> = { id };
  if (c.name !== undefined) entry.name = c.name;
  const b = h.floors.find((f) => f.id === ref)?.building;
  if (b) entry.building = b;
  entry.z = z;
  if (c.height !== undefined) entry.height = r3(c.height);
  // the outer walls look like those of the floor it is added to (#600): the one below, else above
  const facade = c.facade !== undefined ? c.facade : facadeFrom(doc.raw(), [order[at - 1]?.id, order[at + 1]?.id]);
  if (facade !== undefined) entry.facade = facade;
  const corners = c.facade !== undefined ? undefined : cornersFrom(doc.raw(), [order[at - 1]?.id, order[at + 1]?.id]);
  if (corners !== undefined) entry.corner_boards = corners;
  // next to `ref` in the file (above: after it); inserted with a list so it is written as a block map
  const k = floorIndex(doc.raw(), ref) + (side === 'above' ? 1 : 0);
  const lk = roofLevelIndex(doc.raw());
  const slot = lk >= 0 && k > lk ? lk : k;
  doc.insert(['floors'], slot, { ...entry, walls: [{ x: 0 }] });
  doc.remove(['floors', slot, 'walls']);
  const stairs = stairChanges(before, house(doc));
  return { id, z, ...(moved.length ? { moved } : {}), ...(stairs.length ? { stairs } : {}) };
}

// ---- floor.delete ------------------------------------------------------------------------------

export interface FloorRef { at: string; ref: string; what: string; effect?: string }

const HA_KEYS = new Set(['entity', 'entity_down', 'sensor', 'area', 'temperature', 'humidity', 'co2', 'pm25', 'voc', 'lock', 'presence', 'soc', 'power', 'progress']);
const NOT_REFS = new Set(['building', 'id', 'name', 'type', 'kind', 'model', 'material', 'title', 'text', 'note', 'number']);
const FLOOR_KEYS = new Set(['floor', 'level', 'on', 'from', 'to']);

const pathText = (p: Path) => p.reduce<string>((s, k) => typeof k === 'number' ? `${s}[${k}]` : s ? `${s}.${k}` : String(k), '');

/** The ids of things on the floor (walls, openings, items with an `id`). */
function ownIds(f: any): Set<string> {
  const out = new Set<string>();
  const walk = (v: any) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!isObj(v)) return;
    if (typeof v.id === 'string' && v.id) out.add(v.id);
    for (const x of Object.values(v)) walk(x);
  };
  for (const [k, v] of Object.entries(f)) if (k !== 'id') walk(v);
  return out;
}

/** HA bindings on the floor: lost with it. */
function bindings(f: any, fid: string): FloorRef[] {
  const out: FloorRef[] = [];
  const walk = (v: any, at: string) => {
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${at}[${i}]`));
    if (!isObj(v)) return;
    for (const [k, x] of Object.entries(v)) {
      if (HA_KEYS.has(k) && typeof x === 'string' && x) out.push({ at: `${at}.${k}`, ref: x, what: 'Home Assistant binding' });
      else if (k === 'segments' && Array.isArray(x) && x.every((e) => typeof e === 'string')) x.forEach((e, i) => out.push({ at: `${at}.${k}[${i}]`, ref: e, what: 'Home Assistant binding' }));   // a strip's (#966)
      else walk(x, `${at}.${k}`);
    }
  };
  for (const [k, v] of Object.entries(f)) if (k !== 'id') walk(v, `${fid}.${k}`);
  return out;
}

/** Places outside the floor that name it or what is on it: [path in the file, the value, what it is]. */
function fileRefs(raw: any, fi: number): { path: Path; key: string | number; ref: string }[] {
  const f = raw.floors[fi], fid = String(f.id);
  const ids = ownIds(f);
  const esc = fid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^(${esc}\\.[a-z_]+\\[|${esc}[:/]|[a-z_]+:${esc}:)`);
  const out: { path: Path; key: string | number; ref: string }[] = [];
  const walk = (v: any, path: Path) => {
    if (Array.isArray(v)) return v.forEach((x, i) => {
      if (typeof x === 'string' && (pattern.test(x) || ids.has(x))) out.push({ path: [...path, i], key: i, ref: x });
      else walk(x, [...path, i]);
    });
    if (!isObj(v)) return;
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string') {
        if (NOT_REFS.has(k)) continue;
        if ((FLOOR_KEYS.has(k) && x === fid) || pattern.test(x) || ids.has(x)) out.push({ path: [...path, k], key: k, ref: x });
      } else walk(x, [...path, k]);
    }
  };
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'floors') {
      (v as any[]).forEach((g, gi) => {
        if (gi === fi || !isObj(g)) return;
        // other floors: only references, never a room's `floor` material or a wall's `to` point
        for (const [gk, gv] of Object.entries(g)) if (gk !== 'id' && gk !== 'rooms') walk(gv, ['floors', gi, gk]);
      });
    } else if (!['format', 'house', 'language', 'defaults', 'materials', 'models', 'opening_styles'].includes(k)) walk(v, [k]);
  }
  return out;
}

const describe = (raw: any, path: Path): string => {
  const top = path[0];
  if (top === 'sheets') return path.includes('views') ? 'sheet view' : 'sheet';
  if (top === 'views') return 'saved view';
  if (top === 'constraints') return 'constraint';
  if (top === 'ha_sensors') return 'spatial sensor';
  if (top === 'collections') return 'collection';
  if (top === 'circuits') return 'circuit';
  if (top === 'floors' && isRoofLevel(raw.floors[path[1] as number])) return 'roof';
  if (top === 'floors' && path[2] === 'chimneys') return 'chimney';
  if (top === 'site') return path[path.length - 1] === 'level' ? 'garden thing on its level' : 'garden thing';
  return String(top);
};

function within(p: Path, q: Path) { return q.length < p.length && q.every((k, i) => p[i] === k); }
function cmpDesc(a: Path, b: Path) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    return typeof a[i] === 'number' && typeof b[i] === 'number' ? (b[i] as number) - (a[i] as number) : String(b[i]).localeCompare(String(a[i]));
  }
  return b.length - a.length;
}

export function deleteFloor(doc: HouseDocument, c: { floor: string; force?: boolean }) {
  const raw = doc.raw();
  const fi = floorIndex(raw, c.floor);
  const f = raw.floors[fi], fid = String(f.id);
  if (isRoofLevel(f)) throw new OpError(`${fid} is the roof level; delete its roofs with roof.delete`, 'floor');
  const h = house(doc), before = reach(h);
  const s = stack(h, fid), p = s.findIndex((l) => l.id === fid);
  const main = !h.floors.find((x) => x.id === fid)?.building;
  if (main && s.length === 1) throw new OpError(`${fid} is the house's only floor; a house needs one`, 'floor');

  const refs: FloorRef[] = [];
  const hi = h.floors.findIndex((x) => x.id === fid);
  h.floors.forEach((A, ai) => A.stairs.forEach((st) => {
    if (ai !== hi && floorReached(h.floors, ai, st) === hi) refs.push({ at: st.src, ref: fid, what: 'stair climbing to it' });
  }));
  const found = fileRefs(raw, fi);
  for (const r of found) refs.push({ at: pathText(r.path), ref: r.ref, what: describe(raw, r.path) });
  const ha = bindings(f, fid);
  refs.push(...ha);
  if (refs.length && !c.force) {
    const list = refs.slice(0, 12).map((r) => `${r.at} (${r.what}${r.ref !== fid ? `: ${r.ref}` : ''})`).join(', ');
    throw new OpError(`floor ${fid} is referenced: ${list}${refs.length > 12 ? ` and ${refs.length - 12} more` : ''}; pass force: true to delete it and drop or repair these`, 'force');
  }

  // repair or drop the references in the file (deepest and last first, so the paths stay right)
  const below = s[p - 1]?.id, above = s[p + 1]?.id;
  const fz = s[p].z, grade = rawGrade(raw);
  const repaired = new Map<string, string>();
  const drops: Path[] = [];
  const sets: { path: Path; value: unknown; note: string }[] = [];
  for (const r of found) {
    const at = pathText(r.path), parent = r.path.slice(0, -1), roof = describe(raw, r.path) === 'roof';
    if (roof && r.key === 'floor') {
      const to = below ?? above;
      if (to) { sets.push({ path: r.path, value: to, note: `now on ${to}` }); continue; }
    }
    if (r.key === 'level' && r.ref === fid) {
      const z = Number(doc.get([...parent, 'z']) ?? 0);
      sets.push({ path: [...parent, 'z'], value: r3(z + fz - grade), note: '' });
      drops.push(r.path); repaired.set(at, 'on the garden\'s level, at the same height'); continue;
    }
    if (typeof r.key === 'number' || ['views', 'grid', 'car'].includes(String(r.path[0])) && r.path.length <= 3 && r.key === 'floor') {
      drops.push(r.path); repaired.set(at, typeof r.key === 'number' ? 'removed from its list' : 'floor key removed'); continue;
    }
    if (r.path[2] === 'chimneys' && r.key === 'to') { drops.push(r.path); repaired.set(at, 'goes as high as the building does'); continue; }   // #859
    // a map value: drop the list entry holding it (a sheet view, a constraint), else the key
    let q = parent;
    while (q.length && typeof q[q.length - 1] !== 'number') q = q.slice(0, -1);
    if (q.length && !(q[0] === 'floors' && q.length <= 2)) { drops.push(q); repaired.set(at, `${pathText(q)} removed`); }
    else { drops.push(r.path); repaired.set(at, 'key removed'); }
  }
  for (const x of sets) { doc.set(x.path, x.value); if (x.note) repaired.set(pathText(x.path), x.note); }
  const uniq = drops.filter((d, i) => !drops.some((e, j) => (j < i && pathText(e) === pathText(d)) || within(d, e)));
  uniq.sort(cmpDesc).forEach((d) => doc.remove(d));

  const lost: Record<string, number> = {};
  for (const [k, v] of Object.entries(f)) if (Array.isArray(v) && v.length) lost[k] = v.length;
  rehomeChimneys(doc, fid);                    // a chimney that starts here goes on from the floor over it (#859)
  doc.remove(['floors', floorIndex(doc.raw(), fid)]);
  if (f.building) {
    // the building's last floor takes the building with it: an entry that says where a building without floors stands
    // would not load (#746)
    const left = doc.raw(), i = buildingEntry(left, f.building);
    if (i >= 0 && !(left.floors ?? []).some((x: any) => x?.building === f.building)) doc.remove(left.buildings.length > 1 ? ['buildings', i] : ['buildings']);
    else dropEmptyEntry(doc, f.building);      // its foundation goes with its lowest floor (#640)
    releaseBelongs(doc, h);                    // and what belonged to a building now gone stays without it (#857)
  }
  // close the gap: the floors over it come down by its pitch (the lowest gone: the rest stay put)
  const rest = s.filter((l) => l.id !== fid);
  const moved = rest.length ? restack(doc, rest, p === 0 ? s[1].z : s[0].z) : [];
  const after = house(doc);
  const stairs = stairChanges(before, after);
  const changed = refs.map((r) => ({ ...r, effect: r.what === 'stair climbing to it' ? `now climbs to ${stairs.find((x) => x.stair === r.at)?.now ?? reach(after).get(r.at) ?? 'no floor'}` : r.what === 'Home Assistant binding' ? 'dropped' : repaired.get(r.at) ?? 'repaired' }));
  return { id: fid, ...(Object.keys(lost).length ? { lost } : {}), ...(changed.length ? { refs: changed } : {}), ...(moved.length ? { moved } : {}), ...(stairs.length ? { stairs } : {}) };
}

// ---- floor.move --------------------------------------------------------------------------------

export function moveFloor(doc: HouseDocument, c: { floor: string; to?: unknown; above?: string; below?: string }) {
  const given = ['to', 'above', 'below'].filter((k) => (c as any)[k] !== undefined);
  if (given.length !== 1) throw new OpError('give one of to (a position, 0 the lowest, or up/down), above or below (a floor id)', given[1] ?? 'to');
  const raw = doc.raw();
  const fi = floorIndex(raw, c.floor), fid = String(raw.floors[fi].id);
  if (isRoofLevel(raw.floors[fi])) throw new OpError(`${fid} is the roof level; it stays on top`, 'floor');
  const h = house(doc), before = reach(h);
  const s = stack(h, fid), p = s.findIndex((l) => l.id === fid);
  const others = s.filter((l) => l.id !== fid);
  let at: number;
  if (c.to !== undefined) {
    if (c.to === 'up' || c.to === 'above') at = p + 1;
    else if (c.to === 'down' || c.to === 'below') at = p - 1;
    else if (Number.isInteger(c.to)) at = c.to as number;
    else throw new OpError('to is a position in the stack (0 the lowest) or up or down', 'to');
    if (at < 0 || at > others.length) throw new OpError(`${fid} cannot go ${typeof c.to === 'number' ? `to position ${c.to}` : c.to}: its stack has ${s.length} floors (positions 0 to ${s.length - 1})`, 'to');
  } else {
    const key = c.above !== undefined ? 'above' : 'below', ref = String((c as any)[key]);
    const k = others.findIndex((l) => l.id === ref);
    if (ref === fid) throw new OpError(`${fid} cannot go ${key} itself`, key);
    if (k < 0) throw new OpError(`${ref} is not a floor in ${fid}'s stack${(raw.floors as any[]).some((f) => String(f?.id) === ref) ? ' (another building)' : ''}`, key);
    at = key === 'above' ? k + 1 : k;
  }
  if (at === p) return { id: fid, position: p };
  const order = [...others.slice(0, at), s[p], ...others.slice(at)];
  const moved = restack(doc, order, s[0].z);
  reorder(doc, order.map((l) => l.id));
  const stairs = stairChanges(before, house(doc));
  return { id: fid, position: at, ...(moved.length ? { moved } : {}), ...(stairs.length ? { stairs } : {}) };
}

export function facadeValue(v: unknown): string | false | undefined {
  if (v === undefined) return undefined;
  if (v !== false && (typeof v !== 'string' || !v)) throw new OpError('facade is a material id, "#rrggbb" or false', 'facade');
  return v as string | false;
}

export function floorCommand(doc: HouseDocument, c: FloorCommand, len: (v: unknown, field: string) => number | undefined) {
  const bool = (v: unknown, f: string) => { if (v !== undefined && typeof v !== 'boolean') throw new OpError(`${f} is true or false`, f); return v === true; };
  const str = (v: unknown, f: string) => { if (v !== undefined && (typeof v !== 'string' || !v)) throw new OpError(`${f} is a floor id`, f); return v as string | undefined; };
  switch (c.op) {
    case 'floor.insert': return insertFloor(doc, { above: str(c.above, 'above'), below: str(c.below, 'below'), id: c.id, name: c.name === undefined ? undefined : String(c.name), height: c.height === undefined ? undefined : len(c.height, 'height'), shift: bool(c.shift, 'shift'), facade: facadeValue(c.facade), gap: c.gap === undefined ? undefined : len(c.gap, 'gap') });
    case 'floor.delete': return deleteFloor(doc, { floor: str(c.floor, 'floor')!, force: bool(c.force, 'force') });
    case 'floor.move': return moveFloor(doc, { floor: str(c.floor, 'floor')!, to: c.to, above: str(c.above, 'above'), below: str(c.below, 'below') });
  }
}
