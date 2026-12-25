// Coordinate systems a survey can be in, and converting between them (#674): SWEREF 99 TM and its twelve local zones,
// the UTM zones, and latitude and longitude. The projection is core/geo.ts's Gauss-Krüger (Lantmäteriet's formulas,
// GRS 80). Positions only: heights are never converted. Pure: no file access, nothing leaves the computer.
//
// SWEREF 99 and ETRS89 are one system to a few centimetres. WGS 84 is taken as the same too, as map services do; a
// position measured in WGS 84 itself can lie up to a metre off, since Europe has moved that far since 1989.
import { latLonToTm, metresPerDegree, tmToLatLon, type TmParams } from '../core/geo.ts';
import type { P2 } from '../core/spec.ts';

/** `tm` is missing for latitude and longitude, whose points are [longitude, latitude] as in GeoJSON. */
export interface System { id: string; name: string; tm?: TmParams }

const utm = (zone: number, south = false): TmParams => ({ lon0: zone * 6 - 183, k0: 0.9996, fe: 500000, fn: south ? 10_000_000 : 0 });
const LOCAL: readonly [epsg: number, name: string, lon0: number][] = [[3007, '12 00', 12], [3008, '13 30', 13.5], [3012, '14 15', 14.25], [3009, '15 00', 15],
  [3013, '15 45', 15.75], [3010, '16 30', 16.5], [3014, '17 15', 17.25], [3011, '18 00', 18], [3015, '18 45', 18.75], [3016, '20 15', 20.25], [3017, '21 45', 21.75], [3018, '23 15', 23.25]];
/** The systems offered in lists, the Swedish ones first. */
export const SYSTEMS: readonly System[] = [
  { id: 'EPSG:3006', name: 'SWEREF 99 TM', tm: { lon0: 15, k0: 0.9996, fe: 500000, fn: 0 } },
  ...LOCAL.map(([n, name, lon0]) => ({ id: `EPSG:${n}`, name: `SWEREF 99 ${name}`, tm: { lon0, k0: 1, fe: 150000, fn: 0 } })),
  ...[29, 30, 31, 32, 33, 34, 35, 36].map((z) => ({ id: `EPSG:${25800 + z}`, name: `UTM ${z}N (ETRS89)`, tm: utm(z) })),
  { id: 'EPSG:4326', name: 'WGS 84' },
];
const LATLON = SYSTEMS[SYSTEMS.length - 1]!;
const byId = new Map(SYSTEMS.map((s) => [s.id, s]));

/** The system with this id (`EPSG:3011`), or null when it is none that can be converted. */
export function systemOf(id: string | null | undefined): System | null {
  if (!id) return null;
  const listed = byId.get(id);
  if (listed) return listed;
  const n = Number(/^EPSG:(\d+)$/.exec(id)?.[1]);
  let s: System | null = null;
  if (n >= 25828 && n <= 25838) s = { id, name: `UTM ${n - 25800}N (ETRS89)`, tm: utm(n - 25800) };
  else if (n === 3067) s = { id, name: 'ETRS-TM35FIN', tm: utm(35) };
  else if (n >= 32601 && n <= 32660) s = { id, name: `UTM ${n - 32600}N (WGS 84)`, tm: utm(n - 32600) };
  else if (n >= 32701 && n <= 32760) s = { id, name: `UTM ${n - 32700}S (WGS 84)`, tm: utm(n - 32700, true) };
  else if (n === 4258 || n === 4619) s = { id, name: n === 4258 ? 'ETRS89' : 'SWEREF 99' };
  if (s) byId.set(id, s);
  return s;
}
export const systemName = (id: string): string => systemOf(id)?.name ?? id;
/** Whether points are longitude and latitude. */
export const inDegrees = (s: System | null): boolean => !!s && !s.tm;
/** The same numbers for the same place. */
export const sameSystem = (a: System, b: System): boolean => a.id === b.id || (!a.tm || !b.tm ? !a.tm && !b.tm
  : a.tm.lon0 === b.tm.lon0 && a.tm.k0 === b.tm.k0 && a.tm.fe === b.tm.fe && a.tm.fn === b.tm.fn);

/** `EPSG:n` from what a file or a person calls a system: a GeoJSON crs name, a number, or a name such as
 *  "SWEREF 99 18 00", sweref99tm or utm33n. Null when it names none; the number may be one that is not known here. */
export function systemId(text: unknown): string | null {
  const s = String(text ?? '').trim();
  const n = /^(?:EPSG:+)?(\d{4,6})$/i.exec(s) ?? /^urn:(?:x-)?ogc:def:crs:EPSG:[^:]*:(\d{4,6})$/i.exec(s) ?? /\/def\/crs\/EPSG\/[^/]+\/(\d{4,6})$/i.exec(s);
  if (n) return `EPSG:${Number(n[1])}`;
  if (/CRS:?84$/i.test(s)) return LATLON.id;
  const short = (x: string) => x.toLowerCase().replace(/\(.*\)|[^a-z0-9]/g, '');
  const zone = /^utm(\d{2})n$/.exec(short(s))?.[1];
  if (zone && systemOf(`EPSG:${25800 + Number(zone)}`)) return `EPSG:${25800 + Number(zone)}`;
  return short(s) ? SYSTEMS.find((x) => short(x.name) === short(s))?.id ?? null : null;
}
/** The system a GeoJSON file names: `EPSG:n`, or its own words when they are not understood. */
export function geoJsonSystem(data: any): string | undefined {
  const name = data?.crs?.properties?.name ?? (data?.crs?.type === 'EPSG' ? data.crs.properties?.code : undefined);
  return typeof name === 'string' || typeof name === 'number' ? systemId(name) ?? (String(name).trim().slice(0, 60) || undefined) : undefined;
}

type Convert = (p: P2) => P2;
const made = new Map<string, Convert>();
/** Points of one system in another; not a number where a point is no place on the earth. */
export function converter(from: System, to: System): Convert {
  const key = `${from.id} ${to.id}`;
  let run = made.get(key);
  if (!run) {
    const down: Convert = from.tm ? ([e, n]) => tmToLatLon(e, n, from.tm!) : ([lon, lat]) => (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : [NaN, NaN]);
    run = sameSystem(from, to) ? (p) => p : (p) => { const [lat, lon] = down(p); return to.tm ? latLonToTm(lat, lon, to.tm) : [lon, lat]; };
    made.set(key, run);
  }
  return run;
}

/** Whether a place is where its system is used: not so when the numbers are of another system. */
export function inUse(s: System, p: P2): boolean {
  if (!s.tm) return Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
  const [lat, lon] = tmToLatLon(p[0], p[1], s.tm), off = Math.abs(lon - s.tm.lon0);
  if (/^SWEREF/.test(s.name)) return lat > 54.5 && lat < 69.5 && lon > 10.5 && lon < 25 && (s.tm.k0 !== 1 || off < 3.5);
  return Math.abs(lat) < 84 && off < 18 && Math.abs(p[0] - s.tm.fe) < 1_500_000;
}

/** A length in the system for one on the ground (on the ellipsoid) at a place: 0.9996 where SWEREF 99 TM is shortest. */
export function scaleAt(s: System, p: P2): number {
  if (!s.tm || !inUse(s, p)) return 1;
  const a = tmToLatLon(p[0], p[1], s.tm), b = tmToLatLon(p[0] + 10, p[1], s.tm), k = metresPerDegree((a[0] + b[0]) / 2);
  return 10 / Math.hypot((b[0] - a[0]) * k.lat, (b[1] - a[1]) * k.lon);
}
