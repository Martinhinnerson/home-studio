// Placing a queued Home Assistant device (#367, core/placement-guide.ts) at a point: the ordinary edit commands that
// add it with its HA binding (lamp.add, device.add, sensor.add) or bind it to what is there (a door's contact,
// a room's temperature). One batch of commands is one undoable step in the editor and one `edit` in the CLI.
// Pure: reads the raw house, writes nothing.
import type { P2 } from '../spec.ts';
import type { GuideEntry } from '../placement-guide.ts';
import { OpError } from '../edit-ops.ts';
import { roomAt } from '../../ha/match.ts';

export interface PlaceTarget {
  /** Plan point, metres. */
  at: P2;
  /** Floor id, or 'site' for the garden; default: the suggested room's floor, else the first floor. */
  floor?: string;
}
export interface Placement {
  /** Apply these as one batch (the editor's command list, or `edit`). */
  commands: Record<string, unknown>[];
  floor: string;
  /** The room under the point, when there is one. */
  room: string | null;
  /** The bound entity. */
  entity: string;
}

/** Why a device cannot go there; the message is for the CLI, `reason` for the editor's own words. */
export class PlaceError extends OpError {
  constructor(message: string, field: string, readonly reason: 'floor' | 'no-room' | 'no-door' | 'window' | 'has-contact' | 'has-temperature' | 'has-humidity') { super(message, field); }
}

/** How far a click may be from a door for its contact (metres). */
export const DOOR_REACH = 1.2;

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** The lamp kind a light's name suggests (point lamps get the point as their only point). */
function lampKind(name: string): string {
  const n = name.toLowerCase();
  if (/spot/.test(n)) return 'spots';
  if (/pendant|pendel/.test(n)) return 'pendant';
  if (/floor lamp|golvlampa|standing/.test(n)) return 'floor';
  if (/table|bordslampa|desk/.test(n)) return 'table';
  if (/wall|vägg|sconce/.test(n)) return 'wall';
  return 'ceiling';
}

/** The nearest door opening of a floor to a point, with its distance. */
function nearestDoor(floor: any, at: P2): { src: string; d: number; type: string; entity: unknown } | null {
  let best: { src: string; d: number; type: string; entity: unknown } | null = null;
  (floor?.walls ?? []).forEach((w: any, wi: number) => {
    if (!Array.isArray(w?.from) || !Array.isArray(w?.to)) return;
    const [x0, y0] = w.from, [x1, y1] = w.to, len = Math.hypot(x1 - x0, y1 - y0) || 1;
    (Array.isArray(w.openings) ? w.openings : []).forEach((o: any, j: number) => {
      const type = String(o?.type ?? 'window'), width = +(o?.width ?? (type === 'door' ? 0.9 : 1.2)), mid = +(o?.offset ?? 0) + width / 2;
      const m = [x0 + (x1 - x0) / len * mid, y0 + (y1 - y0) / len * mid];
      const d = Math.hypot(at[0] - m[0], at[1] - m[1]);
      if (!best || d < best.d) best = { src: `${floor.id}.walls[${wi}].openings[${j}]`, d, type, entity: o?.door?.entity ?? o?.entity };
    });
  });
  return best;
}

/** The commands that put `entry` at `target`. Throws OpError when it cannot go there (no room, no door near). */
export function placeCommands(raw: any, entry: GuideEntry, target: PlaceTarget): Placement {
  const at = target.at;
  if (!Array.isArray(at) || at.length !== 2 || !at.every(Number.isFinite)) throw new OpError('at is [x, y] in metres', 'at');
  const floors: any[] = raw?.floors ?? [];
  const floor = target.floor ?? entry.suggest?.floor ?? (floors[0] ? String(floors[0].id) : undefined);
  if (!floor) throw new OpError('the house has no floor to place on', 'floor');
  const site = floor === 'site';
  const f = site ? null : floors.find((x) => String(x?.id) === floor);
  if (!site && !f) throw new OpError(`there is no floor '${floor}'`, 'floor');
  const room = f ? roomAt(f, at) : null;
  const roomKey = room ? String(room.key) : null;
  const p = [r3(at[0]), r3(at[1])];
  const base = { floor, room: roomKey, entity: entry.entity };
  const onFloor = (what: string) => { if (site) throw new PlaceError(`a ${what} goes on a floor, not in the garden`, 'floor', 'floor'); };

  switch (entry.kind) {
    case 'lamp': {
      onFloor('lamp');
      const kind = lampKind(entry.name);
      return { ...base, commands: [{ op: 'lamp.add', floor, kind, ...(kind === 'spots' ? { points: [p] } : { at: p }), entity: entry.entity, name: entry.name }] };
    }
    case 'motion': case 'leak': case 'power': {
      onFloor(entry.label);
      if (entry.kind === 'motion' && !roomKey) throw new PlaceError(`no room at ${p.join(', ')}: a motion sensor belongs to a room`, 'at', 'no-room');
      return { ...base, commands: [{ op: 'sensor.add', floor, kind: entry.kind, at: p, entity: entry.entity, ...(entry.kind === 'power' ? { label: entry.name } : {}) }] };
    }
    case 'contact': {
      onFloor('door contact');
      const door = nearestDoor(f, at);
      if (!door || door.d > DOOR_REACH) throw new PlaceError(`no door within ${DOOR_REACH} m of ${p.join(', ')}: click on the door the contact is on`, 'at', 'no-door');
      if (door.type !== 'door') throw new PlaceError(`the nearest opening (${door.src}) is a ${door.type}: a window's contact is written in the file by hand (entity: on the opening) for now`, 'at', 'window');
      if (door.entity) throw new PlaceError(`${door.src} already has a contact (${door.entity})`, 'at', 'has-contact');
      return { ...base, commands: [{ op: 'opening.set', opening: door.src, door: { entity: entry.entity } }] };
    }
    case 'room-climate': {
      onFloor('room sensor');
      if (!room) throw new PlaceError(`no room at ${p.join(', ')}: a temperature sensor is the room's`, 'at', 'no-room');
      const temp = entry.entity !== entry.humidity ? entry.entity : null, hum = entry.humidity ?? null;
      const fields: Record<string, string> = {};
      if (temp) { if (room.temperature) throw new PlaceError(`room ${roomKey} already reads its temperature from ${room.temperature}`, 'at', 'has-temperature'); fields.temperature = temp; }
      if (hum && !room.humidity) fields.humidity = hum;
      if (!Object.keys(fields).length) throw new PlaceError(`room ${roomKey} already reads its humidity from ${room.humidity}`, 'at', 'has-humidity');
      return { ...base, commands: [{ op: 'room.set', room: roomKey, floor, ...fields }] };
    }
    default:
      return { ...base, commands: [{ op: 'device.add', floor, kind: entry.kind, at: p, entity: entry.entity, name: entry.name }] };
  }
}
