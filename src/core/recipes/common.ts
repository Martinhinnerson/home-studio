// What the recipes share: parameter declarations and parsing, the error an adapter maps to its own codes,
// and reading a house (rooms, walls) from its text. Pure.
import { HouseDocument } from '../document.ts';
import type { Floor, House, P2 } from '../spec.ts';
import { parseLength } from '../units.ts';
import { CATALOGUE } from '../../app/catalogue.ts';
import type { EditCommand } from '../../app/commands.ts';
import { floorScene, type FloorScene } from '../../geom/clearance.ts';
import { roomGeometry, type RoomGeometry } from '../../geom/room-geometry.ts';
import { wallId, wallSegment } from '../../geom/wall-graph.ts';

export type RecipeCode = 'invalid_input' | 'not_found' | 'ambiguous' | 'impossible';

export class RecipeError extends Error {
  constructor(readonly code: RecipeCode, message: string, readonly candidates?: Record<string, unknown>[]) { super(message); }
}
export const fail = (code: RecipeCode, message: string, candidates?: Record<string, unknown>[]): never => { throw new RecipeError(code, message, candidates); };

export interface Param {
  name: string;
  /** length: metres, or text with a unit ("90 cm"); list: comma separated or an array; json: a JSON value or its text */
  type: 'length' | 'choice' | 'text' | 'list' | 'json';
  unit?: 'm';
  help: string;
  /** the value used when left out; absent: see help */
  default?: number | string | string[];
  required?: boolean;
  min?: number;
  max?: number;
  choices?: string[];
}

export interface RecipePlan {
  recipe: string;
  /** ordinary edit operations: apply them as one batch */
  ops: EditCommand[];
  /** for an op whose failure needs words of the recipe's own: op index -> what it makes */
  about?: Record<number, string>;
  /** what will exist afterwards, in words */
  creates: string[];
  /** what was decided and why: room, wall, position ... */
  notes: Record<string, unknown>;
}

export interface Recipe {
  name: string;
  summary: string;
  params: Param[];
  prerequisites: string[];
  creates: string[];
  plan(text: string, values: Values): RecipePlan;
  /** more notes, read from the text with the ops applied */
  report?(after: string, plan: RecipePlan): Record<string, unknown>;
}

export type Values = Record<string, any>;

export const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;

/** Check the given parameters against their declarations and fill the defaults in. */
export function parseParams(recipe: Pick<Recipe, 'name' | 'params'>, given: Record<string, unknown>): Values {
  const known = recipe.params.map(p => p.name);
  for (const k of Object.keys(given)) if (!known.includes(k)) fail('invalid_input', `${recipe.name} has no parameter '${k}'. Parameters: ${known.join(', ')}`);
  const out: Values = {};
  for (const p of recipe.params) {
    let v: any = given[p.name];
    if (v === undefined || v === null) {
      if (p.required) fail('invalid_input', `${recipe.name} needs --${p.name}: ${p.help}`);
      if (p.default !== undefined) out[p.name] = p.default;
      continue;
    }
    if (p.type === 'length') {
      if (typeof v !== 'number') {
        const parsed = parseLength(String(v));
        if (!parsed.ok) fail('invalid_input', `--${p.name} '${v}' is not a length (metres, or "90 cm")`);
        else v = parsed.metres;
      }
      if (!Number.isFinite(v)) fail('invalid_input', `--${p.name} is not a number`);
      if ((p.min !== undefined && v < p.min) || (p.max !== undefined && v > p.max))
        fail('invalid_input', `--${p.name} ${r3(v)} m is outside ${p.min ?? '-∞'} to ${p.max ?? '∞'} m`);
    } else if (p.type === 'json') {
      if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { fail('invalid_input', `--${p.name} is not valid JSON: ${(e as Error).message}`); } }
    } else if (p.type === 'list') {
      v = (Array.isArray(v) ? v.map(String) : String(v).split(',')).map(s => s.trim()).filter(s => s && s !== 'none');
      const bad = (v as string[]).filter(s => p.choices && !p.choices.includes(s));
      if (bad.length) fail('invalid_input', `--${p.name} does not know ${bad.join(', ')}; choices: ${p.choices!.join(', ')} or none`, p.choices!.map(c => ({ [p.name]: c })));
    } else {
      v = String(v);
      if (p.choices && !p.choices.includes(v)) fail('invalid_input', `--${p.name} is ${p.choices.join(' or ')}, not '${v}'`, p.choices.map(c => ({ [p.name]: c })));
    }
    out[p.name] = v;
  }
  return out;
}

// ---- the house -------------------------------------------------------------------------------------------------

export interface Ctx { raw: any; house: House; scene(f: Floor): FloorScene }
export function readHouse(text: string): Ctx {
  const doc = HouseDocument.parse(text);
  let house: House;
  try { house = doc.house(); } catch (e) { return fail('invalid_input', `the house does not load: ${(e as Error).message}`); }
  const scenes = new Map<string, FloorScene>();
  const nominal = (type: string) => CATALOGUE.find(c => c.type === type)?.size;
  return { raw: doc.raw(), house, scene: f => { if (!scenes.has(f.id)) scenes.set(f.id, floorScene(f, { nominal })); return scenes.get(f.id)!; } };
}
export const catalogueSize = (type: string) => CATALOGUE.find(c => c.type === type)!.size as number[];

export interface RoomRef { floor: Floor; key: string; geom: RoomGeometry }
export function roomsOf(house: House, floorId?: string): RoomRef[] {
  const out: RoomRef[] = [];
  for (const f of house.floors) {
    if (floorId && f.id !== floorId) continue;
    for (const r of f.rooms) { try { out.push({ floor: f, key: r.key, geom: roomGeometry(r) }); } catch { /* invalid outline */ } }
  }
  return out;
}
/** Does `s` name this room: its key or its written name, in any case? */
export const namesRoom = (s: string, room: { key: string; name?: string }) => [room.key, room.name ?? ''].some(x => x.toLowerCase() === s.trim().toLowerCase());

/** A room by key or name, or floor/key (or on `floorId`). Two rooms that match: ambiguous. */
export function findRoom(house: House, s: string, floorId?: string): RoomRef {
  const slash = s.indexOf('/'), prefix = house.floors.find(f => f.id === s.slice(0, slash));
  const [fl, what] = slash > 0 && prefix ? [prefix.id, s.slice(slash + 1)] : [floorId, s];
  const on = roomsOf(house, fl);
  let hits = on.filter(r => namesRoom(what, r.floor.rooms.find(x => x.key === r.key)!));
  if (slash > 0 && prefix && hits.some(r => r.key === what)) hits = hits.filter(r => r.key === what);   // floor/key says which
  const all = () => roomsOf(house).map(r => ({ room: r.floor.id + '/' + r.key }));
  if (!hits.length) fail('not_found', `no room ${s}. Rooms: ${all().map(r => r.room).join(', ') || 'none: add one with room.add'}`, all());
  if (hits.length > 1) fail('ambiguous', `${s} matches ${hits.length} rooms (${hits.map(r => r.floor.id + '/' + r.key).join(', ')}): name it floor/key`, hits.map(r => ({ room: r.floor.id + '/' + r.key })));
  return hits[0];
}

/** A wall as the other commands take it: its own id, else floor.walls[n]. */
export function wallName(ctx: Pick<Ctx, 'raw' | 'house'>, f: Floor, wi: number): string {
  const w = ctx.raw.floors[ctx.house.floors.indexOf(f)]?.walls?.[wi];
  return w && !Array.isArray(w) && typeof w.id === 'string' ? w.id : wallId(f.walls[wi]);
}
/** The point `off` metres off wall `wi`'s centre line on `side`, `u` metres along it from its `from` end. */
export function wallPoint(f: Floor, wi: number, side: 'left' | 'right', u: number, off: number): P2 {
  const g = wallSegment(f.walls[wi], wi), k = side === 'left' ? 1 : -1;
  return [g.a[0] + g.dir[0] * u - g.dir[1] * k * off, g.a[1] + g.dir[1] * u + g.dir[0] * k * off];
}
/** The unit normal off that face, into the room it looks at. */
export function inward(f: Floor, wi: number, side: 'left' | 'right'): P2 {
  const g = wallSegment(f.walls[wi], wi), k = side === 'left' ? 1 : -1;
  return [-g.dir[1] * k + 0, g.dir[0] * k + 0];
}
