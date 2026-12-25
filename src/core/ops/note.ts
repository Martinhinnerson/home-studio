// `note.set` (#329): the note written on a part of the house (`info.notes`) and whether what is written about that part
// is private (`info.private`, docs/format.md "Element information"). A private note is left out of the house handbook's
// contractor copy always, and out of the owner's copy unless private details are asked for.
import type { HouseDocument, Path } from '../document.ts';
import { findRoom, OpError } from '../edit-ops.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Where `id` is: a floor, a thing (furniture, device, lamp, garden thing), a room by key, or a wall or opening by its `id:`. */
function placeOf(doc: HouseDocument, id: unknown, floor: unknown): Path {
  if (typeof id !== 'string' || !id) throw new OpError('id names a thing, a room, a floor, or a wall or opening by its id', 'id');
  const raw = doc.raw() as any;
  if (floor !== undefined) { const r = findRoom(raw, id, String(floor)); return ['floors', r.fi, 'rooms', r.ri]; }
  const item = doc.findItem(id);
  if (item) return item.path;
  const hits: Path[] = [];
  (raw.floors ?? []).forEach((f: any, fi: number) => {
    if (String(f?.id) === id) hits.push(['floors', fi]);
    (f?.rooms ?? []).forEach((r: any, ri: number) => { if (String(r?.key) === id) hits.push(['floors', fi, 'rooms', ri]); });
    (f?.walls ?? []).forEach((w: any, wi: number) => {
      if (w?.id === id) hits.push(['floors', fi, 'walls', wi]);
      (w?.openings ?? []).forEach((o: any, j: number) => { if (o?.id === id) hits.push(['floors', fi, 'walls', wi, 'openings', j]); });
    });
  });
  if (hits.length === 1) return hits[0]!;
  if (hits.length) throw new OpError(`'${id}' is on more than one floor: give "floor" too`, 'floor');
  throw new OpError(`there is nothing with the id '${id}'`, 'id');
}

export function setNote(doc: HouseDocument, c: { id?: unknown; floor?: unknown; text?: unknown; private?: unknown }) {
  const path = placeOf(doc, c.id, c.floor);
  if (c.text === undefined && c.private === undefined) throw new OpError('give text (null removes the note), private, or both', 'text');
  if (c.text !== undefined && c.text !== null && typeof c.text !== 'string') throw new OpError('text is the note, or null to remove it', 'text');
  if (c.private !== undefined && typeof c.private !== 'boolean') throw new OpError('private is true or false', 'private');
  const at = () => path.reduce((v: any, k) => v?.[k], doc.raw() as any);
  const info = at()?.info;
  if (info !== undefined && !isObj(info)) throw new OpError('this part\'s `info` is not a mapping', 'id');
  const put = (key: 'notes' | 'private', value: unknown) => {
    if (value === undefined) return;
    if (value === null || value === false || (typeof value === 'string' && !value.trim())) { if (at()?.info?.[key] !== undefined) doc.remove([...path, 'info', key]); }
    else doc.set([...path, 'info', key], value);
  };
  put('notes', c.text);
  put('private', c.private);
  if (isObj(at()?.info) && !Object.keys(at().info).length) doc.remove([...path, 'info']);
  return { id: c.id as string, note: at()?.info?.notes ?? null, private: at()?.info?.private === true };
}
