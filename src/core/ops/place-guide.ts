// Placing a queued Home Assistant device (#367, core/placement-guide.ts) at a point: the ordinary edit commands that
// add it with its HA binding (lamp.add, device.add, sensor.add) or bind it to what is there (a door's contact,
// a room's temperature). One batch of commands is one undoable step in the editor and one `edit` in the CLI.
// Pure: reads the raw house, writes nothing.
import type { P2 } from '../spec.ts';
import type { GuideEntry } from '../placement-guide.ts';
import { DEVICE_KINDS, LINE_LAMPS, OpError, POINT_LAMPS } from '../edit-ops.ts';
import { panelsCommand } from '../energy-places.ts';
import { suggestLooks, type Look } from '../device-looks.ts';
import { uidKey, uids } from '../normalize.ts';
import { lampPairs, surfaceUnder } from './rest.ts';
import { roomAt } from '../../ha/match.ts';

export interface PlaceTarget {
  /** Plan point, metres. */
  at: P2;
  /** Floor id, or 'site' for the garden; default: the suggested room's floor, else the first floor. */
  floor?: string;
  /** How it is to look (core/device-looks.ts); default: the best suggestion for the device. */
  look?: Look;
  /** The other end of a strip or a string of lights (default: a metre across `at`). */
  to?: P2;
  /** A look that hangs on a wall goes to the nearest one within this (metres); default 0: exactly at `at`. */
  reach?: number;
}
/** Where the placed thing stands: what the editor's ghost draws. */
export interface PlacedBox { at: P2; rot: number; size: [number, number, number]; z: number; to?: P2; /** The name of what it stands on. */ on?: string }
export interface Placement {
  box?: PlacedBox;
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
  constructor(message: string, field: string, readonly reason: 'floor' | 'no-room' | 'no-door' | 'window' | 'has-contact' | 'has-temperature' | 'has-humidity' | 'no-roof') { super(message, field); }
}

/** How far a click may be from a door for its contact (metres). */
export const DOOR_REACH = 1.2;

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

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

  const look = target.look ?? suggestLooks(entry)[0];
  if (look) return { ...base, ...placeLook(raw, f, floor, entry, look, p as P2, target) };

  switch (entry.kind) {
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
    case 'panels': {
      const c = panelsCommand(raw, entry.entity, p as P2);
      if (!c) throw new PlaceError('the house has no sloping roof for solar panels', 'at', 'no-roof');
      return { ...base, commands: [c] };
    }
    default:
      return { ...base, commands: [{ op: 'device.add', floor, kind: entry.kind, at: p, entity: entry.entity, name: entry.name }] };
  }
}

const wrap = (deg: number) => r3(((deg % 360) + 360) % 360);
const side = (x: number, y: number) => (Math.abs(x) >= Math.abs(y) ? (x > 0 ? 'e' : 'w') : y > 0 ? 'n' : 's');

/** The wall face nearest a point, on the point's side of it, and the way the face looks. */
function wallFace(raw: any, floor: any, p: P2, reach: number): { at: P2; n: P2 } | null {
  let best: { at: P2; n: P2; d: number } | null = null;
  for (const w of floor?.walls ?? []) {
    const from = Array.isArray(w) ? w.slice(0, 2) : w?.from, to = Array.isArray(w) ? w.slice(2, 4) : w?.to;
    if (!Array.isArray(from) || !Array.isArray(to)) continue;
    const [x0, y0, x1, y1] = [+from[0]!, +from[1]!, +to[0]!, +to[1]!], len = Math.hypot(x1 - x0, y1 - y0);
    if (!(len > 0.05)) continue;
    const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
    const along = Math.min(len, Math.max(0, (p[0] - x0) * ux + (p[1] - y0) * uy));
    const cx = x0 + ux * along, cy = y0 + uy * along, d = Math.hypot(p[0] - cx, p[1] - cy);
    if (d > reach || (best && d >= best.d)) continue;
    const s = (p[0] - x0) * -uy + (p[1] - y0) * ux >= 0 ? 1 : -1, n: P2 = [-uy * s, ux * s];
    const outer = w.outer === true, half = (Number(w.thickness ?? (outer ? raw?.defaults?.outer_wall ?? 0.3 : raw?.defaults?.wall ?? 0.12)) || 0.12) / 2;
    best = { at: [cx + n[0] * half, cy + n[1] * half], n, d };
  }
  return best;
}

const roomHeight = (raw: any, f: any) => Number(f?.height ?? raw?.defaults?.height ?? 2.5) || 2.5;
/** A look's base above the floor, and the height its command writes (none for the floor or the lamp kind's own). */
function baseOf(raw: any, f: any, look: Look): number {
  return look.ceiling && f ? Math.max(0, r3(roomHeight(raw, f) - look.size[2])) : look.z ?? 0;
}

/** The commands for a device drawn as `look`: a lamp of a kind, a device, or (a light drawn as a model) the model
 *  with a light in it. */
function placeLook(raw: any, f: any, floor: string, entry: GuideEntry, look: Look, p: P2, target: PlaceTarget): { commands: Record<string, unknown>[]; box: PlacedBox } {
  const light = !!look.lamp || entry.kind === 'lamp';
  if (light && !f) throw new PlaceError('a lamp goes on a floor, not in the garden', 'floor', 'floor');
  const named = { entity: entry.entity, name: entry.name };
  const face = look.wall && f && target.reach ? wallFace(raw, f, p, target.reach) : null;
  const under = (q: P2) => (look.rest && f ? surfaceUnder(raw, f, q) : null);
  if (look.lamp) {
    const line = LINE_LAMPS.includes(look.lamp);
    const at: P2 = face ? [r3(face.at[0]), r3(face.at[1])] : p;
    const to: P2 | undefined = line ? (target.to ? [r3(target.to[0]), r3(target.to[1])] : [r3(at[0] + 0.5), at[1]]) : undefined;
    const on = under(at), z = on?.top ?? baseOf(raw, f, look);
    const from: P2 = line && !target.to ? [r3(at[0] - 0.5), at[1]] : at;
    const where = to ? { points: [from, to] } : POINT_LAMPS.includes(look.lamp) ? { points: [at] } : { at };
    return {
      commands: [{ op: 'lamp.add', floor, kind: look.lamp, ...where, ...(on ? { z } : {}), ...(face ? { out: side(...face.n) } : {}), ...named, ...(look.lamp === 'strip' && entry.segments ? { segments: entry.segments } : {}) }],
      box: { at: from, rot: face ? wrap(Math.atan2(-face.n[0], face.n[1]) * 180 / Math.PI) : 0, size: look.size, z, ...(to ? { to } : {}), ...(on ? { on: on.name } : {}) },
    };
  }
  const at: P2 = face ? [r3(face.at[0] + face.n[0] * look.size[1] / 2), r3(face.at[1] + face.n[1] * look.size[1] / 2)] : p;
  const rot = face ? wrap(Math.atan2(-face.n[0], face.n[1]) * 180 / Math.PI) : 0;
  const on = under(at), z = on?.top ?? baseOf(raw, f, look);
  const shape = { type: look.type ?? 'box', ...(look.model ? { model: look.model } : {}), at, ...(rot ? { rot } : {}), ...(look.sized ? { size: look.size } : {}), ...(z ? { z } : {}) };
  const box = { at, rot, size: look.size, z, ...(on ? { on: on.name } : {}) };
  if (light) {
    // the model is the fitting (tapped, it is the light) and a light without a fitting of its own shines in it
    return {
      box,
      commands: [
        { op: 'item.add', floor, ...shape, name: entry.name, ...(entry.entity.startsWith('light.') ? { lamp: entry.entity } : {}) },
        { op: 'lamp.add', floor, mesh: false, points: [[...at, r3(z + look.size[2] * 0.75)]], ...named },
      ],
    };
  }
  const kind = look.kind ?? ((DEVICE_KINDS as readonly string[]).includes(entry.kind) ? entry.kind : 'meter');
  const keys = Object.fromEntries((look.keys ?? []).flatMap((k) => (entry.keys?.[k] ? [[k, entry.keys[k]]] : [])));
  const tags = look.keys?.includes('tags') && entry.tags ? { tags: entry.tags } : {};
  return { box, commands: [{ op: 'device.add', floor, kind, ...shape, ...named, ...keys, ...tags }] };
}

/** The command that draws a placed lamp or device as `look`, where it stands and with its entity. */
export function changeLookCommand(raw: any, floor: any, id: string, list: 'lamps' | 'devices', item: any, look: Look): Record<string, unknown> {
  if (list === 'lamps') {
    const at = item.at ?? item.points?.[0];
    const line = LINE_LAMPS.includes(look.lamp!);
    const face = look.wall && !item.out && Array.isArray(at) ? wallFace(raw, floor, [+at[0], +at[1]], 6) : null;
    const on = look.rest && Array.isArray(at) ? surfaceUnder(raw, floor, [+at[0], +at[1]], new Set([id])) : null;
    return { op: 'lamp.set', id, kind: look.lamp, z: on?.top ?? null,
      ...(line && !(item.points?.length >= 2) && Array.isArray(at) ? { points: [[r3(at[0] - 0.5), at[1]], [r3(at[0] + 0.5), at[1]]] } : {}),
      ...(face ? { out: side(...face.n) } : {}) };
  }
  const on = look.rest && Array.isArray(item.at) ? surfaceUnder(raw, floor, [+item.at[0], +item.at[1]], new Set([id])) : null;
  const z = on?.top ?? baseOf(raw, floor, look);
  return { op: 'device.set', id, kind: look.kind ?? item.kind, type: look.type ?? 'box', model: look.model ?? null,
    size: look.sized ? look.size : null, z: z || null };
}

/** The commands that draw a lamp as `look` (#493): a kind, a library model or a piece of one's own, from any of them to
 *  any other. The light's entry stays, and with it the entity, the brightness and the colour; only what is seen is
 *  put in, taken out or swapped. `at`: which command's id is the thing to select afterwards. */
export function changeLampLook(raw: any, floor: any, id: string, look: Look): { commands: Record<string, unknown>[]; at: number } {
  const pair = lampPairs(raw).get(id);
  const lampId = pair?.lampId ?? id, i = (floor.lamps ?? []).findIndex((_: any, n: number) => uids(raw).get(uidKey(String(floor.id), 'lamps', n)) === lampId);
  const item = floor.lamps?.[i];
  if (!item) throw new OpError(`there is no lamp '${id}'`, 'id');
  const gone = pair ? [{ op: 'item.delete', id: pair.itemId, drop_refs: true }] : [];
  if (look.lamp) {
    const { points: _, ...bare } = item, q = item.points?.[0];
    const from = pair ? { ...bare, at: [q[0], q[1]] } : item;
    const cmd = changeLookCommand(raw, floor, lampId, 'lamps', from, look);
    // a table lamp's place under itself is no surface to stand on
    return { commands: [...gone, { ...cmd, ...(item.mesh === false ? { mesh: null, ...(cmd.points || !POINT_LAMPS.includes(look.lamp) ? {} : { points: [[q[0], q[1]]] }) } : {}) }], at: gone.length };
  }
  const ends: number[][] = item.points ?? [item.at], mid = [0, 1].map((k) => r3(ends.reduce((sum, e) => sum + Number(e[k]), 0) / ends.length)) as P2;
  const entry = { kind: 'lamp', entity: String(item.entity ?? ''), name: item.name } as GuideEntry;
  const [fitting, light] = placeLook(raw, floor, String(floor.id), entry, look, mid, { at: mid, reach: look.wall ? 2.5 : 0 }).commands as [Record<string, unknown>, Record<string, any>];
  const name = fitting.name ?? item.name ?? pair?.item.name;
  if (!item.name && !item.entity) light.name = name ?? 'Lamp';                   // what ties the two together
  return {
    commands: [...gone, { ...fitting, name: name ?? (item.entity ? undefined : 'Lamp'), ...(pair?.item.rot && fitting.rot === undefined ? { rot: pair.item.rot } : {}) },
      { op: 'lamp.set', id: lampId, mesh: false, points: light.points, ...(light.name && !item.name ? { name: light.name } : {}) }]
      .map((c) => Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined))),
    at: gone.length,
  };
}

/** Something already drawn that a queued device can be bound to instead of placing a new thing. */
export interface LinkTarget {
  /** The thing's uid. */
  id: string;
  floor: string; room: string | null; roomName: string | null;
  name: string;
  command: Record<string, unknown>;
}

/** The lamps, devices and furniture without an entity that could be this device, the suggested room's first. */
export function linkTargets(raw: any, entry: GuideEntry): LinkTarget[] {
  const looks = suggestLooks(entry);
  if (!looks.length) return [];
  const light = entry.kind === 'lamp';
  const lamps = light || looks[0]!.lamp !== undefined;
  const best = looks[0]!;
  // furniture that is drawn as one of the suggested things (a plain box says nothing about what it is)
  const shapes = looks.filter((l) => !l.lamp && (l.model || (l.type !== 'box' && l.type !== 'cylinder')));
  const drawnAs = (i: any) => shapes.some((l) => (l.model ? i.model === l.model : i.type === l.type && !i.model))
    || (entry.kind === 'screen' && i.type === 'tv') || (entry.kind === 'speaker' && i.type === 'speaker');
  const kind = (DEVICE_KINDS as readonly string[]).includes(entry.kind) ? entry.kind : best.kind;
  const ids = uids(raw);
  const out: LinkTarget[] = [];
  for (const f of raw?.floors ?? []) {
    const floor = String(f?.id);
    const add = (list: string, i: number, item: any, command: (id: string) => Record<string, unknown>) => {
      const id = ids.get(uidKey(floor, list, i));
      if (!id) return;
      const room = roomAt(f, item.at ?? item.points?.[0]);
      out.push({ id, floor, room: room ? String(room.key) : null, roomName: room ? String(room.name ?? room.key) : null,
        name: String(item.name ?? item.kind ?? item.type ?? id), command: command(id) });
    };
    if (lamps) (f?.lamps ?? []).forEach((x: any, i: number) => {
      if (x && !x.entity && x.mesh !== false) add('lamps', i, x, (id) => ({ op: 'lamp.set', id, entity: entry.entity }));
    });
    if (light) continue;
    (f?.devices ?? []).forEach((x: any, i: number) => {
      if (x && !x.entity && x.kind === kind) add('devices', i, x, (id) => ({ op: 'device.set', id, entity: entry.entity }));
    });
    (f?.furniture ?? []).forEach((x: any, i: number) => {
      if (x && !x.entity && !x.lamp && drawnAs(x)) add('furniture', i, x, (id) => ({ op: 'item.set', id, entity: entry.entity, ...(kind ? { kind } : {}) }));
    });
  }
  const here = (t: LinkTarget) => (t.floor === entry.suggest?.floor ? (t.room === entry.suggest?.room ? 0 : 1) : 2);
  return out.sort((a, b) => here(a) - here(b));
}
