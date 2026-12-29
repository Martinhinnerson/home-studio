// `part.add`, `part.set`, `part.remove` (#843): named parts of the house (`house_parts`, core/house-parts.ts). A member is
// given as the file names it: an item's uid, a durable id, or a place ("ground.walls[2]"). A wall, opening or room given
// by its place gets a durable id (D5), so the part keeps it when the list moves; a stair, block … without an `id` stays a
// place. What a part `replaces` (#935) is named the same way. Removing a part keeps its things, and what it replaced.
import type { HouseDocument, Path } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { MemberIndex, memberOf, PARTS_KEY, partsOf, PartError, type HousePart } from '../house-parts.ts';
import { ensureStableId, type StableKind } from '../stable-ids.ts';
import { slug } from '../normalize.ts';

export type PartCommand =
  | { op: 'part.add'; id?: string; name: string; members?: string[]; replaces?: string[]; built?: boolean }
  | { op: 'part.set'; id: string; name?: string; built?: boolean; members?: string[]; add?: string[]; remove?: string[]; replaces?: string[]; add_replaces?: string[]; remove_replaces?: string[] }
  | { op: 'part.remove' | 'part.delete'; id: string };

export const PART_ROWS = [
  { op: 'part.add', fields: ['id', 'name', 'members', 'replaces', 'built'], summary: 'make a part of the house (#843), e.g. an extension to try: name, members (item uids, wall/opening/room ids or places such as "ground.walls[2]"; a wall, opening or room given by its place gets a durable id), replaces (what it takes the place of, named the same way: out where the part is in, #935), built (false: planned, left out of the twin, publish, exports and pictures; default true). id defaults to the name, slugged', example: '{"op":"part.add","name":"Extension","members":["ground.walls[4]","ground.rooms[2]","ground:sofa:sofa"],"replaces":["ground.walls[1].openings[0]"],"built":false}' },
  { op: 'part.set', fields: ['id', 'name', 'built', 'members', 'add', 'remove', 'replaces', 'add_replaces', 'remove_replaces'], summary: 'change a part: name, built (true or false), members (the whole list), add or remove members, and the same for what it replaces: replaces, add_replaces, remove_replaces', example: '{"op":"part.set","id":"extension","built":true}' },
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
  const entry = { id: part.id, name: part.name, members: part.members, ...(part.replaces?.length ? { replaces: part.replaces } : {}), ...(part.built === false ? { built: false } : {}) };
  if (i >= parts.length) doc.insert([PARTS_KEY], parts.length, entry);
  else {
    doc.set([PARTS_KEY, i, 'name'], part.name);
    doc.set([PARTS_KEY, i, 'members'], part.members);
    if (part.replaces?.length) doc.set([PARTS_KEY, i, 'replaces'], part.replaces);
    else if (isObj(doc.get([PARTS_KEY, i])) && (doc.get([PARTS_KEY, i]) as any).replaces !== undefined) doc.remove([PARTS_KEY, i, 'replaces']);
    if (part.built === false) doc.set([PARTS_KEY, i, 'built'], false);
    else if (isObj(doc.get([PARTS_KEY, i])) && (doc.get([PARTS_KEY, i]) as any).built !== undefined) doc.remove([PARTS_KEY, i, 'built']);
  }
}

const named = (doc: HouseDocument, v: unknown, field: string): string[] => [...new Set(list(v, field).map((m) => nameOf(doc, m, field)))];
const placeKey = (p: Path | null) => (p ? p.join('/') : null);
/** `from` without `names`: by the name given, or by the thing it names now. */
function without(doc: HouseDocument, from: string[], names: string[]): string[] {
  const index = new MemberIndex(doc.raw()), out = new Set(names), places = new Set(names.map((m) => placeKey(index.path(m))).filter(Boolean));
  return from.filter((m) => !out.has(m) && !places.has(placeKey(index.path(m))));
}
/** A part cannot both hold a thing and take its place. */
function checkBoth(doc: HouseDocument, part: HousePart, field: string): void {
  if (!part.replaces?.length) return;
  const index = new MemberIndex(doc.raw()), mine = new Set(part.members.map((m) => placeKey(index.path(m))).filter(Boolean));
  const both = part.replaces.filter((m) => mine.has(placeKey(index.path(m))));
  if (both.length) throw new OpError(`${both.map((m) => `'${m.slice(0, 60)}'`).join(', ')} cannot be both in the part and replaced by it`, field);
}

export function addPart(doc: HouseDocument, c: { id?: unknown; name?: unknown; members?: unknown; replaces?: unknown; built?: unknown }) {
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
  const members = named(doc, c.members, 'members'), replaces = named(doc, c.replaces, 'replaces');
  const part: HousePart = { id, name: c.name.trim(), members, ...(replaces.length ? { replaces } : {}), ...(c.built === false ? { built: false as const } : {}) };
  checkBoth(doc, part, 'replaces');
  if (!doc.get([PARTS_KEY])) doc.set([PARTS_KEY], []);
  write(doc, parts, parts.length, part);
  return result(part);
}

export function setPart(doc: HouseDocument, c: { id?: unknown; name?: unknown; built?: unknown; members?: unknown; add?: unknown; remove?: unknown; replaces?: unknown; add_replaces?: unknown; remove_replaces?: unknown }) {
  const { parts, i } = find(doc, c.id);
  const part = { ...parts[i]! };
  if (['name', 'built', 'members', 'add', 'remove', 'replaces', 'add_replaces', 'remove_replaces'].every((k) => (c as Record<string, unknown>)[k] === undefined)) throw new OpError('give name, built, members, add, remove, replaces, add_replaces or remove_replaces', 'name');
  if (c.name !== undefined) { if (typeof c.name !== 'string' || !c.name.trim()) throw new OpError('name must be text', 'name'); part.name = c.name.trim(); }
  if (c.built !== undefined) {
    if (typeof c.built !== 'boolean') throw new OpError('built is true or false', 'built');
    if (c.built) delete part.built; else part.built = false;
  }
  if (c.members !== undefined) part.members = named(doc, c.members, 'members');
  const add = named(doc, c.add, 'add');
  if (add.length) part.members = [...new Set([...part.members, ...add])];
  const remove = list(c.remove, 'remove');
  if (remove.length) part.members = without(doc, part.members, remove);
  if (c.replaces !== undefined) part.replaces = named(doc, c.replaces, 'replaces');
  const more = named(doc, c.add_replaces, 'add_replaces'), fewer = list(c.remove_replaces, 'remove_replaces');
  if (more.length) part.replaces = [...new Set([...(part.replaces ?? []), ...more])];
  if (fewer.length) part.replaces = without(doc, part.replaces ?? [], fewer);
  // asked only when something is put in: a file with a thing in both lists can still be put right
  const put = more.length ? 'add_replaces' : c.replaces !== undefined ? 'replaces' : add.length ? 'add' : c.members !== undefined ? 'members' : null;
  if (put) checkBoth(doc, part, put);
  write(doc, parts, i, part);
  return result(part);
}

const result = (part: HousePart) => ({ id: part.id, name: part.name, members: part.members.length, ...(part.replaces?.length ? { replaces: part.replaces.length } : {}), built: part.built !== false });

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
