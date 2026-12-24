// Shared device capability catalogue (roadmap E3, task #241): per device kind, which HA entities it covers, how a
// raw HA state maps to a normalised visual state, which actions are allowed and what to show when a viewer can't
// draw it. Plain data and pure functions with no DOM, three.js or fetch, so the HA card can vendor this file.
// The only import is CONTROL_SERVICES, the single source of registered actions (src/ha/client.ts): actions are
// linked to it, never copied.
//
// Kinds so far: light, contact, cover, climate. Still to come (tracked in task #241): lock, garage door, appliance,
// vacuum, charger, solar, irrigation, leak, presence.

import { CONTROL_SERVICES } from '../ha/client.ts';

export type RawState = { state?: unknown; attributes?: Record<string, any> | null; last_updated?: string | null } | null | undefined;

/** ok: a usable state. unavailable / unknown: HA says so, or the entity is missing. stale: the data is old. */
export type Freshness = 'ok' | 'unavailable' | 'unknown' | 'stale';

export interface VisualState {
  kind: DeviceKind;
  /** What to draw, in the kind's own vocabulary (see `visuals`). 'unknown' whenever freshness is not 'ok'. */
  visual: string;
  /** 0..1 strength (light brightness, how open, how active). The `unknownLevel` of the kind when not usable. */
  level: number;
  freshness: Freshness;
  /** 0 closed .. 1 level slats, covers with a tilt only. */
  tilt?: number;
  /** rgb 0..1, lights only. */
  color?: [number, number, number];
  /** Measured temperature in the entity's own unit, climate only. */
  temperature?: number;
}

export interface NormaliseOptions {
  /** The live connection is stale or disconnected: the last states are shown, marked as such. */
  connectionStale?: boolean;
  /** With `now`: a state whose last_updated is older than this is stale. Off by default (many entities are quiet). */
  staleAfterMs?: number;
  now?: number;
}

export interface Capability {
  kind: DeviceKind;
  /** HA domains covered; `deviceClasses` narrows a domain (absent: every device_class, or none). */
  domains: readonly string[];
  deviceClasses?: Record<string, readonly string[]>;
  /** The visual vocabulary. */
  visuals: readonly string[];
  /** Level shown when the state is not usable. The viewer treats it as inactive; stale keeps the last state. */
  unknownLevel: number;
  /** Services this kind wants to offer, each `domain.service`. Only those registered in CONTROL_SERVICES are allowed. */
  wantedActions: readonly string[];
  /** What a viewer that cannot draw this kind shows: a badge icon, label and whether to list it as a text row. */
  fallback: { icon: string; badge: 'state-text' | 'none'; hint: string };
  /** Pure: the usable (ok) state to a visual. */
  read(state: string, attrs: Record<string, any>): Omit<VisualState, 'kind' | 'freshness'>;
}

export type DeviceKind = 'light' | 'contact' | 'cover' | 'climate';

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const num = (v: unknown) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return Number.isFinite(n) ? n : undefined; };

/** Colour temperature to rgb 0..1 (Tanner Helland's approximation). */
export function kelvinToRgb(k: number): [number, number, number] {
  const t = Math.min(40000, Math.max(1000, k)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [r, g, b].map((v) => clamp01(v / 255)) as [number, number, number];
}

export const CAPABILITIES: Record<DeviceKind, Capability> = {
  light: {
    kind: 'light', domains: ['light'], visuals: ['on', 'off'], unknownLevel: 0,
    wantedActions: ['light.toggle', 'light.turn_on', 'light.turn_off'],
    fallback: { icon: 'mdi:lightbulb', badge: 'state-text', hint: 'Show on/off as text with the entity name' },
    // Same as the viewer's lamps: 'on' lights; brightness 0..255 gives the level, never below 0.12 while on, 1 without it.
    read(state, a) {
      if (state !== 'on') return { visual: 'off', level: 0 };
      const b = num(a.brightness);
      const rgb = Array.isArray(a.rgb_color) && a.rgb_color.length === 3 ? a.rgb_color.map((v: number) => clamp01(Number(v) / 255)) as [number, number, number] : undefined;
      const k = num(a.color_temp_kelvin);
      return { visual: 'on', level: b != null ? Math.max(0.12, clamp01(b / 255)) : 1, color: rgb ?? (k ? kelvinToRgb(k) : undefined) };
    },
  },
  contact: {
    kind: 'contact', domains: ['binary_sensor'], deviceClasses: { binary_sensor: ['door', 'window', 'opening', 'garage_door'] },
    visuals: ['open', 'closed'], unknownLevel: 0, wantedActions: [],
    fallback: { icon: 'mdi:door', badge: 'state-text', hint: 'Show open/closed as text; read-only' },
    // binary_sensor 'on' means open, 'off' closed (the viewer's doors: on = open, anything else closed).
    read: (state) => (state === 'on' ? { visual: 'open', level: 1 } : { visual: 'closed', level: 0 }),
  },
  cover: {
    kind: 'cover', domains: ['cover'], visuals: ['open', 'opening', 'closing', 'closed'], unknownLevel: 0,
    wantedActions: ['cover.open_cover', 'cover.close_cover', 'cover.stop_cover', 'cover.set_cover_position'],
    fallback: { icon: 'mdi:window-shutter', badge: 'state-text', hint: 'Show state and position percent as text' },
    // current_position 0..100 (100 = fully open); without it open = 1, closed = 0. current_tilt_position (100 = level).
    read(state, a) {
      const p = num(a.current_position), t = num(a.current_tilt_position);
      const level = p != null ? clamp01(p / 100) : state === 'closed' ? 0 : 1;
      const tilt = t != null ? { tilt: clamp01(t / 100) } : {};
      if (state === 'opening' || state === 'closing') return { visual: state, level, ...tilt };
      return state === 'closed' || level === 0 ? { visual: 'closed', level: 0, ...tilt } : state === 'open' ? { visual: 'open', level, ...tilt } : { visual: 'unknown', level: 0 };
    },
  },
  climate: {
    kind: 'climate', domains: ['climate'], visuals: ['heating', 'cooling', 'idle', 'off'], unknownLevel: 0,
    wantedActions: ['climate.set_temperature', 'climate.set_hvac_mode'],
    fallback: { icon: 'mdi:thermostat', badge: 'state-text', hint: 'Show current temperature and hvac action as text' },
    // hvac_action drives it (the viewer's heat device glows on 'heating' only); without it the hvac mode (state) decides.
    read(state, a) {
      const temperature = num(a.current_temperature);
      if (state === 'off') return { visual: 'off', level: 0, temperature };
      const act = typeof a.hvac_action === 'string' ? a.hvac_action : '';
      if (act === 'heating') return { visual: 'heating', level: 1, temperature };
      if (act === 'cooling') return { visual: 'cooling', level: 0, temperature };
      return { visual: 'idle', level: 0, temperature };
    },
  },
};

export const DEVICE_KINDS = Object.keys(CAPABILITIES) as DeviceKind[];

/** How a cover is to be drawn: `open` 0 closed .. 1 fully open and, when reported, the slats' `tilt`
 *  (1 level). `known` false: no usable state, so the drawing keeps its resting pose and says so. */
export function coverDrawing(raw: RawState, o: NormaliseOptions = {}): { known: boolean; open?: number; tilt?: number } {
  const v = normalise('cover', raw, o);
  if ((v.freshness !== 'ok' && v.freshness !== 'stale') || v.visual === 'unknown') return { known: false };
  const moving = v.visual === 'opening' || v.visual === 'closing';
  // moving without a reported position: somewhere in between, not at either end
  const open = moving && num(raw?.attributes?.current_position) === undefined ? 0.5 : v.level;
  return { known: true, open, ...(v.tilt !== undefined ? { tilt: v.tilt } : {}) };
}

/** Covers that are a way into the home: shown, never moved from here. */
export const ENTRY_COVERS: readonly string[] = ['garage', 'gate', 'door'];

/** What a tap on a window covering asks for: stop while it moves, else the other end; null (only show details)
 *  when its state is not a usable one, or when it is a garage, gate or door (those are not moved by a tap). */
export function coverTap(raw: RawState): 'open_cover' | 'close_cover' | 'stop_cover' | null {
  if (ENTRY_COVERS.includes(String(raw?.attributes?.device_class ?? ''))) return null;
  const v = normalise('cover', raw);
  if (v.freshness !== 'ok' || v.visual === 'unknown') return null;
  if (v.visual === 'opening' || v.visual === 'closing') return 'stop_cover';
  return v.visual === 'closed' ? 'open_cover' : 'close_cover';
}

/** Which kind covers this entity, or null (not yet in the catalogue: use no fallback beyond a plain state row). */
export function kindOf(entityId: string, attrs?: Record<string, any> | null): DeviceKind | null {
  const domain = entityId.split('.')[0];
  for (const c of Object.values(CAPABILITIES)) {
    if (!c.domains.includes(domain)) continue;
    const classes = c.deviceClasses?.[domain];
    if (classes && !classes.includes(String(attrs?.device_class ?? ''))) continue;
    return c.kind;
  }
  return null;
}

/** The raw HA state to a normalised visual state. A missing entity is 'unknown'; 'unavailable' / 'unknown' are kept
 *  apart; stale (connection, or last_updated too old) keeps the last visual and marks it. */
export function normalise(kind: DeviceKind, raw: RawState, o: NormaliseOptions = {}): VisualState {
  const cap = CAPABILITIES[kind];
  const state = raw && raw.state != null ? String(raw.state) : '';
  const attrs = raw?.attributes ?? {};
  const bad = !raw ? 'unknown' : state === 'unavailable' ? 'unavailable' : state === 'unknown' || state === '' ? 'unknown' : null;
  if (bad) return { kind, visual: 'unknown', level: cap.unknownLevel, freshness: bad };
  const t = raw!.last_updated ? Date.parse(raw!.last_updated) : NaN;
  const old = o.staleAfterMs != null && o.now != null && Number.isFinite(t) && o.now - t > o.staleAfterMs;
  return { kind, ...cap.read(state, attrs), freshness: o.connectionStale || old ? 'stale' : 'ok' };
}

/** The `domain.service` actions this kind may send: wanted by the catalogue AND registered in CONTROL_SERVICES. */
export function allowedActions(kind: DeviceKind, registry: Record<string, Record<string, readonly string[]>> = CONTROL_SERVICES): string[] {
  return CAPABILITIES[kind].wantedActions.filter((a) => { const [d, s] = a.split('.'); return !!registry[d]?.[s]; });
}

/** Registered actions no catalogue kind wants (a drift check: should be empty). */
export function unclaimedActions(registry: Record<string, Record<string, readonly string[]>> = CONTROL_SERVICES): string[] {
  const wanted = new Set(Object.values(CAPABILITIES).flatMap((c) => c.wantedActions));
  return Object.entries(registry).flatMap(([d, s]) => Object.keys(s).map((x) => `${d}.${x}`)).filter((a) => !wanted.has(a));
}
