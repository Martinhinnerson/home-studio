// The pure parts of the realistic view (realistic.ts, #415): the light of a time of day, which lamps get a
// real light, and when the plain view is used instead.

import { sunVector, type SunPos } from '../core/solar.ts';
import type { House } from '../core/spec.ts';
import { buildLamp } from '../geom/lamps.ts';
import { lampInModel } from '../geom/model-lights.ts';
import { roofFaces } from '../geom/roof.ts';
import { Materials } from '../geom/materials.ts';
import type { Light } from './look.ts';
import type { Bound } from './realistic-rooms.ts';
import { WX, SKY_GREY, cloudLight } from '../viewer/weather.ts';
import type { Drop } from '../viewer/precip.ts';

type RGB = [number, number, number];
type P3 = [number, number, number];

/** The sun's light comes from no lower than this, so shadows stay readable (as the viewer). */
export const LOWEST_LIGHT = 14;
/** Real lights for lamps, at most: every one costs every pixel. */
export const MAX_LIGHTS = 16;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => { const x = clamp01((v - a) / (b - a)); return x * x * (3 - 2 * x); };
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const mix = (a: RGB, b: RGB, k: number): RGB => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
const hex = (n: number): RGB => [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];

export interface Daylight extends Omit<Light, 'sky'> {
  /** The sky's gradient, sRGB hex strings, top and bottom. */
  skyTop: string;
  skyBottom: string;
  /** How much the lamps are on: 0 by day, 1 after dusk. */
  lamps: number;
  /** How much daylight there is, 0-1. */
  day: number;
}

/** The skies to choose from. */
export const SKIES = ['clear', 'cloudy', 'rain', 'snow'] as const;
export type Sky = (typeof SKIES)[number];
/** The skies with something falling. */
export type Precip = 'rain' | 'snow';
/** The card's condition each sky is (viewer/weather.ts). */
const CONDITION: Record<Exclude<Sky, 'clear'>, string> = { cloudy: 'cloudy', rain: 'rainy', snow: 'snowy' };

/** What lies on the ground and roofs: a season's snow and frost, else wet in rain and white in snow (as a
 *  simulated Render without a ground sensor). null: nothing, and the surfaces are left alone. */
export function coverNow(weather: Sky, season: { snow: number; frost: number } | null): { snow: number; frost: number; wet: number } | null {
  if (season) return { snow: season.snow, frost: season.frost, wet: 0 };
  return weather === 'rain' ? { snow: 0, frost: 0, wet: 1 } : weather === 'snow' ? { snow: 0.85, frost: 0, wet: 0 } : null;
}

/** `n` drops over the plot, the same every time. `inside(x, north)`: over the house, where drops stop at
 *  `roof` seen from outside and never fall otherwise. */
export function dropsFor(n: number, site: { plot: { x0: number; x1: number; z0: number; z1: number }; grade: number; ground(x: number, z: number): number },
  roof: number, inside: (x: number, north: number) => boolean): Drop[] {
  let seed = 4242;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const P = site.plot;
  return Array.from({ length: n }, () => {
    const x = P.x0 + rnd() * (P.x1 - P.x0), z = P.z0 + rnd() * (P.z1 - P.z0), phase = rnd(), g = site.ground(x, z);
    return { x, z, phase, house: inside(x, -z), roof, g, lift: g - site.grade };
  });
}

/** The light for the sun at `pos`, with the house's +y axis at compass bearing `north`. Cloud dims
 *  the sun and greys the sky light and the sky, by the viewer's numbers (viewer/weather.ts). */
export function daylight(pos: SunPos, north = 0, weather: Sky = 'clear'): Daylight {
  const el = pos.elevation;
  const [clouds = 0, rain = 0, , fog = 0] = weather === 'clear' ? [] : WX[CONDITION[weather]]!;
  const cloud = cloudLight(clouds);
  const day = smooth(-6, 10, el), gold = smooth(-6, -1, el) * (1 - smooth(4, 16, el)) * (1 - 0.85 * Math.min(1, clouds + fog + rain));
  let dir: P3;
  if (el > -1) {
    const [x, y, z] = sunVector({ azimuth: pos.azimuth, elevation: Math.max(LOWEST_LIGHT, el) }, north);
    dir = [x, z, -y];                                        // house (x, y, z) is world (x, z, -y)
  } else dir = [0.3, 0.9, 0.3];                              // a faint glow of the sky from high up
  const up = smooth(-1, 8, el);
  const sunColor = mix(mix([0.68, 0.78, 1], [1, 0.95, 0.87], up), [1, 0.62, 0.36], 0.8 * gold);
  const skyColor = (dayColor: number, grey: number, night: number, dusk: number) =>
    '#' + mix(mix(hex(night), mix(hex(dayColor), hex(grey), clouds), day), hex(dusk), 0.7 * gold).map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  return {
    dir,
    sun: { color: sunColor, intensity: el > -1 ? Math.max(3 * up * cloud.sun, 1.6 * gold, 0.2) : 0.25 },
    hemi: { sky: mix(mix([0.45, 0.56, 0.95], mix([0.88, 0.92, 1], [1, 0.8, 0.72], 0.5 * gold), day), [0.5 + 0.4 * day, 0.5 + 0.4 * day, 0.5 + 0.4 * day], cloud.grey),
      ground: hex(0x8a8478), intensity: lerp(0.3, 0.5, day) * cloud.hemi },
    fill: 0.5 * day * cloud.fill,
    env: lerp(0.03, 0.24, day * day),
    exposure: lerp(1, 0.85, day),
    skyTop: skyColor(0x84b8e6, SKY_GREY.top, 0x0d1524, 0x6f7fae),
    skyBottom: skyColor(0xd6e8f6, SKY_GREY.bottom, 0x1b2536, 0xf3b07a),
    lamps: 1 - smooth(-3, 5, el),
    day,
  };
}

/** How the lamps are lit while editing: by the time of day, or all on, or all off. View state only. */
export type LampMode = 'time' | 'on' | 'off';
export const LAMP_MODES: LampMode[] = ['time', 'on', 'off'];

/** How much a lamp shines, 0 to 1. `own`: switched on or off by itself; `dusk`: the time of day's share. */
export function lampLevel(mode: LampMode, own: boolean | undefined, dusk: number): number {
  if (own !== undefined) return own ? 1 : 0;
  return mode === 'on' ? 1 : mode === 'off' ? 0 : dusk;
}

/** What the hours of direct sun per window depend on (core/sun-study.ts): the date, the place, and the walls,
 *  openings, rooms and roofs. Another of anything else (furniture, finishes of a room, lamps) gives the same key. */
export function sunKey(house: House, date: string, place: { latitude: number; longitude: number; timeZone: string }): string {
  return JSON.stringify([date, place.latitude, place.longitude, place.timeZone, house.site.geo?.north ?? 0, roofFaces(house),
    house.floors.map((f) => [f.id, f.name, f.z, f.height, f.sill, f.head, f.frame, f.walls, f.rooms.map((r) => [r.name, r.points, r.rects])])]);
}

export interface Lamp {
  floor: string; points: P3[]; watts: number; color: RGB;
  /** The item's uid, and what switches it: its entity (lamps sharing one switch together), else the uid. */
  uid?: string; key?: string;
  /** A lamp for outdoors (geom/lamps.ts). */
  outdoor?: boolean;
  /** Each point's bound (realistic.ts); null: it shines everywhere. */
  bounds?: (Bound | null)[];
}

/** The house's light sources, placed as Render places them (geom/lamps.ts). A lamp not yet bound to a Home
 *  Assistant light shines too: the point here is to see the room lit. */
export function houseLamps(house: House): Lamp[] {
  const mats = new Materials(house.materials, true);
  const out: Lamp[] = [];
  for (const floor of house.floors) for (const item of floor.lamps) {
    try {
      const lamp = lampInModel(floor, item), built = buildLamp(lamp.entity ? lamp : { ...lamp, entity: 'light.unbound' }, { house, floor, z: floor.z, zBase: 0, ground: false, mats, readFile: async () => new Uint8Array() });
      for (const l of built.twinLamps) out.push({ floor: floor.id, points: l.points as P3[], watts: Number(l.watts), color: l.color as RGB,
        uid: item.uid, key: l.entity === 'light.unbound' ? item.uid : String(l.entity), outdoor: l.outdoor === true });
    } catch { /* a lamp that cannot be built gives no light */ }
  }
  return out;
}

export interface Source { at: P3; intensity: number; color: RGB; bound?: Bound | null }

/** One light for several points: bounded only when each of them is, and all the same way. */
function together(bounds: (Bound | null)[] | undefined): Bound | null {
  const first = bounds?.[0];
  if (!first || !bounds!.every((b) => b && !b.out === !first.out)) return null;
  const boxes = [...new Map(bounds!.flatMap((b) => b!.boxes).map((r) => [r.join(), r])).values()];
  return { ...first, boxes };
}

/** At most `max` lights for the lamps: one a point; past that one a lamp; past that those nearest `near`. */
export function lampSources(lamps: Lamp[], near: P3, max = MAX_LIGHTS): Source[] {
  const each = (l: Lamp) => l.watts / 12;                    // as the viewer
  const whole = lamps.reduce((n, l) => n + l.points.length, 0) <= max;
  const out = lamps.filter((l) => l.points.length).flatMap((l): Source[] => {
    if (whole) return l.points.map((at, i) => ({ at, intensity: each(l), color: l.color, bound: l.bounds?.[i] ?? null }));
    const n = l.points.length, at = [0, 1, 2].map((k) => l.points.reduce((s, p) => s + p[k]!, 0) / n) as P3;
    return [{ at, intensity: each(l) * (n > 1 ? Math.sqrt(n) * 1.5 : 1), color: l.color, bound: together(l.bounds) }];
  });
  if (out.length <= max) return out;
  const far = (s: Source) => Math.hypot(s.at[0] - near[0], s.at[1] - near[1], s.at[2] - near[2]);
  return out.sort((a, b) => far(a) - far(b)).slice(0, max);
}

export interface Device {
  width: number; height: number;                             // the window, CSS pixels
  floatTargets: boolean; maxTexture: number; maxUniforms: number; cores?: number;
}

/** Why this device gets the plain view, or null. */
export function plainReason(d: Device): 'small' | 'weak' | null {
  if (Math.min(d.width, d.height) < 500) return 'small';
  if (!d.floatTargets || d.maxTexture < 4096 || d.maxUniforms < 512 || (d.cores ?? 8) <= 2) return 'weak';
  return null;
}
