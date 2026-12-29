// Where a roof lies (#872): roof.move, roof.turn and roof.copy, wherever the file keeps the roof (the roof level or
// site.roofs). What stands on it goes along: its dormers, roof windows, chimney and posts, which are written in the
// house's coordinates, not the roof's. A roof over its floor's outer walls (no `rect`) gets a place of its own; one
// that follows curved walls (`follow`, `wall`) stays on them and is refused. Keys are changed one by one, so the
// entry's comments and order stay.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import type { Rect } from '../spec.ts';
import { checkRoofs, ownSlope, migrateRoofs, pinRoofNames, roofAt, roofIndex, roofInfo, roofNameAt, roofsOf, roofSrc, type RoofCommand, type RoofTarget } from './roof.ts';

type P = [number, number];
type Aliases = Map<string, { kind: string } & Record<string, any>>;
type Len = (v: unknown, field: string, signed?: boolean) => number;
/** How a place moves: a point, a side, and a dormer's or roof window's `at` along the slope that faced `side`. */
interface Shift { pt: (p: P) => P; side: (s: string) => string; along: (at: number, side: string) => number }

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const isPoint = (v: unknown): v is P => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number');
const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
/** The sides counter-clockwise. */
const ROUND = ['e', 'n', 'w', 's'];

function shiftOf([dx, dy]: P): Shift {
  return { pt: ([x, y]) => [r3(x + dx), r3(y + dy)], side: (s) => s, along: (at, side) => r3(at + (side === 'n' || side === 's' ? dx : dy)) };
}
/** Quarter turns counter-clockwise about c. */
function turnOf(quarters: number, c: P): Shift {
  const pt = (p: P): P => {
    let x = p[0] - c[0], y = p[1] - c[1];
    for (let i = 0; i < quarters; i++) [x, y] = [-y, x];
    return [r3(c[0] + x), r3(c[1] + y)];
  };
  const side = (s: string) => ROUND[(ROUND.indexOf(s) + quarters) % 4]!;
  return { pt, side, along: (at, s) => { const flat = s === 'n' || s === 's', q = pt(flat ? [at, c[1]] : [c[0], at]); return side(s) === 'n' || side(s) === 's' ? q[0] : q[1]; } };
}

function place(doc: HouseDocument, i: number, rect: Rect, by: Shift): void {
  const raw = roofsOf(doc.raw())[i], to = (...p: (string | number)[]) => roofAt(doc, i, ...p);
  doc.set(to('rect'), rect);
  for (const [list, own] of [['dormers', 'at'], ['windows', 'at'], ['solar', 'at']] as const) {
    (Array.isArray(raw[list]) ? raw[list] : []).forEach((d: any, k: number) => {
      if (!isObj(d) || typeof d[own] !== 'number' || typeof d.side !== 'string') return;
      const at = by.along(d[own], d.side), side = by.side(d.side);
      if (at !== d[own]) doc.set(to(list, k, own), at);
      if (side !== d.side) doc.set(to(list, k, 'side'), side);
    });
  }
  if (isPoint(raw.chimney?.at)) doc.set(to('chimney', 'at'), by.pt(raw.chimney.at));
  const posts = Array.isArray(raw.posts) ? raw.posts : raw.posts?.at, where = Array.isArray(raw.posts) ? ['posts'] : ['posts', 'at'];
  if (Array.isArray(posts)) posts.forEach((p, k) => { if (isPoint(p)) doc.set(to(...where, k), by.pt(p)); });
}

/** The roof's rectangle now; one that lies along walls has none to move. */
function boxOf(doc: HouseDocument, i: number): { rect: Rect; axis: 'x' | 'y' } {
  const house = doc.house(), roof = house.site.roofs[i]!, info = roofInfo(house, i);
  if (roof.outline) fail(`the roof '${roof.name}' follows the walls under it: give it a rectangle first (follow: false, or a rect)`, 'roof');
  if (!info) return fail('the roof has no outline yet: give rect or walls first', 'roof');
  return { rect: info.rect, axis: info.axis };
}

function byOf(v: unknown, len: Len): P {
  if (!Array.isArray(v) || v.length !== 2) fail('by is [dx, dy] in metres', 'by');
  return [r3(len((v as unknown[])[0], 'by', true)), r3(len((v as unknown[])[1], 'by', true))];
}

function moveBy(doc: HouseDocument, i: number, by: P): void {
  const { rect: [x0, y0, x1, y1] } = boxOf(doc, i);
  place(doc, i, [r3(x0 + by[0]), r3(y0 + by[1]), r3(x1 + by[0]), r3(y1 + by[1])], shiftOf(by));
}

function turn(doc: HouseDocument, i: number, deg: unknown): void {
  if (typeof deg !== 'number' || !Number.isInteger(deg / 90)) fail('a roof turns by 90 degrees at a time: deg is 90, -90 or 180', 'deg');
  const quarters = ((((deg as number) / 90) % 4) + 4) % 4;
  if (!quarters) return;
  const { rect: [x0, y0, x1, y1], axis } = boxOf(doc, i), raw = { ...roofsOf(doc.raw())[i] }, type = raw.type ?? 'gable';
  const by = turnOf(quarters, [(x0 + x1) / 2, (y0 + y1) / 2]);
  const w = r3(x1 - x0), d = r3(y1 - y0), half = quarters === 2;
  const nx = half ? x0 : r3((x0 + x1 - d) / 2), ny = half ? y0 : r3((y0 + y1 - w) / 2);
  const rect: Rect = half ? [x0, y0, x1, y1] : [nx, ny, r3(nx + d), r3(ny + w)];
  place(doc, i, rect, by);
  const set = (k: string, v: unknown) => doc.set(roofAt(doc, i, k), v);
  if (type === 'shed') set('low', by.side(raw.low ?? 's'));
  if (raw.against !== undefined) set('against', Array.isArray(raw.against) ? raw.against.map(by.side) : by.side(raw.against));
  if (half) return;
  // the ridge turns too: by itself when it runs along the long side, else it is said
  const ridge = axis === 'x' ? 'y' : 'x', itself = rect[2] - rect[0] >= rect[3] - rect[1] ? 'x' : 'y';
  if (raw.ridge !== undefined || ((type === 'gable' || type === 'hip' || type === 'gambrel' || type === 'half-hip') && ridge !== itself)) set('ridge', ridge);
}

/** A new roof like roof i, its links to Home Assistant left out, at the end of the list. */
function copy(doc: HouseDocument, i: number, name: unknown): number {
  boxOf(doc, i);
  pinRoofNames(doc);
  const list = roofsOf(doc.raw()), was = roofNameAt(list, i), names = new Set(list.map((_, k) => roofNameAt(list, k)));
  if (name !== undefined && (typeof name !== 'string' || !name.trim())) fail('name must be a non-empty string', 'name');
  let to = (name as string | undefined)?.trim();
  if (to && names.has(to)) fail(`the roof name '${to}' is taken`, 'name');
  if (!to) { const stem = was.replace(/ \d+$/, ''); let n = 2; while (names.has(`${stem} ${n}`)) n++; to = `${stem} ${n}`; }
  const { id: _id, confirmed: _c, guessed: _g, ...entry } = structuredClone(list[i]);
  if (entry.continues) { const { pitch, eave } = ownSlope(doc.house(), i); delete entry.continues; Object.assign(entry, { pitch, eave }); }   // it stands elsewhere (#858)
  for (const k of ['windows', 'solar']) for (const w of Array.isArray(entry[k]) ? entry[k] : []) if (isObj(w)) { delete w.entity; delete w.installs; }
  doc.insert(roofAt(doc), list.length, { ...entry, name: to });
  return list.length;
}

export const ROOF_PLACE_COMMANDS = [
  { op: 'roof.move', fields: ['roof', 'by'], summary: 'move a roof by [dx, dy] (metres) with its dormers, roof windows, solar panels, chimney and posts; one over its floor\'s outer walls gets a rect of its own; one that follows curved walls is refused', example: '{"op":"roof.move","roof":"Porch roof","by":[0.5,0]}' },
  { op: 'roof.turn', fields: ['roof', 'deg'], summary: 'turn a roof about its middle, deg 90 (counter-clockwise), -90 or 180, with its ridge or low side, dormers, roof windows, solar panels, chimney and posts', example: '{"op":"roof.turn","roof":"Porch roof","deg":90}' },
  { op: 'roof.copy', fields: ['roof', 'by', 'name'], summary: 'a copy of a roof with what is on it, moved by [dx, dy] (default 0.5 m aside); links to Home Assistant are not copied. Default name: the roof\'s with a number; alias names it', example: '{"op":"roof.copy","roof":"Porch roof","by":[4,0],"as":"copy"}' },
];

export function roofPlaceCommand(doc: HouseDocument, c: RoofCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target: RoofTarget } {
  migrateRoofs(doc);
  let i = roofIndex(doc, c.roof, aliases);
  if (c.op === 'roof.turn') turn(doc, i, c.deg);
  else if (c.op === 'roof.move') moveBy(doc, i, byOf(c.by, len));
  else {
    const by = c.by === undefined ? [0.5, -0.5] as P : byOf(c.by, len);
    i = copy(doc, i, c.name);
    moveBy(doc, i, by);
  }
  const house = checkRoofs(doc, c.op === 'roof.turn' ? 'deg' : 'by'), roof = house.site.roofs[i]!;
  return { change: { id: roof.name, src: roofSrc(doc, i), rect: roofInfo(house, i)!.rect }, target: { kind: 'roof', i } };
}
