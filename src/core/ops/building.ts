// Detached buildings as commands (#122): building.add, building.set and building.delete. A detached
// building (a garage, a shed) is one or more ordinary floors with `building: <name>` (src/core/outbuild.ts):
// building.add writes such a floor with its outer walls round a rectangle (and a room inside), and from
// then on the floor takes every floor command (wall.add, opening.add, roof.add with floor: <its id> ...)
// and the editor's tools, as any floor does. building.set renames it or moves a floor in or out of it;
// building.delete removes its floors and the roofs on them.
import { renameInLimits } from './limit.ts';
import { HOUSE, releaseBelongs, renameBelongs } from '../belongs.ts';
import { rawRoofs, roofLevelIndex, roofsPath } from '../roof-level.ts';
import type { HouseDocument } from '../document.ts';
import { normalize, slug } from '../normalize.ts';
import type { P2 } from '../spec.ts';
import { OpError, addRoom, addWalls, floorIndex } from '../edit-ops.ts';
import { baseFloorOf, floorBox, highestGround, stackFloors } from '../../geom/settle.ts';
import { rectRing, ringToSite } from '../frame.ts';
import { terrainCommand } from './terrain.ts';
import { SHIFT_COMMANDS } from './building-move.ts';
import { IMPORT_COMMAND } from './building-import.ts';
import { REFRESH_COMMAND } from './building-refresh.ts';
import { FROM_SHED_COMMAND } from './from-shed.ts';
import { buildingEntry, dropEmptyEntry, hasPlace, shiftFoundation } from '../building-foundation.ts';
import { floorIdProblem } from '../stable-ids.ts';
import { rawGrade } from '../within.ts';

export type BuildingCommand = { op: string; [k: string]: unknown };
export type BuildingTarget = { kind: 'building'; name: string };
type Len = (v: unknown, field: string, signed?: boolean) => number;

const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

export const BUILDING_COMMANDS = [
  { op: 'building.add', fields: ['building', 'id', 'name', 'rect', 'z', 'height', 'thickness', 'facade', 'room', 'floor_material'],
    summary: 'add a detached building (a garage, a shed): a floor of its own with building: <name>, outer walls round rect (their outside faces, [x0, y0, x1, y1]), z (default the garden\'s level), height (2.4), thickness (0.2), facade, and a room inside (room: false for none; floor_material). Its floor id is `id` (default the name\'s slug); give it doors and windows with opening.add and a roof with roof.add floor: <id>. Alias names the floor',
    example: '{"op":"building.add","building":"Garage","rect":[-11.4,-9.2,-5.6,-3.0],"height":2.6,"facade":"panel_white","as":"garage"}' },
  { op: 'building.set', fields: ['building', 'name', 'floor'],
    summary: 'rename a detached building (name), or with floor: put that floor into the building (building: null takes it out, back into the house)',
    example: '{"op":"building.set","building":"Garage","name":"Carport"}' },
  { op: 'building.delete', fields: ['building', 'drop_refs'],
    summary: 'delete a detached building: its floors and the roofs on them (drop_refs to lose its HA entities). Garden things that belong to it stay, without the reference (`kept`)',
    example: '{"op":"building.delete","building":"Garage"}' },
  { op: 'building.settle', fields: ['building', 'clearance'],
    summary: 'move a building\'s floors, all by the same amount, so its base floor sits at the highest ground under its footprint plus clearance (0.05 m). building: the detached building\'s name, or "house" (or leave it out) for the house\'s own floors',
    example: '{"op":"building.settle","building":"Garage","clearance":0.05}' },
  { op: 'building.pad', fields: ['building', 'margin', 'name'],
    summary: 'add a flat pad round a building: a closed flat terrain line round its footprint plus margin (0.5 m) at the base floor\'s level (terrain.line.add; the plot and other pads must allow it). building as in building.settle',
    example: '{"op":"building.pad","building":"Garage","margin":0.5}' },
  ...SHIFT_COMMANDS,                                   // move, copy and turn (#601, ./building-move.ts)
  IMPORT_COMMAND,                                      // from a template or another house file (#602, ./building-import.ts)
  REFRESH_COMMAND,                                     // again from the file it was placed from (#641, ./building-refresh.ts)
  FROM_SHED_COMMAND,                                   // a shed made a house (#746, ./from-shed.ts)
];

const floorsOf = (raw: any): any[] => (Array.isArray(raw?.floors) ? raw.floors : []);

function name(v: unknown, field = 'building'): string {
  if (typeof v !== 'string' || !v.trim()) fail(`${field} is the detached building's name (Garage)`, field);
  return (v as string).trim();
}

function members(raw: any, b: string): number[] {
  const out = floorsOf(raw).flatMap((f, i) => (isObj(f) && f.building === b ? [i] : []));
  if (!out.length) {
    const names = [...new Set(floorsOf(raw).map((f) => f?.building).filter(Boolean))];
    fail(`there is no detached building '${b}'${names.length ? `; the buildings are ${names.join(', ')}` : ''}`, 'building');
  }
  return out;
}

function check(doc: HouseDocument, field?: string): void {
  try { doc.house(); } catch (e) { fail((e as Error).message, field); }
}

export function addBuilding(doc: HouseDocument, c: BuildingCommand, len: Len) {
  const raw = doc.raw();
  const b = name(c.building);
  if (floorsOf(raw).some((f) => f?.building === b)) fail(`there is already a building '${b}': add a floor to it with floor.add and building.set`, 'building');
  if (!floorsOf(raw).length) fail('draw the house first: a detached building stands beside it', 'building');
  let id = c.id === undefined ? (slug(b).replace(/[^\w-]/g, '_') || 'building') : String(c.id);
  if (c.id === undefined && floorIdProblem(id)) id = `${id}_building`;   // a building called Site: the floor's id is made up
  const reserved = floorIdProblem(id);
  if (reserved) fail(reserved, 'id');
  if (!/^[A-Za-z][\w-]{0,40}$/.test(id)) fail('id is a short floor id: a letter, then letters, digits, _ or -', 'id');
  if (floorsOf(raw).some((f) => String(f?.id) === id)) fail(`floor '${id}' already exists: give the building another id`, 'id');
  if (!Array.isArray(c.rect) || c.rect.length !== 4) fail('rect is [x0, y0, x1, y1]: the outside of its walls', 'rect');
  const q = (c.rect as unknown[]).map((v) => r3(len(v, 'rect', true)));
  if (!(q[2] - q[0] > 1 && q[3] - q[1] > 1)) fail('rect needs x0 < x1 and y0 < y1, at least 1 m each way', 'rect');
  const t = c.thickness === undefined ? 0.2 : r3(len(c.thickness, 'thickness'));
  if (!(t >= 0.05 && t <= 0.6)) fail('thickness is 0.05 to 0.6 m', 'thickness');
  // the highest ground under the rectangle when the site has terrain (#158), else the garden's level
  let ground = rawGrade(raw);
  if (c.z === undefined && raw.site?.terrain) {
    try { ground = highestGround(normalize(raw).site, q as [number, number, number, number]); } catch { /* the garden's level */ }
  }
  const z = c.z === undefined ? r3(ground) : r3(len(c.z, 'z', true));
  const height = c.height === undefined ? 2.4 : r3(len(c.height, 'height'));
  if (!(height >= 1.5)) fail('height is the walls\' height above its floor, at least 1.5 m', 'height');
  const entry: Record<string, unknown> = { id };
  entry.name = c.name === undefined ? b : name(c.name, 'name');
  entry.building = b;
  entry.z = z;
  entry.height = height;
  if (c.facade !== undefined) {
    if (c.facade !== false && (typeof c.facade !== 'string' || !c.facade)) fail('facade is a material id, "#rrggbb" or false', 'facade');
    entry.facade = c.facade;
  }
  const lk = roofLevelIndex(raw), fi = lk >= 0 ? lk : floorsOf(raw).length;   // under the roof level, which stays last (#368)
  doc.insert(['floors'], fi, { ...entry, walls: [{ x: 0 }] });
  doc.remove(['floors', fi, 'walls']);
  // the walls' centre lines, half a wall in from the outside
  const h = t / 2, [x0, y0, x1, y1] = [q[0] + h, q[1] + h, q[2] - h, q[3] - h];
  const pts: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [r3(x), r3(y)] as P2);
  addWalls(doc, fi, pts, { closed: true, outer: true, thickness: t });
  if (c.room !== false) {
    const material = c.floor_material === undefined ? 'concrete' : c.floor_material === null ? null : String(c.floor_material);
    addRoom(doc, fi, { rects: [[r3(x0 + h), r3(y0 + h), r3(x1 - h), r3(y1 - h)]] }, { name: b, material });
  }
  check(doc);
  return { change: { id, building: b, z, height, rect: q, walls: 4, src: `floors[${fi}]` }, fi };
}

export function setBuilding(doc: HouseDocument, c: BuildingCommand) {
  const raw = doc.raw();
  if (c.floor !== undefined) {
    if (c.name !== undefined) fail('give name (a rename) or floor (move a floor in or out), not both', 'name');
    const fi = floorIndex(raw, String(c.floor));
    if (c.building === null) {
      if (raw.floors[fi].building === undefined) fail(`floor ${c.floor} is not in a detached building`, 'floor');
      const left = raw.floors[fi].building;
      if (hasPlace(raw, left)) fail(`${raw.floors[fi].building} is written in its own metres (buildings:), so its floors cannot join the house`, 'floor');
      doc.remove(['floors', fi, 'building']);
      if (!floorsOf(doc.raw()).some((f) => f?.building === left)) renameBelongs(doc, left, HOUSE);
      const lost = dropEmptyEntry(doc, left);
      check(doc, 'floor');
      return { change: { id: String(c.floor), building: null, ...(lost ? { foundation_removed: left } : {}) } };
    }
    const b = name(c.building), was = raw.floors[fi].building;
    if (was !== b && (hasPlace(raw, b) || hasPlace(raw, was))) fail(`${hasPlace(raw, b) ? b : was} is written in its own metres (buildings:), so a floor cannot move in or out of it: its numbers would mean another place`, 'floor');
    doc.set(['floors', fi, 'building'], b);
    if (was !== undefined && !floorsOf(doc.raw()).some((f) => f?.building === was)) renameBelongs(doc, was, b);
    const lost = was !== undefined && was !== b && dropEmptyEntry(doc, was);
    check(doc, 'floor');
    return { change: { id: String(c.floor), building: b, ...(lost ? { foundation_removed: was } : {}) } };
  }
  const b = name(c.building);
  const list = members(raw, b);
  const to = name(c.name, 'name');
  if (to !== b && floorsOf(raw).some((f) => f?.building === to)) fail(`there is already a building '${to}'`, 'name');
  for (const fi of list) {
    doc.set(['floors', fi, 'building'], to);
    if (raw.floors[fi].name === b) doc.set(['floors', fi, 'name'], to);
  }
  if (buildingEntry(raw, b) >= 0) doc.set(['buildings', buildingEntry(raw, b), 'name'], to);
  const limits = renameInLimits(doc, b, to);                  // the owner's limits follow (#687)
  renameBelongs(doc, b, to);                                  // and what belongs to it (#857)
  check(doc);
  return { change: { building: to, from: b, floors: list.map((fi) => String(raw.floors[fi].id)), ...(limits.length ? { limits } : {}) } };
}

/** Does a value hold an HA binding (an `entity` or `sensor`)? */
function refs(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(refs);
  if (!isObj(v)) return false;
  return Object.entries(v).some(([k, x]) => ((k === 'entity' || k === 'sensor') && typeof x === 'string' && x !== '') || refs(x));
}

export function deleteBuilding(doc: HouseDocument, c: BuildingCommand) {
  const raw = doc.raw();
  const b = name(c.building);
  const list = members(raw, b);
  const ids = list.map((fi) => String(raw.floors[fi].id));
  if (c.drop_refs !== true && list.some((fi) => refs(raw.floors[fi]))) fail(`building ${b} has Home Assistant entities: give drop_refs: true to lose them`, 'drop_refs');
  if (list.length === floorsOf(raw).length) fail('the house needs at least one floor of its own', 'building');
  let before: ReturnType<typeof normalize> | null = null;     // for what was held at its floors' levels (#857)
  try { before = normalize(raw); } catch { before = null; }
  // the roofs on its floors go with it (from the back, so the indexes stay right)
  const roofs: any[] = rawRoofs(raw), base = roofsPath(raw);
  const gone = roofs.flatMap((r, i) => (isObj(r) && ids.includes(String(r.floor)) ? [i] : []));
  if (gone.length && gone.length === roofs.length) doc.remove(base);
  else for (const i of [...gone].reverse()) doc.remove([...base, i]);
  for (const fi of [...list].reverse()) doc.remove(['floors', fi]);
  const e = buildingEntry(raw, b);                           // its place on the site (#603)
  if (e >= 0) doc.remove(raw.buildings.length > 1 ? ['buildings', e] : ['buildings']);
  const released = releaseBelongs(doc, before);              // its garden things stay, without the reference (#857)
  check(doc);
  return { change: { building: b, floors: ids, roofs: gone.length, ...(released.length ? { kept: released } : {}) } };
}

/** The floors of a building (null: the house's own) with the base floor and its footprint, from the normalized house. */
function stackOfBuilding(doc: HouseDocument, c: BuildingCommand) {
  const raw = doc.raw();
  const given = c.building === undefined || c.building === null ? null : name(c.building);
  const detached = given !== null && floorsOf(raw).some((f) => f?.building === given);
  if (given !== null && !detached && given.toLowerCase() !== 'house') members(raw, given);   // fails with the list of buildings
  const b = detached ? given : null;
  let house;
  try { house = normalize(raw); } catch (e) { return fail((e as Error).message, 'building'); }
  const stack = stackFloors(house.floors, b);
  if (!stack.length) fail('the house has no floors of its own', 'building');
  const base = baseFloorOf(stack, b);
  const box = floorBox(base);
  if (!box) fail(`floor ${base.id} has no walls: draw the building's walls first`, 'building');
  return { house, b, label: b ?? 'house', stack, base, box: box! };
}

export function settleBuilding(doc: HouseDocument, c: BuildingCommand) {
  const s = stackOfBuilding(doc, c);
  const clearance = c.clearance === undefined ? 0.05 : Number(c.clearance);
  if (!Number.isFinite(clearance) || clearance < -1 || clearance > 5) fail('clearance is metres above the highest ground, 0.05 by default', 'clearance');
  const target = r3(highestGround(s.house.site, s.box, s.base.frame) + clearance);
  const dz = r3(target - s.base.z);
  if (Math.abs(dz) > 1e-9) {
    const raw = doc.raw();
    for (const f of s.stack) doc.set(['floors', floorIndex(raw, f.id), 'z'], r3(f.z + dz));
    if (s.b) shiftFoundation(doc, s.b, { q: 0, k: [0, 0] }, dz);       // the foundation's level follows (#640, #643)
    else if (typeof raw.foundation?.level === 'number') doc.set(['foundation', 'level'], r3(raw.foundation.level + dz));
  }
  check(doc);
  return { change: { building: s.label, z: target, moved: dz, floors: s.stack.map((f) => f.id) } };
}

export function padBuilding(doc: HouseDocument, c: BuildingCommand, len: Len) {
  const s = stackOfBuilding(doc, c);
  const margin = c.margin === undefined ? 0.5 : r3(len(c.margin, 'margin'));
  if (!(margin >= 0 && margin <= 20)) fail('margin is metres round the footprint, 0 to 20', 'margin');
  const ring = ringToSite(s.base.frame, rectRing(s.box.map((v, i) => r3(v + (i < 2 ? -margin : margin))))).map((p) => p.map(r3));
  const h = r3(s.base.z - s.house.site.grade);
  const label = c.name === undefined ? `Pad ${s.label}` : name(c.name, 'name');
  const r = terrainCommand(doc, { op: 'terrain.line.add', name: label, points: ring, closed: true, flat: true, h }, new Map(), len);
  return { change: { building: s.label, ...r.change } };
}

export function buildingCommand(doc: HouseDocument, c: BuildingCommand, len: Len): { change: Record<string, unknown>; target?: BuildingTarget; fi?: number } {
  switch (c.op) {
    case 'building.add': { const r = addBuilding(doc, c, len); return { change: r.change, target: { kind: 'building', name: name(c.building) }, fi: r.fi }; }
    case 'building.set': return setBuilding(doc, c);
    case 'building.delete': return deleteBuilding(doc, c);
    case 'building.settle': return settleBuilding(doc, c);
    case 'building.pad': return padBuilding(doc, c, len);
  }
  return fail(`unknown op ${c.op}`, 'op');
}
