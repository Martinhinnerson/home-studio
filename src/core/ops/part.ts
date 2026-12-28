// `part.add`, `part.set`, `part.remove` (#843): named parts of the house (`house_parts`, core/house-parts.ts). A member is
// given as the file names it: an item's uid, a durable id, or a place ("ground.walls[2]"). A wall, opening or room given
// by its place gets a durable id (D5), so the part keeps it when the list moves; a stair, block … without an `id` stays a
// place. Removing a part keeps its things.
import type { HouseDocument, Path } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { MemberIndex, memberOf, PARTS_KEY, partsOf, PartError, type HousePart } from '../house-parts.ts';
import { ensureStableId, type StableKind } from '../stable-ids.ts';
import { slug } from '../normalize.ts';

export type PartCommand =
  | { op: 'part.add'; id?: string; name: string; members?: string[]; built?: boolean }
  | { op: 'part.set'; id: string; name?: string; built?: boolean; members?: string[]; add?: string[]; remove?: string[] }
  | { op: 'part.remove' | 'part.delete'; id: string };

export const PART_ROWS = [
  { op: 'part.add', fields: ['id', 'name', 'members', 'built'], summary: 'make a part of the house (#843), e.g. an extension to try: name, members (item uids, wall/opening/room ids or places such as "ground.walls[2]"; a wall, opening or room given by its place gets a durable id), built (false: planned, left out of the twin, publish, exports and pictures; default true). id defaults to the name, slugged', example: '{"op":"part.add","name":"Extension","members":["ground.walls[4]","ground.rooms[2]","ground:sofa:sofa"],"built":false}' },
  { op: 'part.set', fields: ['id', 'name', 'built', 'members', 'add', 'remove'], summary: 'change a part: name, built (true or false), members (the whole list), add or remove members', example: '{"op":"part.set","id":"extension","built":true}' },
  { op: 'part.remove', fields: ['id'], summary: 'remove a part; its things stay in the house (part.delete is the same)', example: '{"op":"part.remove","id":"extension"}' },
] as const;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

function read(doc: HouseDocument): HousePart[] {
  try { return partsOf(doc.raw()); } catch (e) { if (e instanceof PartError) throw new OpError(e.message, 'id'); throw e; }
}
function find(doc: HouseDocument, id: unknown): { parts: HousePart[]; i: number } {
  if (typeof id !== 'string' || !id) throw new OpError('id names a part', 'id');
  const parts = read(doc), i = parts.findIndex((p) => p.id === id);
  if (i < 0) throw new OpError(`there is no part '${id.slice(0, 60)}' (${parts.map((p) => p.id).join(', ') || 'none'})`, 'id');
  return { parts, i };
}
const list = (v: unknown, field: string): string[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((m) => typeof m !== 'string' || !m)) throw new OpError(`${field} is a list of item uids, ids or places`, field);
  return v as string[];
};

/** The path of a member as given, or an OpError. */
function pathOf(doc: HouseDocument, ref: string, field: string): Path {
  const p = new MemberIndex(doc.raw()).path(ref);
  if (!p) throw new OpError(`'${ref.slice(0, 60)}' names nothing in the house (an item's uid, a wall, opening or room id, or a place such as ground.walls[2])`, field);
  return p;
}

/** How the part will name what `ref` names. Given by its place, a wall, opening or room gets a durable id. */
function nameOf(doc: HouseDocument, ref: string, field: string): string {
  const path = pathOf(doc, ref, field);
  if (!/\[\d+\]$/.test(ref)) return ref;     // a uid, an id or floor/key: kept as given
  const kind: StableKind | null = path[0] !== 'floors' ? null : path[4] === 'openings' && path.length === 6 ? 'opening' : path.length === 4 && path[2] === 'walls' ? 'wall' : path.length === 4 && path[2] === 'rooms' ? 'room' : null;
  if (kind) ensureStableId(doc, kind, path, true);
  return memberOf(doc.raw(), path) ?? ref;
}

function write(doc: HouseDocument, parts: HousePart[], i: number, part: HousePart | null): void {
  if (!part) {
    if (parts.length === 1) doc.remove([PARTS_KEY]); else doc.remove([PARTS_KEY, i]);
    return;
  }
  const entry = { id: part.id, name: part.name, members: part.members, ...(part.built === false ? { built: false } : {}) };
  if (i >= parts.length) doc.insert([PARTS_KEY], parts.length, entry);
  else {
    doc.set([PARTS_KEY, i, 'name'], part.name);
    doc.set([PARTS_KEY, i, 'members'], part.members);
    if (part.built === false) doc.set([PARTS_KEY, i, 'built'], false);
    else if (isObj(doc.get([PARTS_KEY, i])) && (doc.get([PARTS_KEY, i]) as any).built !== undefined) doc.remove([PARTS_KEY, i, 'built']);
  }
}

export function addPart(doc: HouseDocument, c: { id?: unknown; name?: unknown; members?: unknown; built?: unknown }) {
  if (typeof c.name !== 'string' || !c.name.trim()) throw new OpError('name is the part\'s name, e.g. "Extension"', 'name');
  if (c.built !== undefined && typeof c.built !== 'boolean') throw new OpError('built is true or false', 'built');
  const parts = read(doc), taken = new Set(parts.map((p) => p.id));
  let id: string;
  if (c.id !== undefined) {
    if (typeof c.id !== 'string' || !/^[A-Za-z0-9][\w.-]{0,59}$/.test(c.id)) throw new OpError('id is a short id of letters, digits, _ - .', 'id');
    if (taken.has(c.id)) throw new OpError(`there is a part '${c.id}' already`, 'id');
    id = c.id;
  } else {
    const base = slug(c.name).slice(0, 50) || 'part';
    id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  }
  const members = [...new Set(list(c.members, 'members').map((m) => nameOf(doc, m, 'members')))];
  if (!doc.get([PARTS_KEY])) doc.set([PARTS_KEY], []);
  const part: HousePart = { id, name: c.name.trim(), members, ...(c.built === false ? { built: false as const } : {}) };
  write(doc, parts, parts.length, part);
  return { id, name: part.name, members: members.length, built: part.built !== false };
}

export function setPart(doc: HouseDocument, c: { id?: unknown; name?: unknown; built?: unknown; members?: unknown; add?: unknown; remove?: unknown }) {
  const { parts, i } = find(doc, c.id);
  const part = { ...parts[i]! };
  if (c.name === undefined && c.built === undefined && c.members === undefined && c.add === undefined && c.remove === undefined) throw new OpError('give name, built, members, add or remove', 'name');
  if (c.name !== undefined) { if (typeof c.name !== 'string' || !c.name.trim()) throw new OpError('name must be text', 'name'); part.name = c.name.trim(); }
  if (c.built !== undefined) {
    if (typeof c.built !== 'boolean') throw new OpError('built is true or false', 'built');
    if (c.built) delete part.built; else part.built = false;
  }
  if (c.members !== undefined) part.members = [...new Set(list(c.members, 'members').map((m) => nameOf(doc, m, 'members')))];
  const add = list(c.add, 'add').map((m) => nameOf(doc, m, 'add'));
  if (add.length) part.members = [...new Set([...part.members, ...add])];
  const remove = list(c.remove, 'remove');
  if (remove.length) {
    // what to take out: by the name given, or by the thing it names now
    const index = new MemberIndex(doc.raw()), key = (p: Path | null) => (p ? p.join('/') : null);
    const out = new Set(remove), places = new Set(remove.map((m) => key(index.path(m))).filter(Boolean));
    part.members = part.members.filter((m) => !out.has(m) && !places.has(key(index.path(m))));
  }
  write(doc, parts, i, part);
  return { id: part.id, name: part.name, members: part.members.length, built: part.built !== false };
}

export function removePart(doc: HouseDocument, c: { id?: unknown }) {
  const { parts, i } = find(doc, c.id);
  write(doc, parts, i, null);
  return { id: parts[i]!.id, removed: true };
}

export function partCommand(doc: HouseDocument, c: PartCommand | Record<string, any>) {
  switch (c.op) {
    case 'part.add': return addPart(doc, c);
    case 'part.set': return setPart(doc, c);
    default: return removePart(doc, c);
  }
}
