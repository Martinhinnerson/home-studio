// The room somebody is in (#967), for a phone, watch or tag followed by Bluetooth: `people: [{entity: person.anna, where:
// sensor.anna_phone_area}]` in the house file. The sensor says a room's or a Home Assistant area's name (Bermuda, ESPresense);
// that is all it knows, so the badge stands in the middle of the room and nothing finer is said. The file holds the names of
// the sensors, never where anybody is or was.
import { roomGeometry } from '../geom/room-geometry.ts';
import { houseRadars, type TwinRadar } from './radar.ts';
import type { House, P2 } from './spec.ts';

const PERSON = /^(person|device_tracker)\.[a-z0-9_]+$/, SENSOR = /^(sensor|device_tracker|input_text|input_select|select)\.[a-z0-9_]+$/;
export const MAX_PEOPLE = 20;
/** A room not told of again for this long is not where somebody is known to be (they may sleep in it all night). */
export const WHERE_STALE_MS = 12 * 3600e3;

/** `entity`: who (a person, or a phone or tag without one); `where`: the sensor that says the room. */
export interface Followed { entity?: string; where: string }

/** What is wrong with a whole `people:`, or null. */
export function peopleProblem(v: unknown): string | null {
  if (!Array.isArray(v)) return 'people is a list of {entity: person.…, where: sensor.…}';
  if (v.length > MAX_PEOPLE) return `people has ${v.length} entries, at most ${MAX_PEOPLE}`;
  const seen = new Set<string>();
  for (const [i, p] of v.entries()) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) return `people[${i}] is {entity: person.…, where: sensor.…}`;
    const other = Object.keys(p).find((k) => k !== 'entity' && k !== 'where');
    if (other) return `people[${i}] has no key '${other}' (entity, where)`;
    if (typeof p.where !== 'string' || !SENSOR.test(p.where)) return `people[${i}] needs where, the sensor that says which room, like sensor.anna_phone_area`;
    if (p.entity !== undefined && (typeof p.entity !== 'string' || !PERSON.test(p.entity))) return `people[${i}].entity is a person or a device_tracker, like person.anna`;
    const id = p.entity ?? p.where;
    if (seen.has(id)) return `people names ${id} twice`;
    seen.add(id);
  }
  return null;
}
/** `people:` as it is used; what cannot be used is left out. */
export const peopleOf = (v: unknown): Followed[] => (Array.isArray(v) ? v : []).filter((p) => !peopleProblem([p])).slice(0, MAX_PEOPLE).map((p) => ({ ...(p.entity ? { entity: p.entity } : {}), where: p.where }));

/** A room somebody can be in; `at`: its middle, in the floor's own metres. */
export interface PlaceRoom { key: string; floor: string; name: string; area?: string; at: P2 }

const LETTERS: Record<string, string> = { ø: 'o', æ: 'ae', ß: 'ss', ð: 'd', þ: 'th', ł: 'l' };      // as Home Assistant writes them in an area's id
const plain = (s: string) => s.toLowerCase().replace(/[øæßðþł]/g, (c) => LETTERS[c]!).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '');
const NOWHERE = new Set(['', 'unknown', 'unavailable', 'none', 'not_home', 'away', 'home', 'null']);

/** The room a state names: by the room's own name or key, else by its Home Assistant area (`areas`: what each is called).
 *  Null for a room the house does not have, and for a name that two rooms share: which of them is not known. */
export function roomNamed(state: unknown, rooms: readonly PlaceRoom[], areas: Readonly<Record<string, { name?: string | null } | undefined>> = {}): PlaceRoom | null {
  const want = typeof state === 'string' ? plain(state) : '';
  if (NOWHERE.has(want)) return null;
  const one = (test: (r: PlaceRoom) => boolean): PlaceRoom | null | undefined => { const hit = rooms.filter(test); return hit.length === 1 ? hit[0]! : hit.length ? null : undefined; };
  const inArea = (r: PlaceRoom) => !!r.area && (plain(r.area) === want || plain(String(areas[r.area]?.name ?? '')) === want);
  // several rooms of one area: the one that is called so
  const hit = one((r) => inArea(r) && (plain(r.name) === want || plain(r.key) === want)) ?? one(inArea);
  if (hit !== undefined && hit !== null) return hit;
  if (rooms.some(inArea)) return null;
  const named = one((r) => plain(r.name) === want);
  return (named !== undefined ? named : one((r) => plain(r.key) === want)) ?? null;
}

/** twin.json `people`: the sensors that say where somebody is, and the rooms they can name. Never where anybody is. */
export interface TwinPeople { radars?: TwinRadar[]; who?: Followed[]; rooms?: PlaceRoom[] }

const r2 = (v: number) => Math.round(v * 100) / 100 + 0;
/** Null for a house without any of it, which then has no such key. */
export function twinPeople(house: House): TwinPeople | null {
  const radars = houseRadars(house), who = peopleOf(house.people);
  if (!radars.length && !who.length) return null;
  const rooms = who.length ? house.floors.flatMap((f) => f.rooms.flatMap((r): PlaceRoom[] => {
    try { const [x, y] = roomGeometry(r).label; return [{ key: r.key, floor: f.id, name: r.name, ...(r.area ? { area: r.area } : {}), at: [r2(x), r2(y)] }]; } catch { return []; }
  })) : [];
  return { ...(radars.length ? { radars } : {}), ...(who.length ? { who, rooms } : {}) };
}
