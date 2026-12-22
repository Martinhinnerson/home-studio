// The shared command layer (C03): the browser editor and `home-studio edit` both change the house
// file through applyCommands. Each operation is parsed, applied to the document and checked; a failing
// operation throws CommandError (with its index), and the caller drops the staged text, so a batch is
// all or nothing. Wall, opening and room operations live in src/core/edit-ops.ts.
import { HouseDocument, normalize, validate, problemText } from '../core/index.ts';
import { parseLength } from '../core/units.ts';
import type { P2 } from '../core/spec.ts';
import * as ops from '../core/edit-ops.ts';
import * as stairOps from '../core/ops/stair.ts';
import * as roofOps from '../core/ops/roof.ts';
import * as roofWinOps from '../core/ops/roofwin.ts';
import * as balconyOps from '../core/ops/balcony.ts';
import * as gardenOps from '../core/ops/garden.ts';
import * as wellOps from '../core/ops/stairwell.ts';
import * as itemOps from '../core/ops/item.ts';
import * as settings from '../core/ops/settings.ts';
import * as materialOps from '../core/ops/material.ts';
import * as buildingOps from '../core/ops/building.ts';
import * as canopyOps from '../core/ops/canopy.ts';
import * as rampOps from '../core/ops/ramp.ts';
import * as terrainOps from '../core/ops/terrain.ts';
import { setElevation } from './elevation.ts';
import { itemPlace, moveItem, turnItem } from './edits.ts';

type Len = number | string;
type Pt = [Len, Len];
type Ref = string;
type Base = { as?: string };

export type EditCommand = Base & (
  | { op: 'move'; id: string; at: [number, number] }
  | { op: 'turn'; id: string; deg: number }
  | { op: 'setBase'; id: string; z: Len }
  | { op: 'item.copy'; id: string; at?: Pt; by?: Pt; drop_refs?: boolean }
  | { op: 'item.delete'; id: string; drop_refs?: boolean }
  | { op: 'item.add'; floor?: string; site?: boolean; type?: string; model?: string; at?: Pt; rect?: Len[]; rot?: number; z?: Len; size?: Len[]; material?: string; name?: string; id?: string; entity?: string; [style: string]: unknown }
  | { op: 'item.set'; id: string; at?: Pt; rot?: number | null; z?: Len | null; size?: Len[] | null; material?: string | null; name?: string | null; entity?: string | null; drop_refs?: boolean; [style: string]: unknown }
  | { op: 'house.init'; name: string; language?: 'en' | 'sv'; defaults?: Record<string, unknown> }
  | { op: 'house.set'; name?: string; language?: 'en' | 'sv' | null; defaults?: Record<string, unknown> | null }
  | { op: 'floor.set'; floor: string; [setting: string]: unknown }
  | { op: 'site.set'; [setting: string]: unknown }
  | { op: 'floor.add'; id: string; z?: Len; height?: Len; name?: string }
  | { op: 'wall.add'; floor: string; from?: Pt; to?: Pt; points?: Pt[]; closed?: boolean; thickness?: Len; outer?: boolean; material?: string; finish?: Record<string, string> }
  | { op: 'wall.move-end'; wall: Ref; end: 'from' | 'to'; at: Pt; detach?: boolean }
  | { op: 'wall.move'; wall: Ref; by: Pt; detach?: boolean }
  | { op: 'wall.set'; wall: Ref; [field: string]: unknown }
  | { op: 'wall.delete'; wall: Ref; drop_refs?: boolean }
  | { op: 'wall.paint'; wall: Ref; side: string; material: string; at?: Len }
  | { op: 'opening.add'; wall: Ref; kind: 'door' | 'window' | 'open'; width?: Len; centre?: Len; from_start?: Len; from_end?: Len; sill?: Len; head?: Len; frame?: boolean; door?: Record<string, unknown>; shape?: 'rect' | 'round' | 'hex' | 'arch' | 'polygon'; rise?: Len; points?: unknown[] }
  | { op: 'opening.move'; opening: Ref; centre?: Len; from_start?: Len; from_end?: Len; by?: Len }
  | { op: 'opening.set'; opening: Ref; [field: string]: unknown }
  | { op: 'opening.delete'; opening: Ref; drop_refs?: boolean }
  | { op: 'room.add'; floor: string; key?: string; name?: string; rect?: Len[]; rects?: Len[][]; points?: Pt[]; from_click?: Pt; material?: string | null; area?: string; temperature?: string; humidity?: string }
  | { op: 'room.reshape'; room: string; floor?: string; rect?: Len[]; rects?: Len[][]; points?: Pt[]; from_click?: Pt }
  | { op: 'room.rename'; room: string; floor?: string; name: string }
  | { op: 'room.delete'; room: string; floor?: string; drop_refs?: boolean }
  | { op: 'lamp.add'; floor: string; kind: string; at?: Pt; points?: Pt[]; entity?: string; z?: Len; out?: string; name?: string; watts?: number }
  | { op: 'lamp.set'; id: string; kind?: string; at?: Pt; points?: Pt[]; entity?: string | null; z?: Len | null; out?: string | null; name?: string | null; watts?: number | null; drop_refs?: boolean }
  | { op: 'lamp.delete'; id: string; drop_refs?: boolean }
  | { op: 'device.add'; floor: string; kind: string; type?: string; model?: string; at: Pt; rot?: number; entity?: string; name?: string; size?: Len[]; z?: Len; [extra: string]: unknown }
  | { op: 'device.set'; id: string; kind?: string; type?: string; model?: string | null; at?: Pt; rot?: number | null; entity?: string | null; name?: string | null; size?: Len[] | null; z?: Len | null; drop_refs?: boolean; [extra: string]: unknown }
  | { op: 'device.delete'; id: string; drop_refs?: boolean }
  | { op: 'sensor.add'; floor: string; kind: 'motion' | 'leak' | 'power'; at?: Pt; room?: string; entity?: string; z?: Len }
  | { op: 'sensor.set'; sensor: Ref; kind?: string; at?: Pt; room?: string; entity?: string | null; z?: Len | null; drop_refs?: boolean }
  | { op: 'sensor.delete'; sensor: Ref; drop_refs?: boolean }
  | { op: 'stair.add' | 'stair.set' | 'stair.delete'; floor?: string; stair?: string; [field: string]: unknown }
  | { op: 'stairwell.set'; stair?: string; [field: string]: unknown }
  | { op: 'feature.add' | 'feature.set' | 'feature.delete' | 'gate.add' | 'gate.set' | 'gate.delete' | 'ground.add'; feature?: string; gate?: string; [field: string]: unknown }
  | { op: 'roof.add' | 'roof.set'; roof?: string; [field: string]: unknown }
  | { op: 'roof.delete'; roof: string }
  | { op: 'dormer.add'; roof: string; [field: string]: unknown }
  | { op: 'dormer.set'; dormer: string; [field: string]: unknown }
  | { op: 'dormer.delete'; dormer: string }
  | { op: 'roofwin.add' | 'roofwin.set' | 'roofwin.delete'; roof?: string; window?: string; [field: string]: unknown }
  | { op: 'balcony.add' | 'balcony.set' | 'balcony.delete'; floor?: string; balcony?: string; [field: string]: unknown }
  | { op: 'material.add' | 'material.set'; id: string; [field: string]: unknown }
  | { op: 'material.delete'; id: string; replace_with?: string }
  | { op: 'building.add' | 'building.set' | 'building.delete' | 'building.settle' | 'building.pad'; building?: string | null; [field: string]: unknown }
  | { op: 'canopy.add' | 'canopy.set'; roof?: string; [field: string]: unknown }
  | { op: 'ramp.add' | 'ramp.set' | 'ramp.delete'; ramp?: string; [field: string]: unknown }
  | { op: 'terrain.set' | 'terrain.point.add' | 'terrain.point.set' | 'terrain.point.delete' | 'terrain.line.add' | 'terrain.line.set' | 'terrain.line.delete'; [field: string]: unknown }
);

export class CommandError extends Error {
  constructor(readonly index: number, readonly target: string, message: string, readonly field?: string) {
    super(message);
  }
}

/** Every command, its fields and a working example (edit --help prints them). */
export const COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'move', fields: ['id', 'at'], summary: 'move an item (furniture, device, lamp, garden thing) or a sensor ("main.leaks[0]") to XY metres', example: '{"op":"move","id":"cabinet","at":[3,2]}' },
  { op: 'turn', fields: ['id', 'deg'], summary: 'turn an item by degrees (counter-clockwise)', example: '{"op":"turn","id":"cabinet","deg":90}' },
  { op: 'setBase', fields: ['id','z'], summary: 'set furniture base relative to its floor or garden grade', example: '{"op":"setBase","id":"cabinet","z":"12 cm"}' },
  { op: 'item.copy', fields: ['id', 'at', 'by', 'drop_refs'], summary: 'copy an item to `at` or `by` from it; an HA entity or sensor is refused unless drop_refs (then the copy has none). Alias names the copy', example: '{"op":"item.copy","id":"cabinet","by":[1,0],"as":"c2"}' },
  { op: 'item.delete', fields: ['id', 'drop_refs'], summary: 'delete an item (drop_refs to lose its HA entity or sensor)', example: '{"op":"item.delete","id":"cabinet"}' },
  { op: 'item.add', fields: ['floor', 'site', ...itemOps.ITEM_ADD_FIELDS], summary: 'add furniture on a floor, or a garden thing with site:true: a catalogue type (sofa, bed, tree ...) and/or a model (lib:<id>, a kit name or a .glb); at [x, y] or rect; rot, z (base), size [w, d, h], material (id or #rrggbb), name, id, entity (HA binding), and the style keys of the format (frame, fabric, r, shape ...). Without an id the uid is floor:type:name. Alias names it', example: '{"op":"item.add","floor":"ground","type":"sofa","at":[3,2],"rot":90,"size":[2.2,0.95,0.8],"material":"#6b7a8f","name":"Sofa","as":"sofa"}' },
  { op: 'item.set', fields: ['id', ...itemOps.ITEM_SET_FIELDS, 'drop_refs'], summary: 'change furniture or a garden thing: at, rot, z, size, material, name, entity and the style keys; null removes a key (removing its entity needs drop_refs). A rename changes a derived uid', example: '{"op":"item.set","id":"ground:sofa:sofa","size":[2.4,1,0.8],"material":"#336699"}' },
  { op: 'house.init', fields: ['name', 'language', 'defaults'], summary: 'start an empty file, optionally with its language (en|sv) and defaults', example: '{"op":"house.init","name":"Cabin","language":"sv","defaults":{"height":2.4}}' },
  { op: 'house.set', fields: ['name', 'language', 'defaults'], summary: 'rename the house, set its language (renames element ids) or defaults (merged; null removes a key)', example: '{"op":"house.set","defaults":{"cut":"1.1 m","furniture":"simple"}}' },
  { op: 'floor.set', fields: ['floor', ...Object.keys(settings.FLOOR_FIELDS)], summary: 'set a floor\'s name, z, height, facade (material, #rrggbb or false), facade_from (plinth start), cut, ceiling (knee height or {knee, slope, across, from, to, flat}) and wall/door/window defaults; null removes a key', example: '{"op":"floor.set","floor":"ground","facade":"brick","facade_from":"1.8 m","ceiling":{"knee":0.85}}' },
  { op: 'site.set', fields: [...settings.SITE_FIELDS], summary: 'set the site\'s grade, plot [x0,y0,x1,y1], ground (material or false), latitude, longitude, center, outdoor_center, lift; null removes a key (roofs and features have their own commands)', example: '{"op":"site.set","grade":-0.8,"ground":false,"plot":[-5,-5,20,15]}' },
  { op: 'floor.add', fields: ['id', 'z', 'height', 'name'], summary: 'add a floor (z defaults to on top of the last one)', example: '{"op":"floor.add","id":"ground","height":2.6}' },
  { op: 'wall.add', fields: ['floor', 'from', 'to', 'points', 'closed', 'thickness', 'outer', 'material', 'finish'], summary: 'draw one wall (from, to) or a chain (points, closed); reports the walls it joins. Alias @a is the first, @a.N the Nth (0-based)', example: '{"op":"wall.add","floor":"ground","points":[[0,0],[6,0],[6,4],[0,4]],"closed":true,"outer":true,"thickness":"30 cm","as":"shell"}' },
  { op: 'wall.move-end', fields: ['wall', 'end', 'at', 'detach'], summary: 'drag one end; joined ends follow unless detach', example: '{"op":"wall.move-end","wall":"ground.walls[0]","end":"to","at":[6.5,0]}' },
  { op: 'wall.move', fields: ['wall', 'by', 'detach'], summary: 'translate a wall; joined walls and T-stems stretch, its openings go along', example: '{"op":"wall.move","wall":"ground.walls[1]","by":[0.5,0]}' },
  { op: 'wall.set', fields: ['wall', ...ops.WALL_FIELDS], summary: 'set thickness, outer, material, facade, plinth, top, out, extend, finish {side: material, a list of bands [{material, z: [from, to], offset, width}] or null}; null removes', example: '{"op":"wall.set","wall":"ground.walls[0]","thickness":0.3,"finish":{"n":"wall_tiles"}}' },
  { op: 'wall.paint', fields: ['wall', 'side', 'material', 'at'], summary: 'paint a wall face; with `at` (metres from the wall\'s `from`) only the segment holding it, bounded by wall junctions and opening edges, as a full-height finish band; repainting replaces it, equal neighbours merge', example: '{"op":"wall.paint","wall":"ground.walls[3]","side":"s","material":"#c8d6e5","at":6}' },
  { op: 'wall.delete', fields: ['wall', 'drop_refs'], summary: 'delete a wall and its openings (drop_refs to lose a door sensor)', example: '{"op":"wall.delete","wall":"ground.walls[3]"}' },
  { op: 'opening.add', fields: ['wall', 'kind', 'width', 'centre', 'from_start', 'from_end', 'sill', 'head', 'frame', 'door', 'shape', 'rise', 'points'], summary: 'add a door, window or open passage; exactly one of centre, from_start (near edge, metres from the wall\'s `from`), from_end (from its `to`); a window or hole may have shape round|hex|arch (rise: the arch\'s height) or polygon (points: [[along, height], ...] from its offset and above the floor, at least three, inside its width and height; no width, sill or head)', example: '{"op":"opening.add","wall":"ground.walls[0]","kind":"window","width":1.2,"centre":3,"sill":0.9,"head":2.1,"as":"win"}' },
  { op: 'opening.move', fields: ['opening', 'centre', 'from_start', 'from_end', 'by'], summary: 'slide an opening along its wall', example: '{"op":"opening.move","opening":"ground.walls[0].openings[0]","from_end":1}' },
  { op: 'opening.set', fields: ['opening', 'kind', 'width', 'anchor', 'sill', 'head', 'frame', 'door', 'flip', 'drop_refs', 'shape', 'rise', 'points'], summary: 'change kind, width (anchor start|centre|end), sill, head, shape (rect|round|hex|arch|polygon, null: rect), rise (an arch\'s), points (a polygon\'s [[along, height], ...]), door {name, entity, hinge, opens, swing ...}; flip "hinge", "swing" or both', example: '{"op":"opening.set","opening":"ground.walls[2].openings[0]","flip":["hinge","swing"]}' },
  { op: 'opening.delete', fields: ['opening', 'drop_refs'], summary: 'delete an opening', example: '{"op":"opening.delete","opening":"ground.walls[0].openings[0]"}' },
  { op: 'room.add', fields: ['floor', 'key', 'name', 'rect', 'rects', 'points', 'from_click', 'material', 'area', 'temperature', 'humidity'], summary: 'add a room from rect(s), points, or from_click [x, y] inside walls (fails with the leak position)', example: '{"op":"room.add","floor":"ground","name":"Living room","from_click":[3,2]}' },
  { op: 'room.reshape', fields: ['room', 'floor', 'rect', 'rects', 'points', 'from_click'], summary: 'new outline; keeps rects or points as the room had them', example: '{"op":"room.reshape","room":"living_room","rect":[0,0,5,4]}' },
  { op: 'room.rename', fields: ['room', 'floor', 'name'], summary: 'change the display name (key and HA area stay)', example: '{"op":"room.rename","room":"living_room","name":"Lounge"}' },
  { op: 'room.delete', fields: ['room', 'floor', 'drop_refs'], summary: 'delete a room (drop_refs to lose its area, sensors and motion entries)', example: '{"op":"room.delete","room":"living_room"}' },
  { op: 'lamp.add', fields: ['floor', 'kind', 'at', 'points', 'entity', 'z', 'out', 'name', 'watts'], summary: `add a lamp: kind ${ops.LAMP_KINDS.join('|')}; at [x, y], or points for ${ops.POINT_LAMPS.join(', ')}; out (n|s|e|w) for ${ops.FACING_LAMPS.join(', ')}; entity a light (may come later). Alias names it`, example: '{"op":"lamp.add","floor":"ground","kind":"ceiling","at":[3,2],"entity":"light.living_room","as":"lamp"}' },
  { op: 'lamp.set', fields: ['id', 'kind', 'at', 'points', 'entity', 'z', 'out', 'name', 'watts', 'drop_refs'], summary: 'change a lamp (null removes a key; removing its entity needs drop_refs). Changing kind between at and points kinds converts them', example: '{"op":"lamp.set","id":"ground:lamp:living_room","kind":"pendant","z":1.6}' },
  { op: 'lamp.delete', fields: ['id', 'drop_refs'], summary: 'delete a lamp (drop_refs to lose its light)', example: '{"op":"lamp.delete","id":"ground:lamp:living_room","drop_refs":true}' },
  { op: 'device.add', fields: ['floor', 'kind', 'type', 'model', 'at', 'rot', 'entity', 'name', 'size', 'z', ...ops.DEVICE_EXTRA_KEYS], summary: `add a device (model lib:<id> or a .glb draws it with that model instead): kind ${ops.DEVICE_KINDS.join('|')}; type the furniture it is drawn as (default from the kind: ${Object.entries(ops.DEVICE_TYPE).map(([k, t]) => k + ' ' + t).join(', ')}, else box); the viewer's keys of its kind (alert, remaining, status, steam, presence, lock, tap, boost, supply, hot_water, label, lift, slide ...) and its paint (material, frame ...)`, example: '{"op":"device.add","floor":"ground","kind":"screen","at":[3,0.2],"entity":"media_player.tv","as":"tv"}' },
  { op: 'device.set', fields: ['id', 'kind', 'type', 'model', 'at', 'rot', 'entity', 'name', 'size', 'z', 'drop_refs', ...ops.DEVICE_EXTRA_KEYS], summary: 'change a device (model lib:<id> or a .glb; the keys of device.add; null removes a key; removing its entity needs drop_refs)', example: '{"op":"device.set","id":"ground:tv:tv","entity":"media_player.living_room"}' },
  { op: 'device.delete', fields: ['id', 'drop_refs'], summary: 'delete a device (drop_refs to lose its entity)', example: '{"op":"device.delete","id":"ground:tv:tv","drop_refs":true}' },
  { op: 'sensor.add', fields: ['floor', 'kind', 'at', 'room', 'entity', 'z'], summary: 'add a motion sensor (in the room under `at`, or `room`), a leak sensor or a power sensor; entity may come later. Alias @a names it', example: '{"op":"sensor.add","floor":"ground","kind":"motion","at":[2,1],"entity":"binary_sensor.hall_motion"}' },
  { op: 'sensor.set', fields: ['sensor', 'kind', 'at', 'room', 'entity', 'z', 'drop_refs'], summary: 'move or rebind a sensor; a motion sensor moved into another room takes that room', example: '{"op":"sensor.set","sensor":"ground.leaks[0]","at":[9.3,6.4]}' },
  { op: 'sensor.delete', fields: ['sensor', 'drop_refs'], summary: 'delete a sensor (drop_refs to lose its entity)', example: '{"op":"sensor.delete","sensor":"ground.motion[0]","drop_refs":true}' },
  ...stairOps.STAIR_COMMANDS,
  ...wellOps.STAIRWELL_COMMANDS,
  ...roofOps.ROOF_COMMANDS,
  ...roofWinOps.ROOFWIN_COMMANDS,
  ...balconyOps.BALCONY_COMMANDS,
  ...gardenOps.GARDEN_COMMANDS,
  ...materialOps.MATERIAL_COMMANDS,
  ...buildingOps.BUILDING_COMMANDS,
  ...canopyOps.CANOPY_COMMANDS,
  ...rampOps.RAMP_COMMANDS,
  ...terrainOps.TERRAIN_COMMANDS,
];

export function commandHelp(): string {
  return COMMANDS.map((c) => `  ${c.op}: ${c.summary}\n    ${c.example}`).join('\n');
}

const SHAPES = ['rect', 'rects', 'points', 'from_click'];

type Target =
  | { kind: 'item'; id: string }
  | { kind: 'wall'; fi: number; wi: number }
  | { kind: 'opening'; fi: number; wi: number; j: number }
  | { kind: 'room'; fi: number; key: string }
  | { kind: 'sensor'; fi: number; list: 'motion' | 'leaks' | 'power'; k: number }
  | stairOps.StairTarget
  | roofOps.RoofTarget
  | roofWinOps.RoofWinTarget
  | balconyOps.BalconyTarget
  | gardenOps.GardenTarget
  | buildingOps.BuildingTarget
  | terrainOps.TerrainTarget
  | rampOps.RampTarget;

class ItemError extends Error { constructor(readonly target: string, message: string, readonly field?: string) { super(message); } }

class Run {
  aliases = new Map<string, Target>();
  changes: Record<string, unknown>[] = [];
  touched = new Map<string, { before: any; after: any }>();
  constructor(readonly doc: HouseDocument, readonly explicit: boolean) {}

  fail(message: string, field?: string): never { throw new ops.OpError(message, field); }

  len(v: unknown, field: string, signed = false): number {
    if (typeof v === 'number') { if (!Number.isFinite(v) || (!signed && v < 0)) this.fail(`${field} must be a ${signed ? '' : 'non-negative '}length in metres`, field); return v; }
    if (typeof v === 'string') { const r = parseLength(v, { signed }); if (!r.ok) this.fail(`${field}: ${r.message}`, field); return r.metres; }
    return this.fail(`${field} must be a length: metres or text like "90 cm"`, field);
  }
  optLen(v: unknown, field: string, signed = false) { return v === undefined ? undefined : this.len(v, field, signed); }
  pt(v: unknown, field: string): P2 {
    if (!Array.isArray(v) || v.length !== 2) this.fail(`${field} must be [x, y] in metres`, field);
    return [this.len(v[0], field, true), this.len(v[1], field, true)];
  }
  str(v: unknown, field: string): string { if (typeof v !== 'string' || !v) this.fail(`${field} must be a non-empty string`, field); return v; }
  bool(v: unknown, field: string): boolean | undefined { if (v !== undefined && typeof v !== 'boolean') this.fail(`${field} is true or false`, field); return v as boolean | undefined; }

  wall(v: unknown, field = 'wall'): ops.WallT {
    const s = this.str(v, field);
    if (s.startsWith('@')) {
      const t = this.aliases.get(s);
      if (!t || t.kind !== 'wall') this.fail(`${s} is not a wall alias from this batch`, field);
      return { fi: t.fi, wi: t.wi };
    }
    if (this.explicit) this.fail('derived ID requires --expect from inspect', field);
    return ops.parseWallRef(this.doc.raw(), s, field);
  }
  opening(v: unknown, field = 'opening'): ops.OpeningT {
    const s = this.str(v, field);
    if (s.startsWith('@')) {
      const t = this.aliases.get(s);
      if (!t || t.kind !== 'opening') this.fail(`${s} is not an opening alias from this batch`, field);
      return { fi: t.fi, wi: t.wi, j: t.j };
    }
    if (this.explicit) this.fail('derived ID requires --expect from inspect', field);
    return ops.parseOpeningRef(this.doc.raw(), s, field);
  }
  room(c: Record<string, unknown>): ops.RoomT {
    const s = this.str(c.room, 'room');
    const raw = this.doc.raw();
    if (s.startsWith('@')) {
      const t = this.aliases.get(s);
      if (!t || t.kind !== 'room') this.fail(`${s} is not a room alias from this batch`, 'room');
      return ops.findRoom(raw, t.key, String(raw.floors[t.fi].id));
    }
    return ops.findRoom(raw, s, c.floor === undefined ? undefined : this.str(c.floor, 'floor'));
  }
  bind(c: Record<string, unknown>, t: Target | Target[]) {
    if (c.as === undefined) return;
    const list = Array.isArray(t) ? t : [t];
    const name = '@' + c.as;
    if (this.aliases.has(name)) this.fail('alias already in use', 'as');
    this.aliases.set(name, list[0]);
    if (Array.isArray(t)) list.forEach((x, i) => this.aliases.set(`${name}.${i}`, x));
  }
  /** Keep aliases on their walls and openings after a delete shifted the indexes. */
  shift(deleted: { fi: number; wi: number; j?: number }) {
    for (const [k, t] of this.aliases) {
      if ((t.kind !== 'wall' && t.kind !== 'opening') || t.fi !== deleted.fi) continue;
      if (deleted.j === undefined) {
        if (t.wi === deleted.wi) this.aliases.delete(k); else if (t.wi > deleted.wi) this.aliases.set(k, { ...t, wi: t.wi - 1 });
      } else if (t.kind === 'opening' && t.wi === deleted.wi) {
        if (t.j === deleted.j) this.aliases.delete(k); else if (t.j > deleted.j) this.aliases.set(k, { ...t, j: t.j - 1 });
      }
    }
  }
  sensor(v: unknown, field = 'sensor'): ops.SensorT {
    const s = this.str(v, field);
    if (s.startsWith('@')) {
      const t = this.aliases.get(s);
      if (!t || t.kind !== 'sensor') this.fail(`${s} is not a sensor alias from this batch`, field);
      return { fi: t.fi, list: t.list, k: t.k };
    }
    return ops.parseSensorRef(this.doc.raw(), s, field);
  }
  /** Keep aliases on their sensors after a delete shifted the indexes. */
  shiftSensor(d: ops.SensorT) {
    for (const [k, t] of this.aliases) {
      if (t.kind !== 'sensor' || t.fi !== d.fi || t.list !== d.list) continue;
      if (t.k === d.k) this.aliases.delete(k); else if (t.k > d.k) this.aliases.set(k, { ...t, k: t.k - 1 });
    }
  }
  optStr(v: unknown, field: string): string | null | undefined { return v === undefined || v === null ? v as null | undefined : this.str(v, field); }
  optNullLen(v: unknown, field: string, signed = false): number | null | undefined { return v === null ? null : this.optLen(v, field, signed); }
  optPt(v: unknown, field: string): P2 | undefined { return v === undefined ? undefined : this.pt(v, field); }
  pts(v: unknown, field: string): P2[] | undefined {
    if (v === undefined) return undefined;
    if (!Array.isArray(v)) this.fail(`${field} is a list of [x, y]`, field);
    return (v as unknown[]).map((p) => this.pt(p, field));
  }
  /** An item alias or uid in the batch, then the device or lamp itself. */
  itemOrAlias(v: unknown): string {
    const s = this.str(v, 'id');
    const t = this.aliases.get(s);
    return t?.kind === 'item' ? t.id : s;
  }

  position(c: Record<string, unknown>, allowBy = false): ops.At | { by: number } {
    const keys = ['centre', 'from_start', 'from_end', ...(allowBy ? ['by'] : [])].filter((k) => c[k] !== undefined);
    if (keys.length !== 1) this.fail(`give exactly one of centre, from_start, from_end${allowBy ? ', by' : ''}`, keys[1] ?? 'centre');
    const k = keys[0], v = this.len(c[k], k, k === 'by');
    return k === 'centre' ? { centre: v } : k === 'from_start' ? { fromStart: v } : k === 'from_end' ? { fromEnd: v } : { by: v };
  }
  shape(c: Record<string, unknown>): ops.Shape {
    const keys = SHAPES.filter((k) => c[k] !== undefined);
    if (keys.length !== 1) this.fail('give exactly one of rect, rects, points, from_click', keys[1] ?? 'rect');
    const k = keys[0];
    if (k === 'from_click') return { click: this.pt(c.from_click, k) };
    if (k === 'points') {
      if (!Array.isArray(c.points)) this.fail('points is a list of [x, y]', k);
      return { points: (c.points as unknown[]).map((p) => this.pt(p, k)) };
    }
    const rects = k === 'rect' ? [c.rect] : c.rects;
    if (!Array.isArray(rects)) this.fail('rects is a list of [x0, y0, x1, y1]', k);
    return {
      rects: (rects as unknown[]).map((r) => {
        if (!Array.isArray(r) || r.length !== 4) this.fail(`${k} is [x0, y0, x1, y1]`, k);
        return r.map((v) => this.len(v, k, true)) as [number, number, number, number];
      }),
    };
  }

  run(c: Record<string, any>) {
    const doc = this.doc;
    const raw = () => doc.raw();
    const push = (op: string, x: object) => { this.changes.push({ op, ...x }); };
    switch (c.op) {
      case 'move': case 'turn': case 'setBase': return this.item(c);
      case 'item.copy': {
        const id = this.itemId(c.id);
        const keys = ['at', 'by'].filter((k) => c[k] !== undefined);
        if (keys.length !== 1) this.fail('give exactly one of at, by', keys[1] ?? 'at');
        const to = keys[0] === 'at' ? { at: this.pt(c.at, 'at') } : { by: this.pt(c.by, 'by') };
        if (c.as !== undefined && doc.findItem('@' + c.as)) this.fail('alias already in use', 'as');
        const r = ops.copyItem(doc, id, to, this.bool(c.drop_refs, 'drop_refs'));
        push(c.op, r);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'item.add': {
        const target = this.itemTarget(c);
        const r = itemOps.addItem(doc, target, this.itemFields(c));
        push(c.op, r);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'item.set': {
        const id = this.itemId(c.id);
        const r = itemOps.setItem(doc, id, { ...this.itemFields(c, true), dropRefs: this.bool(c.drop_refs, 'drop_refs') });
        push(c.op, r);
        this.rebind(r.from, r.id);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'item.delete': {
        const id = this.itemId(c.id);
        push(c.op, ops.deleteItem(doc, id, this.bool(c.drop_refs, 'drop_refs')));
        for (const [k, t] of this.aliases) if (t.kind === 'item' && t.id === id) this.aliases.delete(k);
        return;
      }
      case 'house.init': {
        const r = ops.initHouse(doc, c.name);
        return push(c.op, { ...r, ...settings.seedHouse(doc, { language: c.language, defaults: c.defaults }) });
      }
      case 'house.set': return push(c.op, settings.setHouse(doc, { name: c.name, language: c.language, defaults: c.defaults }));
      case 'floor.set': { const { op: _o, as: _a, floor, ...fields } = c; return push(c.op, settings.setFloor(doc, this.str(floor, 'floor'), fields)); }
      case 'site.set': { const { op: _o, as: _a, ...fields } = c; return push(c.op, settings.setSite(doc, fields)); }
      case 'floor.add':
        return push(c.op, ops.addFloor(doc, { id: c.id, z: this.optLen(c.z, 'z', true), height: this.optLen(c.height, 'height'), name: c.name === undefined ? undefined : this.str(c.name, 'name') }));
      case 'wall.add': {
        const fi = ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        if ((c.points !== undefined) === (c.from !== undefined || c.to !== undefined)) this.fail('give from and to, or points', 'points');
        if (c.points !== undefined && !Array.isArray(c.points)) this.fail('points is a list of [x, y]', 'points');
        const pts: P2[] = c.points !== undefined ? c.points.map((p: unknown) => this.pt(p, 'points')) : [this.pt(c.from, 'from'), this.pt(c.to, 'to')];
        if (pts.length < 2) this.fail('a wall needs two points', 'points');
        const thickness = this.optLen(c.thickness, 'thickness');
        if (thickness !== undefined && (thickness < 0.01 || thickness > 2)) this.fail('thickness must be 0.01 to 2 m', 'thickness');
        if (c.material !== undefined) this.str(c.material, 'material');
        if (c.finish !== undefined && (typeof c.finish !== 'object' || c.finish === null || Array.isArray(c.finish))) this.fail('finish is a mapping of side to material', 'finish');
        const n0 = (raw().floors[fi].walls ?? []).length;
        const added = ops.addWalls(doc, fi, pts, { thickness, outer: this.bool(c.outer, 'outer'), material: c.material, finish: c.finish, closed: this.bool(c.closed, 'closed') });
        for (const a of added) push(c.op, a);
        return this.bind(c, added.map((_, k) => ({ kind: 'wall' as const, fi, wi: n0 + k })));
      }
      case 'wall.move-end': {
        const t = this.wall(c.wall);
        if (c.end !== 'from' && c.end !== 'to') this.fail('end is "from" or "to"', 'end');
        push(c.op, { id: ops.wallSrc(raw(), t), ...ops.moveWallEnd(doc, t, c.end, this.pt(c.at, 'at'), this.bool(c.detach, 'detach')) });
        return this.bind(c, { kind: 'wall', ...t });
      }
      case 'wall.move': {
        const t = this.wall(c.wall);
        push(c.op, { id: ops.wallSrc(raw(), t), ...ops.moveWall(doc, t, this.pt(c.by, 'by'), this.bool(c.detach, 'detach')) });
        return this.bind(c, { kind: 'wall', ...t });
      }
      case 'wall.set': {
        const t = this.wall(c.wall);
        const fields: Record<string, unknown> = {};
        for (const k of ops.WALL_FIELDS) {
          if (c[k] === undefined) continue;
          fields[k] = c[k] !== null && k === 'thickness' ? this.len(c[k], k) : c[k] !== null && k === 'top' ? this.len(c[k], k, true) : c[k];
        }
        if (!Object.keys(fields).length) this.fail(`give a field to set: ${ops.WALL_FIELDS.join(', ')}`, 'wall');
        push(c.op, { id: ops.wallSrc(raw(), t), ...ops.setWall(doc, t, fields) });
        return this.bind(c, { kind: 'wall', ...t });
      }
      case 'wall.paint': {
        const t = this.wall(c.wall);
        push(c.op, { id: ops.wallSrc(raw(), t), ...ops.paintWall(doc, t, this.str(c.side, 'side'), this.str(c.material, 'material'), c.at === undefined ? null : this.len(c.at, 'at')) });
        return this.bind(c, { kind: 'wall', ...t });
      }
      case 'wall.delete': {
        const t = this.wall(c.wall);
        const r = ops.deleteWall(doc, t, this.bool(c.drop_refs, 'drop_refs'));
        push(c.op, r.change);
        for (const p of r.pins) this.changes.push({ ...p });
        return this.shift(t);
      }
      case 'opening.add': {
        const t = this.wall(c.wall);
        if (!['door', 'window', 'open'].includes(c.kind)) this.fail('kind is door, window or open', 'kind');
        if (c.door !== undefined && (c.kind !== 'door' || typeof c.door !== 'object' || Array.isArray(c.door) || c.door === null)) this.fail('door {name, entity, hinge, opens, swing ...} is for a door', 'door');
        const r = ops.addOpening(doc, t, c.kind, this.position(c) as ops.At, {
          width: this.optLen(c.width, 'width'), sill: this.optLen(c.sill, 'sill', true), head: this.optLen(c.head, 'head', true), frame: this.bool(c.frame, 'frame'), door: c.door,
          shape: c.shape, rise: this.optLen(c.rise, 'rise'), points: c.points,
        });
        const { j, ...change } = r;
        push(c.op, change);
        return this.bind(c, { kind: 'opening', fi: t.fi, wi: t.wi, j });
      }
      case 'opening.move': {
        const t = this.opening(c.opening);
        push(c.op, ops.moveOpening(doc, t, this.position(c, true)));
        return this.bind(c, { kind: 'opening', ...t });
      }
      case 'opening.set': {
        const t = this.opening(c.opening);
        if (c.kind !== undefined && !['door', 'window', 'open'].includes(c.kind)) this.fail('kind is door, window or open', 'kind');
        if (c.anchor !== undefined && !['start', 'centre', 'end'].includes(c.anchor)) this.fail('anchor is start, centre or end', 'anchor');
        const flip = c.flip === undefined ? [] : Array.isArray(c.flip) ? c.flip : [c.flip];
        if (!flip.every((f: unknown) => f === 'hinge' || f === 'swing')) this.fail('flip is "hinge", "swing" or both', 'flip');
        if (c.door !== undefined && c.door !== null && (typeof c.door !== 'object' || Array.isArray(c.door))) this.fail('door is a mapping (null removes it)', 'door');
        const nul = (k: string) => (c[k] === null ? null : this.optLen(c[k], k, true));
        push(c.op, ops.setOpening(doc, t, {
          kind: c.kind, width: this.optLen(c.width, 'width'), anchor: c.anchor, sill: nul('sill'), head: nul('head'),
          frame: c.frame === null ? null : this.bool(c.frame, 'frame'), door: c.door, flip, dropRefs: this.bool(c.drop_refs, 'drop_refs'),
          shape: c.shape as ops.OpeningFields['shape'], rise: nul('rise'), points: c.points,
        }));
        return this.bind(c, { kind: 'opening', ...t });
      }
      case 'opening.delete': {
        const t = this.opening(c.opening);
        const r = ops.deleteOpening(doc, t, this.bool(c.drop_refs, 'drop_refs'));
        push(c.op, r.change);
        for (const p of r.pins) this.changes.push({ ...p });
        return this.shift(t);
      }
      case 'room.add': {
        const fi = ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        for (const k of ['key', 'name', 'area', 'temperature', 'humidity']) if (c[k] !== undefined) this.str(c[k], k);
        if (c.material !== undefined && c.material !== null) this.str(c.material, 'material');
        const r = ops.addRoom(doc, fi, this.shape(c), { key: c.key, name: c.name, material: c.material, area: c.area, temperature: c.temperature, humidity: c.humidity });
        push(c.op, r);
        return this.bind(c, { kind: 'room', fi, key: r.id });
      }
      case 'room.reshape': { const t = this.room(c); push(c.op, ops.reshapeRoom(doc, t, this.shape(c))); return this.bind(c, { kind: 'room', fi: t.fi, key: t.key }); }
      case 'room.rename': { const t = this.room(c); push(c.op, ops.renameRoom(doc, t, c.name)); return this.bind(c, { kind: 'room', fi: t.fi, key: t.key }); }
      case 'room.delete': { const t = this.room(c); return push(c.op, ops.deleteRoom(doc, t, this.bool(c.drop_refs, 'drop_refs'))); }
      case 'lamp.add': {
        const fi = ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        const r = ops.addLamp(doc, fi, { kind: this.str(c.kind, 'kind'), at: this.optPt(c.at, 'at'), points: this.pts(c.points, 'points'), entity: this.optStr(c.entity, 'entity'),
          z: this.optLen(c.z, 'z', true), out: this.optStr(c.out, 'out'), name: this.optStr(c.name, 'name'), watts: this.optLen(c.watts, 'watts') });
        push(c.op, r);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'lamp.set': {
        const r = ops.setLamp(doc, this.itemOrAlias(c.id), { kind: c.kind === undefined ? undefined : this.str(c.kind, 'kind'), at: this.optPt(c.at, 'at'), points: this.pts(c.points, 'points'),
          entity: this.optStr(c.entity, 'entity'), z: this.optNullLen(c.z, 'z', true), out: this.optStr(c.out, 'out'), name: this.optStr(c.name, 'name'), watts: this.optNullLen(c.watts, 'watts'), dropRefs: this.bool(c.drop_refs, 'drop_refs') });
        push(c.op, r);
        this.rebind(r.from, r.id);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'lamp.delete': case 'device.delete': {
        const id = this.itemOrAlias(c.id);
        push(c.op, (c.op === 'lamp.delete' ? ops.deleteLamp : ops.deleteDevice)(doc, id, this.bool(c.drop_refs, 'drop_refs')));
        for (const [k, t] of this.aliases) if (t.kind === 'item' && t.id === id) this.aliases.delete(k);
        return;
      }
      case 'device.add': {
        const fi = ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        if (c.rot !== undefined && !Number.isFinite(c.rot)) this.fail('rot is degrees', 'rot');
        const r = ops.addDevice(doc, fi, { kind: this.str(c.kind, 'kind'), type: c.type === undefined ? undefined : this.str(c.type, 'type'), model: c.model === undefined ? undefined : this.str(c.model, 'model'), at: this.pt(c.at, 'at'), rot: c.rot,
          entity: this.optStr(c.entity, 'entity'), name: this.optStr(c.name, 'name'), size: c.size === undefined ? undefined : this.size(c.size), z: this.optLen(c.z, 'z', true), extra: deviceExtra(c) });
        push(c.op, r);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'device.set': {
        if (c.rot !== undefined && c.rot !== null && !Number.isFinite(c.rot)) this.fail('rot is degrees', 'rot');
        const r = ops.setDevice(doc, this.itemOrAlias(c.id), { kind: c.kind === undefined ? undefined : this.str(c.kind, 'kind'), type: c.type === undefined ? undefined : this.str(c.type, 'type'), model: this.optStr(c.model, 'model'),
          at: this.optPt(c.at, 'at'), rot: c.rot, entity: this.optStr(c.entity, 'entity'), name: this.optStr(c.name, 'name'), size: c.size === undefined || c.size === null ? c.size : this.size(c.size),
          z: this.optNullLen(c.z, 'z', true), dropRefs: this.bool(c.drop_refs, 'drop_refs'), extra: deviceExtra(c) });
        push(c.op, r);
        this.rebind(r.from, r.id);
        return this.bind(c, { kind: 'item', id: r.id });
      }
      case 'sensor.add': {
        const fi = ops.floorIndex(raw(), this.str(c.floor, 'floor'));
        if (c.kind !== 'motion' && c.kind !== 'leak' && c.kind !== 'power') this.fail('kind is motion, leak or power', 'kind');
        const r = ops.addSensor(doc, fi, c.kind, { at: this.optPt(c.at, 'at'), room: c.room === undefined ? undefined : this.str(c.room, 'room'), entity: this.optStr(c.entity, 'entity'), z: this.optLen(c.z, 'z', true) });
        push(c.op, r.change);
        return this.bind(c, { kind: 'sensor', ...r.t });
      }
      case 'sensor.set': {
        const t = this.sensor(c.sensor);
        push(c.op, ops.setSensor(doc, t, { kind: c.kind === undefined ? undefined : this.str(c.kind, 'kind'), at: this.optPt(c.at, 'at'), room: c.room === undefined ? undefined : this.str(c.room, 'room'), entity: this.optStr(c.entity, 'entity'),
          z: this.optNullLen(c.z, 'z', true), dropRefs: this.bool(c.drop_refs, 'drop_refs') }));
        return this.bind(c, { kind: 'sensor', ...t });
      }
      case 'sensor.delete': {
        const t = this.sensor(c.sensor);
        push(c.op, ops.deleteSensor(doc, t, this.bool(c.drop_refs, 'drop_refs')));
        return this.shiftSensor(t);
      }
      case 'stair.add': case 'stair.set': case 'stair.delete': {
        const r = stairOps.stairCommand(doc, c as stairOps.StairCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'stairwell.set': {
        const r = wellOps.stairwellCommand(doc, c as wellOps.StairwellCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return this.bind(c, r.target);
      }
      case 'material.add': case 'material.set': case 'material.delete':
        return push(c.op, materialOps.materialCommand(doc, c as materialOps.MaterialCommand));
      case 'feature.add': case 'feature.set': case 'feature.delete': case 'gate.add': case 'gate.set': case 'gate.delete': case 'ground.add': {
        const r = gardenOps.gardenCommand(doc, c as gardenOps.GardenCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'roofwin.add': case 'roofwin.set': case 'roofwin.delete': {
        const r = roofWinOps.roofWinCommand(doc, c as roofWinOps.RoofWinCommand, this.aliases);
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'balcony.add': case 'balcony.set': case 'balcony.delete': {
        const r = balconyOps.balconyCommand(doc, c as balconyOps.BalconyCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'roof.add': case 'roof.set': case 'roof.delete': case 'dormer.add': case 'dormer.set': case 'dormer.delete': {
        const r = roofOps.roofCommand(doc, c as roofOps.RoofCommand, this.aliases);
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'building.add': case 'building.set': case 'building.delete': case 'building.settle': case 'building.pad': {
        const r = buildingOps.buildingCommand(doc, c as buildingOps.BuildingCommand, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'canopy.add': case 'canopy.set': {
        const r = canopyOps.canopyCommand(doc, c as canopyOps.CanopyCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'terrain.set': case 'terrain.point.add': case 'terrain.point.set': case 'terrain.point.delete': case 'terrain.line.add': case 'terrain.line.set': case 'terrain.line.delete': {
        const r = terrainOps.terrainCommand(doc, c as terrainOps.TerrainCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
      case 'ramp.add': case 'ramp.set': case 'ramp.delete': {
        const r = rampOps.rampCommand(doc, c as rampOps.RampCommand, this.aliases as any, (v, f, signed) => this.len(v, f, signed));
        push(c.op, r.change);
        return r.target && this.bind(c, r.target);
      }
    }
  }

  itemTarget(c: Record<string, any>): number | 'site' {
    if ((c.floor === undefined) === (c.site === undefined)) this.fail('give floor or site (not both)', 'floor');
    if (c.site !== undefined) { if (c.site !== true) this.fail('site is true', 'site'); return 'site'; }
    return ops.floorIndex(this.doc.raw(), this.str(c.floor, 'floor'));
  }
  /** The fields of an item.add / item.set, lengths parsed. */
  itemFields(c: Record<string, any>, set = false): itemOps.ItemFields {
    const f: itemOps.ItemFields = {};
    if (c.type !== undefined) f.type = this.str(c.type, 'type');
    if (c.model !== undefined) f.model = this.str(c.model, 'model');
    if (c.id !== undefined && !set) f.id = this.str(c.id, 'id');
    if (c.at !== undefined) f.at = this.pt(c.at, 'at');
    if (c.rect !== undefined) {
      if (!Array.isArray(c.rect) || c.rect.length !== 4) this.fail('rect is [x0, y0, x1, y1]', 'rect');
      f.rect = c.rect.map((v: unknown) => this.len(v, 'rect', true));
    }
    if (c.rot !== undefined && c.rot !== null && !Number.isFinite(c.rot)) this.fail('rot is degrees', 'rot');
    if (c.rot !== undefined) f.rot = c.rot;
    if (c.z !== undefined) f.z = this.optNullLen(c.z, 'z', true);
    if (c.size !== undefined) {
      if (c.size !== null && (!Array.isArray(c.size) || (c.size.length !== 2 && c.size.length !== 3))) this.fail('size is [width, depth, height] in metres (the height may be left out)', 'size');
      f.size = c.size === null ? null : (c.size as unknown[]).map((x) => this.len(x, 'size'));
    }
    for (const k of ['material', 'name', 'entity'] as const) if (c[k] !== undefined) f[k] = this.optStr(c[k], k) as string | null;
    const extra: Record<string, unknown> = {};
    for (const k of itemOps.ITEM_EXTRA_KEYS) if (c[k] !== undefined) extra[k] = c[k];
    if (Object.keys(extra).length) f.extra = extra;
    return f;
  }

  size(v: unknown): number[] {
    if (!Array.isArray(v) || v.length !== 3) this.fail('size is [width, depth, height] in metres', 'size');
    return (v as unknown[]).map((x) => this.len(x, 'size'));
  }
  /** An item's uid changed (a lamp named after its entity): aliases follow. */
  rebind(from: string, to: string) {
    if (from === to) return;
    for (const [k, t] of this.aliases) if (t.kind === 'item' && t.id === from) this.aliases.set(k, { kind: 'item', id: to });
  }

  /** An item uid (or an alias of one from this batch) that exists now. */
  itemId(v: unknown): string {
    if (typeof v !== 'string' || !v.trim()) this.fail('expected an item ID', 'id');
    const alias = this.aliases.get(v);
    const id = alias?.kind === 'item' ? alias.id : v;
    if (!this.doc.findItem(id)) throw new ItemError(id, 'unknown item. Inspect the current revision for IDs', 'id');
    if (this.explicit && !alias && String(this.doc.findItem(id)!.item.id ?? '') !== id) throw new ItemError(id, 'derived ID requires --expect from inspect', 'id');
    return id;
  }

  item(c: Record<string, any>) {
    const doc = this.doc;
    if (typeof c.id !== 'string' || !c.id.trim()) this.fail('expected an item ID', 'id');
    if (c.op === 'move' && (!Array.isArray(c.at) || c.at.length !== 2 || !c.at.every(Number.isFinite))) this.fail('provide two finite coordinates in metres', 'at');
    if (c.op === 'turn' && !Number.isFinite(c.deg)) this.fail('expected finite degrees', 'deg');
    let id = c.id as string;
    const alias = this.aliases.get(id);
    if (alias?.kind === 'item') id = alias.id;
    if (alias?.kind === 'sensor' || ops.SENSOR_REF.test(id)) {
      // Sensors use source paths instead of item IDs.
      if (c.op !== 'move') this.fail(`a sensor cannot ${c.op === 'turn' ? 'turn' : 'take a base height'}; move it, or set its z with sensor.set`, 'op');
      const t = alias?.kind === 'sensor' ? { fi: alias.fi, list: alias.list, k: alias.k } : ops.parseSensorRef(doc.raw(), id, 'id');
      this.changes.push({ op: 'move', ...ops.moveSensor(doc, t, [c.at[0], c.at[1]]) });
      return this.bind(c, { kind: 'sensor', ...t });
    }
    const hit = doc.findItem(id);
    if (!hit) throw new ItemError(id, 'unknown item. Inspect the current revision for IDs', 'id');
    if (this.explicit && !alias && String(hit.item.id ?? '') !== id) throw new ItemError(id, 'derived ID requires --expect from inspect', 'id');
    if (c.as !== undefined && doc.findItem('@' + c.as)) throw new ItemError(id, 'alias already in use', 'as');
    this.bind(c, { kind: 'item', id });
    try {
      if (c.op === 'move') moveItem(doc, id, c.at);
      else if (c.op === 'setBase') setElevation(doc, hit.path, 'base', this.len(c.z, 'z', true));
      else {
        if (!itemPlace(hit.item)) throw new Error('this item has no rotation anchor');
        let skip = false;
        if (hit.item.rect && !hit.item.at) {
          if (c.deg % 90 !== 0) throw new Error('rectangles support quarter turns only');
          if (c.deg % 180 === 0) skip = true;
        }
        if (!skip && c.deg % 360 !== 0) turnItem(doc, id, c.deg);
      }
      this.touched.set(id, { before: this.touched.get(id)?.before ?? hit.item, after: doc.get(hit.path) });
    } catch (e) {
      throw new ItemError(id, (e as Error).message);
    }
  }
}

const FIELDS: Record<string, string[]> = Object.fromEntries(COMMANDS.map((c) => [c.op, ['op', 'as', ...c.fields]]));

/** A device command's viewer keys and paint (ops.DEVICE_EXTRA_KEYS) as given; null removes one. */
function deviceExtra(c: Record<string, unknown>): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const k of ops.DEVICE_EXTRA_KEYS) if (c[k] !== undefined) out[k] = c[k];
  return Object.keys(out).length ? out : undefined;
}

function targetOf(c: Record<string, unknown>): string {
  for (const k of ['id', 'wall', 'opening', 'sensor', 'room', 'floor', 'name']) if (typeof c[k] === 'string') return c[k] as string;
  return '';
}

// Caller owns the transaction. Use inside Editor.edit or on a temporary document.
export function applyCommands(doc: HouseDocument, batch: readonly EditCommand[], requireExplicit = false) {
  if (!Array.isArray(batch) || !batch.length || batch.length > 100) {
    throw new CommandError(-1, '', 'expected an array of 1 to 100 operations');
  }
  const run = new Run(doc, requireExplicit);
  const unknownBefore = new Set(materialOps.unknownMaterials(doc.raw()).map((u) => `${u.at.join('.')}=${u.id}`));
  batch.forEach((value, i) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CommandError(i, '', 'expected command object');
    const c = value as Record<string, unknown>;
    const target = targetOf(c);
    const fields = FIELDS[String(c.op)];
    if (!fields) throw new CommandError(i, target, `unknown op. Use one of: ${COMMANDS.map((x) => x.op).join(', ')}`, 'op');
    for (const key of Object.keys(c)) if (!fields.includes(key)) throw new CommandError(i, target, 'unknown field', key);
    if (c.as !== undefined && (typeof c.as !== 'string' || !/^[a-zA-Z][\w-]{0,40}$/.test(c.as))) {
      throw new CommandError(i, target, 'expected a short alias starting with a letter', 'as');
    }
    try {
      run.run(c);
    } catch (e) {
      if (e instanceof ItemError) throw new CommandError(i, e.target, e.message, e.field);
      if (e instanceof ops.OpError) throw new CommandError(i, target, e.message, e.field);
      throw new CommandError(i, target, (e as Error).message);
    }
  });
  const raw = doc.raw();
  const problems = validate(raw);
  const last = batch.length - 1;
  if (problems.length) throw new CommandError(last, targetOf(batch[last] as any), problemText(problems));
  try { normalize(raw); } catch (e) { throw new CommandError(last, targetOf(batch[last] as any), (e as Error).message); }
  const badMaterial = materialOps.unknownMaterials(raw).find((u) => !unknownBefore.has(`${u.at.join('.')}=${u.id}`));   // a material the house does not define
  if (badMaterial) throw new CommandError(last, targetOf(batch[last] as any), materialOps.unknownMaterialText(badMaterial), badMaterial.key);
  const changes: Record<string, unknown>[] = [...run.changes];
  for (const [id, { before, after }] of run.touched) {
    const fields: Record<string, unknown> = {};
    for (const key of ['at', 'rect', 'rot', 'points', 'z']) {
      if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
      fields[key] = key === 'points' ? { count: after.points.length } : after[key];
    }
    if (Object.keys(fields).length) changes.push({ id, fields });
  }
  return changes;
}

/** Apply a batch to a copy of the text. The source may be empty (start with house.init). */
export function stageCommands(sourceText: string, commands: readonly EditCommand[], requireExplicit = false) {
  const document = HouseDocument.parse(sourceText);
  const changes = applyCommands(document, commands, requireExplicit);
  const warnings: string[] = [];
  normalize(document.raw(), { warnings });
  return { document, changes, warnings };
}
