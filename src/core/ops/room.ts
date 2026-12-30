// room.set (#128): a room's floor and ceiling material, HA area, climate sensors and name, changed after room.add.
// null removes a key. The key stays: sensors and motion entries refer to it.
import type { HouseDocument } from '../document.ts';
import { OpError, type RoomT } from '../edit-ops.ts';
import { buildupRaw } from '../buildup.ts';
import { setHa } from './ha-none.ts';

export const ROOM_SET_FIELDS = ['name', 'material', 'ceiling', 'area', 'temperature', 'humidity', 'co2', 'pm25', 'voc', 'buildup', 'ha', 'counts_as'] as const;

export function setRoom(doc: HouseDocument, t: RoomT, f: Record<string, unknown>) {
  const given = Object.keys(f).filter((k) => f[k] !== undefined);
  if (!given.length) throw new OpError(`room.set needs something to change: ${ROOM_SET_FIELDS.join(', ')}`, 'room');
  const path = ['floors', t.fi, 'rooms', t.ri];
  const room = doc.raw().floors[t.fi].rooms[t.ri];
  const changed: Record<string, unknown> = {};
  for (const k of given) {
    const v = f[k];
    if (!(ROOM_SET_FIELDS as readonly string[]).includes(k)) throw new OpError(`a room has no field '${k}'; use ${ROOM_SET_FIELDS.join(', ')}`, k);
    if (v === null) {
      if (k === 'name') throw new OpError('a room keeps its name; give another or use room.rename', k);
      const key = k === 'material' ? 'floor' : k;
      if (room[key] !== undefined) doc.remove([...path, key]);
      changed[k] = null;
      continue;
    }
    if (k === 'ha') { setHa(doc, path, v); changed[k] = v; continue; }
    if (k === 'counts_as') {                             // in the area totals (#882)
      if (!['living', 'secondary', 'none'].includes(v as string)) throw new OpError('counts_as is living, secondary or none (or null: worked out)', k);
      doc.set([...path, k], v);
      changed[k] = v;
      continue;
    }
    if (k === 'buildup') {                               // its own floor build-up (#37), over the floor's
      const b = buildupRaw(v, 'buildup', (m) => { throw new OpError(m, k); });
      doc.set([...path, k], b);
      changed[k] = b;
      continue;
    }
    if (typeof v !== 'string' || !v.trim() || v.length > 80) throw new OpError(`${k} is text of 1 to 80 characters (or null to remove it)`, k);
    doc.set([...path, k === 'material' ? 'floor' : k], v.trim());
    changed[k] = v.trim();
  }
  return { id: t.key, ...changed };
}
