// What the live layers of #970 (air quality, security, water, occupancy) say, before anything is drawn. Each layer has
// one pure function from the states to a LivePicture (air-quality.ts, security.ts, water.ts, occupancy.ts);
// live-layers.ts draws any of them the same way. No three.js and no DOM here, so tests read the pictures directly.
//
// The rules are those of layers.ts: only a sensor's own reading, where that sensor is; nothing spread between rooms;
// unit and time always; unavailable, unknown and old readings said as such and never coloured. A colour never stands
// alone: every tone has a sign, and the words say the same.

import type { FreshnessOptions, ReadState, States } from './layers.ts';
import type { TwinLayer } from './contract.ts';

/** good: as it should be; raised: worth a look; poor: act; active: something runs or is in use; none: nothing to judge. */
export type Tone = 'good' | 'raised' | 'poor' | 'active' | 'none';
/** The sign and the colour of each tone. White text on every one of the colours has a contrast of at least 4.5. */
export const TONES: Record<Tone, { sign: string; color: string }> = {
  good: { sign: '✓', color: '#1f7a3d' },
  raised: { sign: '▲', color: '#9a5a00' },
  poor: { sign: '✕', color: '#c0262d' },
  active: { sign: '●', color: '#1a62b8' },
  none: { sign: '–', color: '#55595f' },
};
const RANK: Tone[] = ['none', 'good', 'active', 'raised', 'poor'];
export const worse = (a: Tone, b: Tone): Tone => (RANK.indexOf(b) > RANK.indexOf(a) ? b : a);

/** Words of the viewer: t(text, vars) looks them up, num writes a number, ago says '5 min ago' of an ISO time. */
export interface Words { t(text: string, vars?: Record<string, unknown>): string; num(v: number, decimals?: number): string; ago(iso: string | null): string }

/** A label in the house: on a thing (`entity`: where that stands) or in a room. */
export interface LiveTag { key: string; entity?: string; room?: string; floor?: string; tone: Tone; sign?: string; title: string; text?: string; small?: string }
export interface LiveRow { tone: Tone; sign?: string; text: string; small?: string }
export interface LivePicture {
  tags: LiveTag[];
  /** Rooms whose floor is coloured. */
  tints: { room: string; floor: string; tone: Tone }[];
  /** What the colours mean, then what has no place in the house (a valve or a meter that stands nowhere). */
  legend: LiveRow[];
  notes: string[];
  /** The frame round the house: the alarm. Dashed: on its way from one state to another, or not known. */
  frame?: { tone: Tone; dashed: boolean };
}

export interface LiveRoom { key: string; floor: string; label: string; area?: string | null; humidity?: string | null; co2?: string | null; pm25?: string | null; voc?: string | null }
export interface LiveOpening { key: string; name: string; kind: 'door' | 'window' | 'garage'; contact?: string; lock?: string }
/** What the house binds, as far as these layers read it. */
export interface LiveHouse {
  rooms: LiveRoom[];
  openings: LiveOpening[];
  motion: { entity: string; room: string; floor: string }[];
  leaks: string[];
  taps: string[];
  /** Every entity that stands somewhere in the house. */
  placed: readonly string[];
  alarm: string | null;
  water: { valve: string | null; flow: string | null };
}
export type Registry = { entities?: Record<string, any>; devices?: Record<string, any>; areas?: Record<string, any> };
export interface LiveInput { house: LiveHouse; states: States; registry: Registry; fresh: FreshnessOptions; words: Words }
export type LiveLayerId = Extract<TwinLayer, 'air_quality' | 'security' | 'water' | 'occupancy'>;
export interface LiveLayer {
  /** The house (and Home Assistant) has something for this layer. */
  has(i: Pick<LiveInput, 'house' | 'states' | 'registry'>): boolean;
  read(i: LiveInput): LivePicture;
}

type Row = Record<string, any>;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const entity = (v: unknown): string | null => (typeof v === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(v) ? v : null);

/** The house from its twin.json. `placed`: the entities the viewer knows a place of. */
export function liveHouse(twin: Row, placed: readonly string[] = []): LiveHouse {
  const elements = rows(twin.elements), openings = new Map<string, LiveOpening>();
  const named = (e: string, object: unknown) => str(elements.find((x) => x.entity === e && x.name)?.name) || str(object).replace(/_/g, ' ').replace(/^(Door|Dörr|Window|Fönster) /, '') || e;
  for (const d of rows(twin.devices)) {
    const e = entity(d.entity);
    if (!e || !['door', 'window', 'slide', 'lift'].includes(d.kind) || openings.has(e)) continue;      // both leaves of a double door are one
    openings.set(e, { key: e, name: named(e, d.object), kind: d.kind === 'window' ? 'window' : d.kind === 'lift' ? 'garage' : 'door', contact: e });
  }
  for (const c of rows(twin.contacts)) {                    // a window in a wall: its name is that of the window it is in
    const e = entity(c.entity), p = Array.isArray(c.point) ? c.point.map(Number) : [];
    if (!e || openings.has(e)) continue;
    const inside = elements.find((x) => x.kind === 'window' && x.floor === c.floor && Array.isArray(x.box) && p[0]! >= x.box[0] - 0.05 && p[0]! <= x.box[3] + 0.05 && p[1]! >= x.box[1] - 0.05 && p[1]! <= x.box[4] + 0.05 && p[2]! >= x.box[2] && p[2]! <= x.box[5] + 0.05);
    openings.set(e, { key: e, name: str(inside?.name) || e, kind: 'window', contact: e });
  }
  for (const l of rows(twin.locks)) {
    const e = entity(l.entity), contact = entity(l.contact);
    if (!e) continue;
    const door = contact ? openings.get(contact) : undefined;
    if (door && !door.lock) door.lock = e;
    else openings.set(`${e}@${str(l.element)}`, { key: e, name: str(l.name) || e, kind: 'door', lock: e });
  }
  const water = twin.water && typeof twin.water === 'object' ? twin.water as Row : {};
  return {
    rooms: rows(twin.rooms).map((r) => ({ key: str(r.key), floor: str(r.floor), label: str(r.label) || str(r.key), area: r.area ?? null, humidity: entity(r.humidity), co2: entity(r.co2), pm25: entity(r.pm25), voc: entity(r.voc) })),
    openings: [...openings.values()],
    motion: rows(twin.motion).filter((m) => entity(m.entity)).map((m) => ({ entity: m.entity, room: str(m.room), floor: str(m.floor) })),
    leaks: [...new Set(rows(twin.leaks).map((l) => entity(l.entity)).filter((e): e is string => !!e))],
    taps: [...new Set(rows(twin.devices).filter((d) => d.kind === 'water').map((d) => entity(d.entity)).filter((e): e is string => !!e))],
    placed,
    alarm: entity(twin.alarm),
    water: { valve: entity(water.valve), flow: entity(water.flow) },
  };
}

export const numberOf = (raw: ReadState | undefined): number | null => {
  const s = raw?.state, n = typeof s === 'number' ? s : typeof s === 'string' && s.trim() !== '' ? Number(s) : NaN;
  return Number.isFinite(n) ? n : null;
};
export const unitOf = (raw: ReadState | undefined): string => { const u = raw?.attributes?.unit_of_measurement; return typeof u === 'string' ? u.trim() : ''; };
export const classOf = (raw: ReadState | undefined): string => str(raw?.attributes?.device_class);
export const nameOf = (e: string, raw: ReadState | undefined): string => str(raw?.attributes?.friendly_name) || e;
/** When something came to be as it is; an on/off thing is heard of only when it changes. */
export const since = (raw: ReadState | undefined): string | null => (typeof raw?.last_changed === 'string' && Number.isFinite(Date.parse(raw.last_changed)) ? raw.last_changed : null);
export const joined = (...parts: (string | null | undefined | false)[]): string => parts.filter(Boolean).join(' · ');
