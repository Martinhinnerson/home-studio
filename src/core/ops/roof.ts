// Roofs, dormers and chimneys as commands (#117): roof.add, roof.set, roof.delete, dormer.add, dormer.set
// and dormer.delete on the roof level's roofs (#368; an old file's site.roofs in place). The command layer (src/app/commands.ts) hands each command here;
// these functions parse it, change the file through the document (comments and order stay) and check
// the result with the normalizer and the roof builder itself (a dormer past the ridge or a hip, on the
// wrong slope, or a window that does not fit is refused with the builder's message). They throw OpError
// with the field, leaving the caller to drop the staged text.
//
// Identity: a roof is its name (unique; written on add, so it stays put when roofs are added),
// "roof.roofs[i]" (the roof level's id), "site.roofs[i]" (the same i: the editor's and older batches'
// name) or an alias; a dormer "<roof>.dormers[k]" or an alias. The roofs are changed where the file
// keeps them: on its roof level (src/core/roof-level.ts), else in site.roofs (until `home-studio migrate`).
// The old single `site.roof` becomes a one-roof `site.roofs` on the first roof command.
import { gambrelOf } from '../../geom/gambrel.ts';
import { gableShape } from '../../geom/gable-shape.ts';
import { slopeOf, slopeProfile } from '../../geom/dormer.ts';
import type { HouseDocument } from '../document.ts';
import { normalize, PARAPET } from '../normalize.ts';
import type { Floor, House, Rect, Roof, Side } from '../spec.ts';
import { parseLength } from '../units.ts';
import { OpError, parseWallRef } from '../edit-ops.ts';
import { buildRoofs } from '../../geom/roof.ts';
import { ceilingOf, outerBox, topFloor } from '../../geom/site.ts';
import { reachOf } from '../../geom/roof-outline.ts';
import { Materials } from '../../geom/materials.ts';
import type { FloorBuild } from '../../geom/scene.ts';
import { leanSide, leansOn } from '../lean-to.ts';
import { rawRoofs, roofLevelIndex, roofsPath, roofSrcPrefix } from '../roof-level.ts';
import { moveRoofsToLevel } from '../../migrate/roof-level.ts';
import { floorIdProblem } from '../stable-ids.ts';

export const ROOF_TYPES = ['gable', 'hip', 'shed', 'flat', 'gambrel', 'half-hip'] as const;
export type RoofType = typeof ROOF_TYPES[number];
const SIDES = ['n', 's', 'e', 'w'];
const MATERIALS = ['material', 'gables', 'fascia', 'barge', 'ridge_cap'] as const;
/** The keys roof.add and roof.set take beyond `roof`/`floor`: as in the file, plus the outline (walls, points) and ridge_height. */
export const ROOF_FIELDS = ['name', 'floor', 'type', 'rect', 'walls', 'points', 'ridge', 'pitch', 'lower_pitch', 'break', 'hip_drop', 'ridge_offset', 'other_pitch', 'ridge_height', 'overhang', 'eave', 'low', 'against', 'joins', 'continues', 'follow', 'wall',
  'material', 'gables', 'gutters', 'fascia', 'barge', 'ridge_cap', 'gable_facade', 'chimney', 'parapet'];
export const DORMER_FIELDS = ['type', 'side', 'at', 'width', 'setback', 'eave', 'pitch', 'overhang', 'material', 'walls', 'window'];
/** The order the keys are written in, so a roof reads the same however it was made. */
const ROOF_ORDER = ['name', 'floor', 'type', 'rect', 'wall', 'follow', 'ridge', 'pitch', 'lower_pitch', 'break', 'hip_drop', 'ridge_offset', 'other_pitch', 'overhang', 'parapet', 'eave', 'low', 'against', 'joins', 'continues', 'material', 'gables', 'gutters', 'fascia', 'barge', 'ridge_cap', 'gable_facade', 'chimney', 'dormers'];

export type RoofCommand = { op: string; [k: string]: unknown };
/** A roof or dormer alias of the batch: the roof's index in site.roofs, and the dormer's. */
export type RoofTarget = { kind: 'roof'; i: number; k?: number };
type Aliases = Map<string, { kind: string } & Record<string, any>>;

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (message: string, field?: string): never => { throw new OpError(message, field); };

/** A roof's pitch is 0 to under this many degrees. */
export const ROOF_PITCH_LIMIT = 80;

// ---- values -------------------------------------------------------------------------------------

function len(v: unknown, field: string, signed = false): number {
  if (typeof v === 'number') { if (!Number.isFinite(v) || (!signed && v < 0)) fail(`${field} must be a ${signed ? '' : 'non-negative '}length in metres`, field); return v; }
  if (typeof v === 'string') { const r = parseLength(v, { signed }); if (!r.ok) fail(`${field}: ${r.message}`, field); return (r as { metres: number }).metres; }
  return fail(`${field} must be a length: metres or text like "90 cm"`, field);
}
function pt(v: unknown, field: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2) fail(`${field} must be [x, y] in metres`, field);
  return [r3(len((v as unknown[])[0], field, true)), r3(len((v as unknown[])[1], field, true))];
}
function deg(v: unknown, field: string, max: number = ROOF_PITCH_LIMIT): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v >= max) fail(`${field} is degrees, 0 to under ${max}`, field);
  return v as number;
}
function material(v: unknown, field: string): string {
  if (typeof v !== 'string' || !v.trim()) fail(`${field} is a material id or "#rrggbb"`, field);
  return v as string;
}
function rectOf(v: unknown, field = 'rect'): Rect {
  if (!Array.isArray(v) || v.length !== 4) fail(`${field} is [x0, y0, x1, y1] in metres`, field);
  const q = (v as unknown[]).map((x) => r3(len(x, field, true))) as Rect;
  if (!(q[0] < q[2] && q[1] < q[3])) fail(`${field} needs x0 < x1 and y0 < y1`, field);
  return q;
}

// ---- reading the roofs --------------------------------------------------------------------------

const roofsOf = (raw: any): any[] => rawRoofs(raw);
/** The path of roof i (and below it) in the file. */
const roofPathOf = (doc: HouseDocument, i?: number, ...rest: (string | number)[]): (string | number)[] => [...roofsPath(doc.raw()), ...(i === undefined ? [] : [i]), ...rest];
/** Roof i's src: "roof.roofs[i]" (or "site.roofs[i]" in an old file). */
const srcOf = (doc: HouseDocument, i: number): string => `${roofSrcPrefix(doc.raw())}[${i}]`;

/** Removes the whole roofs list (to write it again as a block list); an empty site goes too. */
function dropList(doc: HouseDocument): void {
  doc.remove(roofPathOf(doc));
  const site = doc.raw().site;
  if (roofLevelIndex(doc.raw()) < 0 && isObj(site) && !Object.keys(site).length) doc.remove(['site']);   // else `site: {}` would make it all one line
}
/** The roof's name as the normalizer gives it (an unnamed one: Roof, or Roof 1, Roof 2 … among several). */
const nameAt = (list: any[], i: number): string => (isObj(list[i]) && list[i].name ? String(list[i].name) : list.length > 1 ? `Roof ${i + 1}` : 'Roof');

/** The old single site.roof becomes site.roofs (once, before the first change). */
function migrate(doc: HouseDocument): void {
  const raw = doc.raw();
  if (!isObj(raw.site) || !isObj(raw.site.roof) || (Array.isArray(raw.site.roofs) && raw.site.roofs.length)) return;
  const old = raw.site.roof;
  doc.remove(['site', 'roof']);
  if (raw.site.roofs !== undefined) doc.remove(['site', 'roofs']);
  doc.insert(['site', 'roofs'], 0, { ...old, name: old.name ?? 'Roof' });
}

/** Unnamed roofs get the name they have now written down, so adding or removing one renames none. */
function pinNames(doc: HouseDocument): void {
  const list = roofsOf(doc.raw());
  list.forEach((r, i) => { if (isObj(r) && !r.name) doc.set(roofPathOf(doc, i, 'name'), nameAt(list, i)); });
}

function roofIndex(doc: HouseDocument, v: unknown, aliases: Aliases, field = 'roof'): number {
  if (typeof v !== 'string' || !v) return fail(`${field} is a roof's name, "roof.roofs[0]" or an alias`, field);
  const list = roofsOf(doc.raw());
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'roof' || t.k !== undefined) fail(`${v} is not a roof alias from this batch`, field);
    return t!.i;
  }
  const k = roofLevelIndex(doc.raw());
  let m = /^site\.roofs\[(\d+)\]$/.exec(v) ?? (k >= 0 ? new RegExp(`^${String(doc.raw().floors[k].id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.roofs\\[(\\d+)\\]$`).exec(v) : null);
  if (v === 'site.roof') m = ['', '0'] as unknown as RegExpExecArray;
  if (m) {
    const i = Number(m[1]);
    if (!isObj(list[i])) fail(`there is no roof ${v}`, field);
    return i;
  }
  const i = list.findIndex((_, k) => nameAt(list, k) === v);
  if (i < 0) fail(`there is no roof '${v}'${list.length ? `; the roofs are ${list.map((_, k) => nameAt(list, k)).join(', ')}` : ''}`, field);
  return i;
}

function dormerIndex(doc: HouseDocument, v: unknown, aliases: Aliases): { i: number; k: number } {
  if (typeof v !== 'string' || !v) return fail('dormer is "roof.roofs[0].dormers[0]", "<roof name>.dormers[0]" or an alias', 'dormer');
  let i: number, k: number;
  if (v.startsWith('@')) {
    const t = aliases.get(v);
    if (!t || t.kind !== 'roof' || t.k === undefined) fail(`${v} is not a dormer alias from this batch`, 'dormer');
    ({ i, k } = t as unknown as { i: number; k: number });
  } else {
    const m = /^(.+)\.dormers\[(\d+)\]$/.exec(v);
    if (!m) return fail(`expected a dormer like "roof.roofs[0].dormers[0]" or "Main.dormers[0]", not '${v}'`, 'dormer');
    i = roofIndex(doc, m[1], aliases, 'dormer');
    k = Number(m[2]);
  }
  const ds = roofsOf(doc.raw())[i]?.dormers;
  if (!Array.isArray(ds) || !isObj(ds[k])) fail(`there is no dormer ${v}`, 'dormer');
  return { i, k };
}

/** What a roof comes to: its rectangle, the ridge's direction, the eaves and the ridge above its floor. */
export interface RoofInfo { rect: Rect; axis: 'x' | 'y'; eave: number; half: number; ridgeHeight: number; floor: string }
export function roofInfo(house: House, i: number): RoofInfo | null {
  const roof = house.site.roofs[i];
  if (!roof) return null;
  const top = topFloor(house);
  const floor = house.floors.find((f) => f.id === (roof.floor ?? top.id));
  if (!floor) return null;
  const rect = roof.rect ?? outerBox(floor);
  if (!rect) return null;
  const knee = ceilingOf(floor, house)?.knee ?? null;
  const eave = roof.eave ?? (knee || floor.height);
  const w = rect[2] - rect[0], d = rect[3] - rect[1];
  const axis: 'x' | 'y' = roof.ridge ?? (w >= d ? 'x' : 'y');
  // a shed roof rises across its whole width from its low side; the others to a ridge in the middle
  const run = roof.outline ? reachOf(roof.outline) : roof.type === 'shed' ? (roof.low === 'e' || roof.low === 'w' ? w : d) : (axis === 'x' ? d : w) / 2;
  const slope = roof.type === 'flat' ? 0 : Math.tan((roof.pitch * Math.PI) / 180);
  const gam = roof.outline ? null : gambrelOf(roof, run);        // two slopes a side (#871)
  let sh = null;
  try { sh = roof.outline ? null : gableShape(roof, run); } catch { /* a ridge outside the walls: the builder says so */ }
  return { rect: rect.map(r3) as Rect, axis, eave, half: run, ridgeHeight: eave + (gam ? gam.ridgeRise : sh ? sh.rise : run * slope), floor: floor.id };
}

/** Normalize, then build the roofs: what the builder refuses (a dormer past a hip, on the wrong slope) is refused here. */
function check(doc: HouseDocument, field?: string): House {
  let house: House;
  try { house = doc.house(); } catch (e) { return fail((e as Error).message, field); }
  const floors = house.floors.map((f) => ({ key: f.id, knee: ceilingOf(f, house)?.knee ?? null, exterior: [] }) as unknown as FloorBuild);   // a building at an angle puts its roofs there (#603)
  try { buildRoofs(house, floors, new Materials(house.materials)); } catch (e) { fail((e as Error).message, field); }
  return house;
}

// ---- the outline --------------------------------------------------------------------------------

/** The rectangle given as rect, the walls it rests on (their outer faces) or an outline of points; undefined: none given. */
function outline(doc: HouseDocument, c: RoofCommand, floorId: string | null): { rect?: Rect | null; floor?: string } {
  const keys = ['rect', 'walls', 'points'].filter((k) => c[k] !== undefined);
  if (keys.length > 1) fail('give one of rect, walls, points', keys[1]);
  if (!keys.length) return {};
  const k = keys[0];
  if (k === 'rect') return { rect: c.rect === null ? null : rectOf(c.rect) };
  if (k === 'points') {
    if (!Array.isArray(c.points) || c.points.length < 3) fail('points is an outline of [x, y] (a rectangle)', 'points');
    const ps = (c.points as unknown[]).map((p) => pt(p, 'points'));
    const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
    const q: Rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const corner = (p: [number, number]) => (Math.abs(p[0] - q[0]) < 1e-6 || Math.abs(p[0] - q[2]) < 1e-6) && (Math.abs(p[1] - q[1]) < 1e-6 || Math.abs(p[1] - q[3]) < 1e-6);
    const corners = new Set(ps.filter(corner).map((p) => p.join(',')));
    if (!ps.every(corner) || corners.size !== 4) fail('a roof covers a rectangle: split an L-shaped outline into rectangles, one roof each, the lower ones with joins (the higher roof\'s name)', 'points');
    return { rect: rectOf(q, 'points') };
  }
  if (!Array.isArray(c.walls) || !c.walls.length) fail('walls is a list of walls like "ground.walls[0]"', 'walls');
  const raw = doc.raw();
  const house = normalize(raw);
  const ts = (c.walls as unknown[]).map((w) => { if (typeof w !== 'string') fail('walls is a list of walls like "ground.walls[0]"', 'walls'); return parseWallRef(raw, w as string, 'walls'); });
  const fis = new Set(ts.map((t) => t.fi));
  if (fis.size > 1) fail('the walls a roof rests on are on one floor', 'walls');
  const fl = house.floors[ts[0].fi];
  if (floorId && floorId !== fl.id) fail(`the walls are on floor ${fl.id}, not ${floorId}`, 'walls');
  const rs = ts.map((t) => fl.walls[t.wi].rect);
  return { floor: fl.id, rect: [Math.min(...rs.map((q) => q[0])), Math.min(...rs.map((q) => q[1])), Math.max(...rs.map((q) => q[2])), Math.max(...rs.map((q) => q[3]))].map(r3) as Rect };
}

/** `wall`: the curved wall's id, given one if it has none, so the roof stays on it when walls come and go. */
function onWall(doc: HouseDocument, c: RoofCommand): { id: string; floor: string } | null {
  if (typeof c.wall !== 'string' || !c.wall) return null;
  if (c.rect || c.walls || c.points || c.follow) fail('give wall, follow or an outline, not two of them', 'wall');
  const raw = doc.raw(), { fi, wi } = parseWallRef(raw, c.wall, 'wall'), w = raw.floors[fi].walls[wi];
  if (!w.bulge) fail(`${c.wall} is not a curved wall`, 'wall');
  let id = w.id as string | undefined;
  if (!id) {
    const taken = new Set(raw.floors.flatMap((f: any) => (f?.walls ?? []).map((x: any) => x?.id)));
    id = 'bay';
    for (let n = 2; taken.has(id); n++) id = `bay-${n}`;
    doc.set(['floors', fi, 'walls', wi, 'id'], id);
  }
  return { id, floor: String(raw.floors[fi].id) };
}

// ---- the keys -----------------------------------------------------------------------------------

/** The file keys a roof.add or roof.set gives (null: remove the key), checked one by one. */
function roofKeys(c: RoofCommand, type: RoofType): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const put = (k: string, f: (v: unknown) => unknown) => { if (c[k] !== undefined) out[k] = c[k] === null ? null : f(c[k]); };
  put('name', (v) => { if (typeof v !== 'string' || !v.trim()) fail('name must be a non-empty string', 'name'); return (v as string).trim(); });
  put('type', (v) => { if (!ROOF_TYPES.includes(v as RoofType)) fail('type is gable, hip, shed, flat, gambrel or half-hip', 'type'); return v; });
  put('ridge', (v) => { if (v !== 'x' && v !== 'y') fail('ridge is x or y (the direction it runs)', 'ridge'); return v; });
  put('pitch', (v) => r3(deg(v, 'pitch')));
  if (type !== 'flat' && out.pitch === 0) fail(`a ${type} roof needs a pitch above 0 (a flat roof has none)`, 'pitch');
  put('overhang', (v) => {
    if (isObj(v)) {
      for (const k of Object.keys(v)) if (k !== 'eaves' && k !== 'gables') fail(`overhang is metres, or {eaves, gables}; not ${k}`, 'overhang');
      const o: Record<string, number> = {};
      if (v.eaves !== undefined) o.eaves = r3(len(v.eaves, 'overhang'));
      if (v.gables !== undefined) o.gables = r3(len(v.gables, 'overhang'));
      return o;
    }
    return r3(len(v, 'overhang'));
  });
  put('eave', (v) => r3(len(v, 'eave')));
  put('lower_pitch', (v) => { if (type !== 'gambrel') fail('only a gambrel roof has a lower pitch', 'lower_pitch'); return r3(deg(v, 'lower_pitch')); });
  put('break', (v) => { if (type !== 'gambrel') fail('only a gambrel roof has a break', 'break'); return r3(len(v, 'break')); });
  put('hip_drop', (v) => { if (type !== 'half-hip') fail('only a half-hipped roof (type half-hip) has hip_drop', 'hip_drop'); const h = r3(len(v, 'hip_drop')); if (h <= 0) fail('hip_drop is metres down from the ridge, above 0', 'hip_drop'); return h; });
  put('ridge_offset', (v) => { if (type !== 'gable') fail('only a gable roof has its ridge off centre', 'ridge_offset'); return r3(len(v, 'ridge_offset', true)); });
  put('other_pitch', (v) => { if (type !== 'gable') fail('only a gable roof has a pitch per side', 'other_pitch'); const p = r3(deg(v, 'other_pitch')); if (p === 0) fail('other_pitch is above 0 degrees', 'other_pitch'); return p; });
  put('low', (v) => { if (!SIDES.includes(v as string)) fail('low is the side a shed roof slopes down to: n, s, e or w', 'low'); return v; });
  put('against', (v) => {
    const list = Array.isArray(v) ? v : [v];
    if (!list.length || !list.every((s) => SIDES.includes(s))) fail('against is a side (n, s, e, w) or a list of them', 'against');
    return list.length === 1 ? list[0] : [...new Set(list)];
  });
  put('joins', (v) => { if (typeof v !== 'string' || !v) fail('joins is the name of the higher roof it runs into', 'joins'); return v; });
  for (const k of MATERIALS) put(k, (v) => (v === false && k !== 'material' && k !== 'gables' ? false : material(v, k)));
  put('gutters', (v) => (v === false ? false : material(v, 'gutters')));
  put('follow', (v) => { if (typeof v !== 'boolean') fail('follow is true (along the outer walls) or false (their box)', 'follow'); return v; });
  put('wall', (v) => { if (typeof v !== 'string' || !v) fail('wall is the id of a curved wall', 'wall'); return v; });
  put('gable_facade', (v) => { if (typeof v !== 'boolean') fail('gable_facade is true or false', 'gable_facade'); return v; });
  return out;
}

/** A chimney value: {at, size, material} merged over the one there; true puts one in the middle of the ridge. */
function chimneyValue(v: unknown, old: any, info: RoofInfo | null): Record<string, unknown> | null {
  if (v === null || v === false) return null;
  const base: Record<string, unknown> = isObj(old) ? { ...old } : {};
  if (v === true) {
    if (!info) fail('the roof has no outline yet: give the chimney at [x, y]', 'chimney');
    const q = info!.rect;
    return { ...base, at: base.at ?? [r3((q[0] + q[2]) / 2), r3((q[1] + q[3]) / 2)] };
  }
  if (!isObj(v)) return fail('chimney is {at: [x, y], size: [w, d], material}, true, or null to remove it', 'chimney');
  for (const k of Object.keys(v)) if (!['at', 'size', 'material'].includes(k)) fail(`chimney takes at, size and material, not ${k}`, 'chimney');
  if (v.at !== undefined) base.at = pt(v.at, 'chimney');
  if (v.size !== undefined) {
    if (v.size === null) delete base.size;
    else { const s = pt(v.size, 'chimney'); if (s[0] <= 0.05 || s[1] <= 0.05) fail('chimney size is [w, d], more than 5 cm each', 'chimney'); base.size = s; }
  }
  if (v.material !== undefined) { if (v.material === null) delete base.material; else base.material = material(v.material, 'chimney'); }
  if (!base.at) fail('a chimney needs at: [x, y]', 'chimney');
  return base;
}

/** A flat roof's parapet (#881): true, a height, or {height, cap} merged over the one there; null or false takes it away. */
function parapetValue(v: unknown, old: unknown, type: RoofType): unknown {
  if (v === null || v === false) return null;
  if (type !== 'flat') fail(`only a flat roof has a parapet, not a ${type} one`, 'parapet');
  const was: Record<string, unknown> = isObj(old) ? { ...old } : typeof old === 'number' ? { height: old } : {};
  if (v !== true && !isObj(v)) v = { height: v };
  for (const [k, x] of Object.entries(isObj(v) ? v : {})) {
    if (k !== 'height' && k !== 'cap') fail(`parapet takes height and cap, not ${k}`, 'parapet');
    if (x === null) { delete was[k]; continue; }
    if (k === 'cap') { was.cap = material(x, 'parapet'); continue; }
    const h = r3(len(x, 'parapet'));
    if (h < PARAPET.min || h > PARAPET.max) fail(`a parapet is ${PARAPET.min} to ${PARAPET.max} m high, from the roof's surface to the top of its capping`, 'parapet');
    was.height = h;
  }
  return Object.keys(was).length ? was : true;
}

// ---- a lean-to that continues the roof it leans on (#858) ------------------------------------------

/** Ties roof i to the roof it leans on (a name, or true: the one it stands against): the relation goes in the file, its
 *  pitch and eaves out of it, and it slopes away from that roof. */
function continueRoof(doc: HouseDocument, i: number, v: unknown): void {
  if (v !== true && (typeof v !== 'string' || !v)) fail('continues is the name of the roof it leans on, or true for the one it stands against', 'continues');
  const cur = roofsOf(doc.raw())[i], own = cur.confirmed;
  for (const k of ['pitch', 'eave']) {
    if (cur[k] !== undefined && (own === 'all' || own === k || (Array.isArray(own) && (own.includes(k) || own.includes('all'))))) fail(`the ${k} of '${cur.name}' is marked confirmed, so it cannot follow another roof`, 'continues');
  }
  if ((cur.type ?? 'gable') !== 'shed') fail('only a shed roof (a lean-to) can continue another roof', 'continues');
  if (cur.continues !== undefined) doc.remove(roofPathOf(doc, i, 'continues'));
  const house = check(doc, 'continues'), m = v === true ? leansOn(house, i) : house.site.roofs.findIndex((r) => r.name === v);
  if (m === null) return fail(`'${cur.name}' does not stand against an eaves side of another roof, so the slopes cannot meet`, 'continues');
  const side = m < 0 ? null : leanSide(house, i, m);
  writeRoof(doc, i, { pitch: null, eave: null, ...(side && side !== (cur.low ?? 's') ? { low: side } : {}), continues: m < 0 ? v : house.site.roofs[m].name });
}

/** The pitch and eaves a lean-to has now, for the file: what it keeps when it no longer continues the other roof. */
export function ownSlope(house: House, i: number): { continues: null; pitch: number; eave: number } {
  const r = house.site.roofs[i];
  return { continues: null, pitch: r3(r.pitch), eave: r3(r.eave!) };
}

/** Write a roof's keys: changed ones in place, new ones after them, null ones removed. */
function writeRoof(doc: HouseDocument, i: number, keys: Record<string, unknown>): void {
  const cur = roofsOf(doc.raw())[i] ?? {};
  for (const [k, v] of Object.entries(keys)) {
    if (v === null || v === undefined) { if (cur[k] !== undefined) doc.remove(roofPathOf(doc, i, k)); continue; }
    if (k === 'overhang' && isObj(cur[k]) !== isObj(v) && cur[k] !== undefined) doc.remove(roofPathOf(doc, i, k));
    if (k === 'parapet' && cur[k] !== undefined && !(isObj(cur[k]) && isObj(v))) doc.remove(roofPathOf(doc, i, k));
    if (k === 'against' && Array.isArray(cur[k]) !== Array.isArray(v) && cur[k] !== undefined) doc.remove(roofPathOf(doc, i, k));
    if (k === 'chimney' && cur[k] !== undefined) doc.remove(roofPathOf(doc, i, k));
  }
  for (const [k, v] of Object.entries(keys)) if (v !== null && v !== undefined) doc.set(roofPathOf(doc, i, k), v);   // a new key goes last: the entry's comments and order stay (#872)
}

function chimneyInside(house: House, i: number): void {
  const roof = house.site.roofs[i], info = roofInfo(house, i);
  if (!roof?.chimney || !info) return;
  const [x, y] = roof.chimney.at, q = info.rect, o = roof.overhang;
  if (x < q[0] - o || x > q[2] + o || y < q[1] - o || y > q[3] + o) fail(`the chimney at [${x}, ${y}] is outside the roof (${q.join(', ')})`, 'chimney');
}

/** ridge_height: the pitch that puts the ridge (a shed roof: its high edge) that high above the floor. */
function pitchFor(house: House, i: number, height: number): number {
  const info = roofInfo(house, i);
  if (!info) return fail('the roof has no outline yet: give rect or walls first', 'ridge_height');
  if (height <= info.eave + 0.05) fail(`ridge_height ${height} must be above the eaves (${r3(info.eave)} m above the floor)`, 'ridge_height');
  const roof = house.site.roofs[i], gam = roof.outline ? null : gambrelOf(roof, info.half);
  if (gam) {                       // a gambrel: its lower slopes stay, the upper ones take the rest up to the ridge
    const up = height - info.eave - gam.breakRise, across = info.half - gam.run;
    if (up <= 0.01 || across <= 0) fail(`ridge_height ${height} must be above the gambrel's break (${r3(info.eave + gam.breakRise)} m above the floor)`, 'ridge_height');
    const pitch = r3((Math.atan(up / across) * 180) / Math.PI);
    if (pitch >= (roof.lower_pitch ?? 60)) fail(`ridge_height ${height} would make the upper slopes steeper than the lower ones (${roof.lower_pitch ?? 60}°)`, 'ridge_height');
    return pitch;
  }
  if (roof.other_pitch != null) fail('a roof with a pitch per side: give pitch and other_pitch, not ridge_height', 'ridge_height');
  const sh = roof.outline ? null : gableShape(roof, info.half);   // off centre (#887): the longer slope reaches the ridge
  return r3((Math.atan((height - info.eave) / (sh ? Math.max(sh.r0, sh.r1) : info.half)) * 180) / Math.PI);
}

function report(house: House, i: number): Record<string, unknown> {
  const info = roofInfo(house, i), roof = house.site.roofs[i];
  return { id: roof.name, src: roof.src, type: roof.type, ...(info ? { rect: info.rect, ridge: info.axis, eave: r3(info.eave), ridge_height: r3(info.ridgeHeight) } : {}), pitch: roof.pitch, ...(roof.parapet ? { parapet: roof.parapet } : {}) };
}

// ---- the operations -----------------------------------------------------------------------------

const FOLLOWS = 'its pitch and eaves follow the roof it continues: leave pitch, eave and ridge_height out, or set continues to null';

const NO_OVERHANG = 'a roof with a parapet has no overhang: set parapet to null first';

export function addRoof(doc: HouseDocument, c: RoofCommand, aliases: Aliases = new Map()): { change: Record<string, unknown>; target: RoofTarget } {
  migrate(doc);
  const raw = doc.raw();
  const lk = roofLevelIndex(raw);
  if (lk >= 0 && c.floor === String(raw.floors[lk].id)) c = { ...c, floor: undefined };   // "on the roof level": on its default floor
  const floors: any[] = Array.isArray(raw.floors) ? raw.floors.filter((_: unknown, k: number) => k !== lk) : [];
  if (!floors.length) fail('add a floor first', 'floor');
  if (c.floor !== undefined && (typeof c.floor !== 'string' || !floors.some((f) => String(f?.id) === c.floor))) {
    fail(`there is no floor '${c.floor}'; floors are ${floors.map((f) => f?.id).join(', ')}`, 'floor');
  }
  const type = (c.type ?? 'gable') as RoofType;
  if (!ROOF_TYPES.includes(type)) fail('type is gable, hip, shed, flat, gambrel or half-hip', 'type');
  const over = onWall(doc, c);
  if (over) c = { ...c, wall: over.id };
  const shape = over ? { floor: over.floor, rect: undefined } : outline(doc, c, (c.floor as string | undefined) ?? null);
  const floorId = (c.floor as string | undefined) ?? shape.floor ?? String(topFloor(normalize(raw)).id);
  if (!shape.rect) {
    const fl = normalize(raw).floors.find((f: Floor) => f.id === floorId)!;
    if (!outerBox(fl)) fail(`floor ${floorId} has no outer walls for the roof to rest on: give rect, or draw the outer walls first`, 'rect');
  }
  if (c.pitch !== undefined && c.ridge_height !== undefined) fail('give pitch or ridge_height, not both', 'ridge_height');
  const keys = roofKeys(c, type);
  if (c.parapet !== undefined) keys.parapet = parapetValue(c.parapet, undefined, type);
  if (keys.parapet && c.overhang != null) fail(NO_OVERHANG, 'overhang');
  pinNames(doc);
  const list = roofsOf(doc.raw());
  const names = list.map((_, k) => nameAt(list, k));
  let name = keys.name as string | undefined;
  if (name && names.includes(name)) fail(`the roof name '${name}' is taken`, 'name');
  if (!name) { name = 'Roof'; for (let n = 2; names.includes(name); n++) name = `Roof ${n}`; }
  // the roofs go where the file keeps them: on the roof level (where a roof on the top floor, the
  // default, leaves floor out), else site.roofs (an older file, or one without a roof level yet)
  const onLevel = lk >= 0 && c.floor === undefined && !shape.floor;
  const entry: Record<string, unknown> = onLevel ? { name, type } : { name, floor: floorId, type };
  if (shape.rect) entry.rect = shape.rect;
  for (const k of ROOF_ORDER) if (keys[k] !== undefined && keys[k] !== null && entry[k] === undefined) entry[k] = keys[k];
  const i = list.length;
  const path = roofPathOf(doc);
  if (lk < 0 && raw.site?.roofs !== undefined && !Array.isArray(raw.site.roofs)) doc.remove(['site', 'roofs']);
  if (lk >= 0 && raw.floors[lk].roofs !== undefined && !Array.isArray(raw.floors[lk].roofs)) doc.remove(path);
  doc.insert(path, i, entry);
  if (c.continues !== undefined && c.continues !== null) {
    if (c.ridge_height !== undefined || keys.pitch != null || keys.eave != null) fail(FOLLOWS, 'continues');
    continueRoof(doc, i, c.continues);
  }
  let house = check(doc);
  if (c.ridge_height !== undefined) {
    writeRoof(doc, i, { pitch: pitchFor(house, i, len(c.ridge_height, 'ridge_height')) });
    house = check(doc, 'ridge_height');
  }
  if (c.chimney !== undefined && c.chimney !== null && c.chimney !== false) {
    writeRoof(doc, i, { chimney: chimneyValue(c.chimney, undefined, roofInfo(house, i)) });
    house = check(doc, 'chimney');
    chimneyInside(house, i);
  }
  void aliases;
  return { change: report(house, i), target: { kind: 'roof', i } };
}

export function setRoof(doc: HouseDocument, c: RoofCommand, aliases: Aliases = new Map()): { change: Record<string, unknown>; target: RoofTarget } {
  migrate(doc);
  const i = roofIndex(doc, c.roof, aliases);
  const given = ROOF_FIELDS.filter((k) => c[k] !== undefined);
  if (!given.length) fail(`give a field to set: ${ROOF_FIELDS.join(', ')}`, 'roof');
  if (c.pitch !== undefined && c.ridge_height !== undefined) fail('give pitch or ridge_height, not both', 'ridge_height');
  pinNames(doc);
  const list = roofsOf(doc.raw());
  const cur = list[i];
  const oldName = nameAt(list, i);
  const type = (c.type ?? cur.type ?? 'gable') as RoofType;
  const keys = roofKeys(c, type);
  // a parapet takes the overhang's place; an overhang in the file waits for it to go (#881)
  if (c.parapet !== undefined) keys.parapet = parapetValue(c.parapet, cur.parapet, type);
  else if (type !== 'flat' && cur.parapet !== undefined) keys.parapet = null;
  if (c.overhang != null && (keys.parapet === undefined ? cur.parapet : keys.parapet)) fail(NO_OVERHANG, 'overhang');
  if (c.floor !== undefined) {
    if (c.floor === null) keys.floor = null;
    else {
      const raw = doc.raw(), lk = roofLevelIndex(raw);
      if (typeof c.floor !== 'string' || !raw.floors?.some((f: any, k: number) => k !== lk && String(f?.id) === c.floor)) fail(`there is no floor '${c.floor}'`, 'floor');
      keys.floor = c.floor;
    }
  }
  const over = onWall(doc, c);
  if (over) { keys.wall = over.id; keys.floor ??= over.floor; }
  const shape: ReturnType<typeof outline> = over ? {} : outline(doc, c, (keys.floor as string | undefined) ?? cur.floor ?? null);
  if (shape.rect !== undefined) keys.rect = shape.rect;
  if (shape.floor && keys.floor === undefined) keys.floor = shape.floor;
  if (keys.name !== undefined) {
    if (keys.name === null) fail('a roof keeps a name (others refer to it); give a new one', 'name');
    if (keys.name !== oldName && list.some((_, k) => k !== i && nameAt(list, k) === keys.name)) fail(`the roof name '${keys.name}' is taken`, 'name');
  }
  if (keys.type === null) keys.type = undefined;
  // a rectangle, one curved wall and the walls' outline: the last one given stays
  if (keys.rect) Object.assign(keys, { wall: null, ...(cur.follow ? { follow: null } : {}) });
  else if (keys.wall || keys.follow) keys.rect = null;
  if (keys.follow && c.wall === undefined) keys.wall = null;
  if ((type === 'gable' || type === 'shed' || type === 'gambrel' || type === 'half-hip') && c.type !== undefined) for (const k of ['wall', 'follow'] as const) if (c[k] === undefined && cur[k] !== undefined) keys[k] = null;
  // a flat roof has no pitch to keep; a sloped one made from a flat one gets the default
  if (keys.type === 'flat' && cur.pitch !== undefined && c.pitch === undefined) keys.pitch = null;
  if (keys.type !== undefined && keys.type !== 'gambrel') for (const k of ['lower_pitch', 'break'] as const) if (cur[k] !== undefined && c[k] === undefined) keys[k] = null;
  if (keys.type !== undefined && keys.type !== 'gable') for (const k of ['ridge_offset', 'other_pitch'] as const) if (cur[k] !== undefined && c[k] === undefined) keys[k] = null;
  if (keys.type !== undefined && keys.type !== 'half-hip' && cur.hip_drop !== undefined && c.hip_drop === undefined) keys.hip_drop = null;
  // a lean-to that continues another roof has no pitch or eaves of its own (#858); let go, it stays as it is
  const tied = typeof cur.continues === 'string', free = c.continues === null || type !== 'shed';
  if ((c.continues != null || (tied && !free)) && (c.pitch != null || c.eave != null || c.ridge_height != null)) fail(FOLLOWS, c.pitch != null ? 'pitch' : c.eave != null ? 'eave' : 'ridge_height');
  if (tied && free) {
    const now = ownSlope(doc.house(), i);
    Object.assign(keys, { continues: null, ...(keys.pitch === undefined && type !== 'flat' ? { pitch: now.pitch } : {}), ...(keys.eave === undefined ? { eave: now.eave } : {}) });
  }
  writeRoof(doc, i, keys);
  if (keys.name && keys.name !== oldName) {
    roofsOf(doc.raw()).forEach((r, k) => { for (const f of ['joins', 'continues']) if (isObj(r) && r[f] === oldName) doc.set(roofPathOf(doc, k, f), keys.name); });
  }
  if (c.continues != null) continueRoof(doc, i, c.continues);
  let house = check(doc, given[0]);
  if (c.ridge_height !== undefined) {
    if (c.ridge_height === null) fail('ridge_height sets the pitch; give a height', 'ridge_height');
    writeRoof(doc, i, { pitch: pitchFor(house, i, len(c.ridge_height, 'ridge_height')) });
    house = check(doc, 'ridge_height');
  }
  if (c.chimney !== undefined) {
    writeRoof(doc, i, { chimney: chimneyValue(c.chimney, roofsOf(doc.raw())[i].chimney, roofInfo(house, i)) });
    house = check(doc, 'chimney');
    chimneyInside(house, i);
  }
  return { change: report(house, i), target: { kind: 'roof', i } };
}

export function deleteRoof(doc: HouseDocument, c: RoofCommand, aliases: Aliases = new Map()): Record<string, unknown> {
  migrate(doc);
  const i = roofIndex(doc, c.roof, aliases);
  pinNames(doc);
  const list = roofsOf(doc.raw());
  const name = nameAt(list, i);
  const by = list.filter((r, k) => k !== i && isObj(r) && r.joins === name).map((r) => r.name);
  if (by.length) fail(`'${by.join("', '")}' joins it: delete that roof first, or set its joins to null`, 'roof');
  const on = list.filter((r, k) => k !== i && isObj(r) && r.continues === name).map((r) => r.name);
  if (on.length) fail(`'${on.join("', '")}' continues it: delete that roof first, or set its continues to null`, 'roof');
  const src = srcOf(doc, i);
  if (list.length === 1) dropList(doc);   // the roof level stays, empty
  else doc.remove(roofPathOf(doc, i));
  check(doc);
  // aliases of this roof go; those after it shift
  for (const [k, t] of aliases) {
    if (t.kind !== 'roof') continue;
    if (t.i === i) aliases.delete(k); else if (t.i > i) aliases.set(k, { ...t, i: t.i - 1 });
  }
  return { id: name, src };
}

/** The dormer keys a command gives (null removes the key, window false: none). */
function dormerKeys(c: RoofCommand): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const put = (k: string, f: (v: unknown) => unknown) => { if (c[k] !== undefined) out[k] = c[k] === null ? null : f(c[k]); };
  put('type', (v) => { if (v !== 'gable' && v !== 'shed') fail('a dormer\'s type is gable or shed', 'type'); return v; });
  put('side', (v) => { if (!SIDES.includes(v as string)) fail('side is the slope it sits on: n, s, e or w', 'side'); return v; });
  put('at', (v) => r3(len(v, 'at', true)));
  put('width', (v) => { const w = r3(len(v, 'width')); if (w <= 0.3) fail('width must be more than 0.3 m', 'width'); return w; });
  put('setback', (v) => r3(len(v, 'setback')));
  put('eave', (v) => r3(len(v, 'eave')));
  put('pitch', (v) => r3(deg(v, 'pitch')));
  put('overhang', (v) => r3(len(v, 'overhang')));
  put('material', (v) => material(v, 'material'));
  put('walls', (v) => material(v, 'walls'));
  put('window', (v) => {
    if (v === false) return false;
    if (!isObj(v)) fail('window is {width, sill, head} (metres), or false for none', 'window');
    const w: Record<string, number> = {};
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) {
      if (!['width', 'sill', 'head'].includes(k)) fail(`window takes width, sill and head, not ${k}`, 'window');
      w[k] = r3(len(o[k], 'window'));
    }
    return w;
  });
  return out;
}
const DORMER_ORDER = ['type', 'side', 'at', 'width', 'setback', 'eave', 'pitch', 'overhang', 'material', 'walls', 'window'];

export function addDormer(doc: HouseDocument, c: RoofCommand, aliases: Aliases = new Map()): { change: Record<string, unknown>; target: RoofTarget } {
  migrate(doc);
  const i = roofIndex(doc, c.roof, aliases);
  const keys = dormerKeys(c);
  const house0 = doc.house();
  const roof: Roof = house0.site.roofs[i];
  const info = roofInfo(house0, i);
  if (roof.type === 'flat') fail(`'${roof.name}' is a flat roof: it has no slope for a dormer`, 'roof');
  const axis = info?.axis ?? 'x';
  const side = keys.side ?? (roof.type === 'shed' ? roof.low ?? 's' : axis === 'x' ? 's' : 'e');
  const q = info?.rect;
  const at = keys.at ?? (q ? r3(axis === 'x' ? (q[0] + q[2]) / 2 : (q[1] + q[3]) / 2) : 0);
  const entry: Record<string, unknown> = { type: keys.type ?? 'gable', side, at, width: keys.width ?? 1.6 };
  for (const k of DORMER_ORDER) if (entry[k] === undefined && keys[k] !== undefined && keys[k] !== null) entry[k] = keys[k];
  const ds = roofsOf(doc.raw())[i].dormers;
  const k = Array.isArray(ds) ? ds.length : 0;
  if (Array.isArray(ds)) doc.insert(roofPathOf(doc, i, 'dormers'), k, entry);
  else { if (ds !== undefined) doc.remove(roofPathOf(doc, i, 'dormers')); doc.insert(roofPathOf(doc, i, 'dormers'), 0, entry); }
  try { check(doc, 'side'); } catch (e) {
    // the default dormer is too tall for this roof (a small or flat-ish one): when its size was not given,
    // the first smaller one that fits (narrower, flatter, lower eaves), else the builder's message
    const fit = info && /reaches .* up the slope/.test((e as Error).message) && keys.width === undefined && keys.eave === undefined && keys.pitch === undefined
      ? smallerDormer(doc, i, k, entry, roof, info) : null;
    if (!fit) throw e;
    Object.assign(entry, fit);
  }
  return { change: { id: `${srcOf(doc, i)}.dormers[${k}]`, roof: roof.name, side, at, width: entry.width, ...(entry.eave !== undefined ? { eave: entry.eave } : {}) }, target: { kind: 'roof', i, k } };
}

/** The first smaller dormer that fits roof i (written in place of dormer k), or null (the entry is left as it was). */
function smallerDormer(doc: HouseDocument, i: number, k: number, entry: Record<string, unknown>, roof: Roof, info: RoofInfo): Record<string, unknown> | null {
  const setback = typeof entry.setback === 'number' ? entry.setback : 0.5;
  // the roof's top at the dormer's front (on a gambrel's steep slope, or past its break: #877; on its own side's slope, #887)
  const sl = slopeOf(roof, info.axis, info.rect, entry.side as Side);
  const front = info.eave + sl.lift + slopeProfile(roof, sl.span, 0.12, sl.pitch).top(setback);
  const path = roofPathOf(doc, i, 'dormers', k);
  for (const rise of [1.2, 1.0, 0.8, 0.6]) {
    for (const width of [1.6, 1.2, 1.0, 0.8]) {
      for (const pitch of [35, 25, 15]) {
        const fit: Record<string, unknown> = { width, ...(pitch !== 35 ? { pitch } : {}), ...(rise !== 1.2 ? { eave: r3(front + rise) } : {}) };
        const next = { ...entry, ...fit };
        const ordered: Record<string, unknown> = {};
        for (const key of DORMER_ORDER) if (next[key] !== undefined) ordered[key] = next[key];
        doc.set(path, ordered);
        try { check(doc); return ordered; } catch { /* the next one */ }
      }
    }
  }
  doc.set(path, entry);
  return null;
}

export function setDormer(doc: HouseDocument, c: RoofCommand, aliases: Aliases = new Map()): { change: Record<string, unknown>; target: RoofTarget } {
  migrate(doc);
  const { i, k } = dormerIndex(doc, c.dormer, aliases);
  const keys = dormerKeys(c);
  if (!Object.keys(keys).length) fail(`give a field to set: ${DORMER_FIELDS.join(', ')}`, 'dormer');
  for (const f of ['side', 'at', 'width', 'type']) if (keys[f] === null) fail(`a dormer keeps its ${f}`, f);
  const path = roofPathOf(doc, i, 'dormers', k);
  const cur = roofsOf(doc.raw())[i].dormers[k];
  for (const [f, v] of Object.entries(keys)) {
    if (v === null) { if (cur[f] !== undefined) doc.remove([...path, f]); }
    else { if (isObj(cur[f]) !== isObj(v) && cur[f] !== undefined) doc.remove([...path, f]); doc.set([...path, f], v); }
  }
  check(doc, Object.keys(keys)[0]);
  return { change: { id: `${srcOf(doc, i)}.dormers[${k}]`, fields: Object.keys(keys) }, target: { kind: 'roof', i, k } };
}

export function deleteDormer(doc: HouseDocument, c: RoofCommand, aliases: Aliases = new Map()): Record<string, unknown> {
  migrate(doc);
  const { i, k } = dormerIndex(doc, c.dormer, aliases);
  const ds = roofsOf(doc.raw())[i].dormers;
  if (ds.length === 1) doc.remove(roofPathOf(doc, i, 'dormers'));
  else doc.remove(roofPathOf(doc, i, 'dormers', k));
  check(doc);
  for (const [a, t] of aliases) {
    if (t.kind !== 'roof' || t.i !== i || t.k === undefined) continue;
    if (t.k === k) aliases.delete(a); else if (t.k > k) aliases.set(a, { ...t, k: t.k - 1 });
  }
  return { id: `${srcOf(doc, i)}.dormers[${k}]` };
}

/** roof.level: the roofs onto a roof level of their own (what `home-studio migrate` does): site.roofs (or the old site.roof) move
 *  to it; a file with no roofs gets an empty level; one that has a level already is left as it is (#559). */
export function roofLevel(doc: HouseDocument, c: RoofCommand): Record<string, unknown> {
  const raw = doc.raw();
  if (!Array.isArray(raw?.floors) || !raw.floors.length) fail('add a floor first', 'floor');
  if (c.id !== undefined && (typeof c.id !== 'string' || !c.id || raw.floors.some((f: any) => String(f?.id) === c.id))) fail('id is a new level id: no floor has it', 'id');
  const reserved = typeof c.id === 'string' ? floorIdProblem(c.id) : null;
  if (reserved) fail(reserved, 'id');
  const r = moveRoofsToLevel(doc, { create: true, id: c.id as string | undefined });
  return { roofLevel: r.id, moved: r.moved, created: r.created };
}

/** Run one roof or dormer command (the command layer's switch hands these over). */
export function roofCommand(doc: HouseDocument, c: RoofCommand, aliases: Aliases): { change: Record<string, unknown>; target?: RoofTarget } {
  switch (c.op) {
    case 'roof.add': return addRoof(doc, c, aliases);
    case 'roof.set': return setRoof(doc, c, aliases);
    case 'roof.delete': return { change: deleteRoof(doc, c, aliases) };
    case 'roof.level': return { change: roofLevel(doc, c) };
    case 'dormer.add': return addDormer(doc, c, aliases);
    case 'dormer.set': return setDormer(doc, c, aliases);
    case 'dormer.delete': return { change: deleteDormer(doc, c, aliases) };
  }
  return fail(`unknown roof op ${c.op}`, 'op');
}

export const ROOF_OPS = ['roof.add', 'roof.set', 'roof.delete', 'roof.level', 'dormer.add', 'dormer.set', 'dormer.delete'];

/** The commands' help (COMMANDS in src/app/commands.ts). */
export const ROOF_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'roof.add', fields: ROOF_FIELDS, summary: 'add a roof: type gable|hip|shed|flat|gambrel|half-hip (a gambrel: lower_pitch: its steep lower slopes, default 60°; pitch: its upper ones, default 30°; break: metres in from the walls where they meet; a half-hip: hip_drop: how far down from the ridge its hips come, default a third of the way to the eaves; a gable: ridge_offset: metres its ridge lies off the middle, + towards n (ridge x) or e (ridge y), and other_pitch: the n or e slope\'s pitch, pitch then the s or w one\'s; the lower eaves stay at eave) over its floor\'s outer walls, or over rect, the walls it rests on (their outer faces) or a rectangular outline of points; a flat or hip roof follows curved outer walls (follow: true|false says so), or covers one curved wall (wall: its id or ref); pitch or ridge_height (above the floor), overhang (metres or {eaves, gables}), parapet (a flat roof, in the overhang\'s place: the outer walls go up round it; true, its height over the roof in metres (0.4), or {height, cap: the capping\'s material}), eave, ridge x|y, low (shed), against (sides against a wall), joins (the higher roof it runs into: a gable, hip or shed wing), continues (a lean-to: the roof it leans on, or true; pitch and eaves then follow that roof), materials (fascia, barge, ridge_cap, gables, gutters: false for none), chimney {at, size, material} or true. Default name Roof, Roof 2 …; alias names it', example: '{"op":"roof.add","floor":"upper","type":"gable","ridge":"x","pitch":38,"overhang":{"eaves":0.45,"gables":0.3},"chimney":{"at":[6,3.6]},"as":"roof"}' },
  { op: 'roof.set', fields: ['roof', ...ROOF_FIELDS], summary: 'change a roof (by name, "roof.roofs[0]" (its index on the roof level; "site.roofs[0]" too) or alias); null removes a key (rect null: back over the outer walls); renaming renames joins and continues; continues null: a lean-to keeps the pitch and eaves it has; chimney merges ({at} moves it), null removes it; parapet merges too ({cap} keeps its height), null or false gives the overhang back', example: '{"op":"roof.set","roof":"Roof","pitch":30,"overhang":0.5}' },
  { op: 'roof.delete', fields: ['roof'], summary: 'delete a roof with its dormers and chimney (refused while another roof joins or continues it)', example: '{"op":"roof.delete","roof":"Roof 2"}' },
  { op: 'roof.level', fields: ['id'], summary: 'put the roofs on a roof level of their own, the last entry of floors (what `home-studio migrate` does): site.roofs (or the old site.roof) move there, a file with no roofs gets an empty level; nothing changes when it has one. id: the new level\'s id (default roof)', example: '{"op":"roof.level"}' },
  { op: 'dormer.add', fields: ['roof', ...DORMER_FIELDS], summary: 'add a dormer to a roof\'s slope: side (the way the slope faces; default s, or e on a ridge along y, a shed roof\'s low side), at (its middle along the ridge; default the middle), width, type gable|shed, setback, eave, pitch, overhang, material, walls, window {width, sill, head} or false. Refused where the builder would fail (past the ridge, a hip or the walls). Alias names it', example: '{"op":"dormer.add","roof":"Roof","side":"s","at":5.4,"width":3.5,"pitch":27,"window":{"width":1.3}}' },
  { op: 'dormer.set', fields: ['dormer', ...DORMER_FIELDS], summary: 'change a dormer ("roof.roofs[0].dormers[0]", "<roof>.dormers[0]" or alias); null removes a key', example: '{"op":"dormer.set","dormer":"Roof.dormers[0]","at":4.8}' },
  { op: 'dormer.delete', fields: ['dormer'], summary: 'delete a dormer', example: '{"op":"dormer.delete","dormer":"Roof.dormers[0]"}' },
];

/** What roofwin.ts (roof windows) needs of the roof ops. */
export { roofIndex, check as checkRoofs, migrate as migrateRoofs, pinNames as pinRoofNames, roofsOf, nameAt as roofNameAt, roofPathOf as roofAt, srcOf as roofSrc };
