// id.set (#815): gives a thing its own `id:`, another one, or takes it away. The other ops make an id where one is needed,
// from the text of the file, so the same edit made on another copy of the house makes another id. A batch that has to give
// exactly a certain house says the id. wall.set has had this for walls (#128); this is for every thing the file lists.
import type { HouseDocument, Path } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { uidKey, uids } from '../normalize.ts';
import { findStable, ID_RE, stableIds } from '../stable-ids.ts';

export const ID_COMMANDS = [
  { op: 'id.set', fields: ['id', 'to'], summary: 'give a wall, opening, room, piece of furniture, lamp, device, garden thing, stair or anything else the file lists its own id: id is what it is called now (its id or uid, or its place such as "ground.walls[0].openings[1]"), to the new id; null takes it away. Refused when something in the file names it by the id it would lose', example: '{"op":"id.set","id":"ground.walls[0].openings[0]","to":"front-door"}' },
];

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const LOOSE = /^[\p{L}\d_][\p{L}\d_:.-]{0,79}$/u;

function placeOf(doc: HouseDocument, ref: string): Path {
  const raw = doc.raw(), item = doc.findItem(ref);
  if (item) return item.path;
  let hit;
  try { hit = findStable(raw, ref); } catch (e) { throw new OpError((e as Error).message, 'id'); }
  if (hit) return hit.path;
  if (/\]$/.test(ref)) {
    try { const p = doc.pathOf(ref), v = doc.get(p); if (isObj(v) || (Array.isArray(v) && p.length === 4 && p[2] === 'walls')) return p; } catch { /* said below */ }
  }
  throw new OpError(`there is nothing called '${ref}'. Inspect the current revision for ids`, 'id');
}

/** Keys whose words are kinds and names, not references: a sofa may be called "sofa". */
const WORDS = new Set(['type', 'kind', 'name', 'key', 'text', 'title', 'notes', 'source']);
/** Whether something else than the entry at `own` names `name`, also as the start of a place ("w1.openings[0]"). */
function named(v: unknown, name: string, own: unknown): boolean {
  if (typeof v === 'string') return v === name || v.startsWith(`${name}.`);
  if (Array.isArray(v)) return v.some((x) => named(x, name, own));
  return isObj(v) && Object.entries(v).some(([k, x]) => k === name || (!(v === own && k === 'id') && !WORDS.has(k) && named(x, name, own)));
}

export function setId(doc: HouseDocument, ref: unknown, to: unknown): { id: string; from: string } {
  if (typeof ref !== 'string' || !ref) throw new OpError('id is what the thing is called now', 'id');
  if (to !== null && typeof to !== 'string') throw new OpError('to is the new id, or null to take it away', 'to');
  const path = placeOf(doc, ref), raw = doc.raw(), entry: any = path.reduce<any>((o, k) => o?.[k], raw);
  const list = String(path[path.length - 2]), i = path[path.length - 1] as number, stable = ['walls', 'openings', 'rooms'].includes(list);
  const all = uids(raw), sec = path[0] === 'site' ? 'site' : String(raw.floors[path[1] as number].id);
  const had = typeof entry?.id === 'string' && entry.id ? entry.id as string : undefined, was = had ?? all.get(uidKey(sec, list, i));
  if (to !== null && to !== had) {
    if (!(stable ? ID_RE : LOOSE).test(to)) throw new OpError(stable ? 'an id starts with a letter and holds letters, digits, _ and -' : 'an id holds letters, digits, _ : . and -', 'to');
    const taken = new Set([...stableIds(raw).keys(), ...[...all.values()].filter((x) => x !== was)]);
    if (stable) for (const f of raw.floors) { taken.add(String(f?.id)); for (const r of f?.rooms ?? []) if (r !== entry) taken.add(String(r?.key)); }
    else for (const x of (doc.get(path.slice(0, -1)) as any[])) if (x !== entry && x?.id === to) taken.add(to);
    if (taken.has(to)) throw new OpError(`id '${to}' is already used`, 'to');
  }
  if (was !== undefined && was !== to && named(raw, was, entry)) throw new OpError(`something in the file names '${was}': change that first`, 'id');
  if (Array.isArray(entry)) { if (to !== null) doc.set(path, { from: [entry[0], entry[1]], to: [entry[2], entry[3]], id: to }); }
  else if (to === null) { if (entry.id !== undefined) doc.remove([...path, 'id']); }
  else if (to !== entry.id) doc.set([...path, 'id'], to);
  const now = uids(doc.raw()).get(uidKey(sec, list, i));
  return { id: to ?? now ?? ref, from: was ?? ref };
}
