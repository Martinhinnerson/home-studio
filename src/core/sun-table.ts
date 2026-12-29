// K10 (#287): sun tables for Home Assistant. For each window and terrace that `ha_entities.sun` opts in, a year of
// "is it in direct sun, and at what incidence" in a compact grid, so the Home Studio integration can answer "is the
// kitchen window in sun now, until when, how many sun minutes today" on its own clock while Studio is closed.
//
// The grid is location-free on purpose: rows are day-of-year buckets (every DAY_STEP days, sampled at the bucket's
// middle day), columns are SLOT_MIN-minute slots of the UTC day (sampled at the slot's middle). HA looks a moment up
// by its UTC day of year and UTC minute; it needs neither latitude, longitude nor a time zone, so none is shipped.
// (A year of sun times does imply roughly where the house is — the latitude band and, to a few degrees, the longitude —
// but never the exact place.)
//
// Each slot is one character:   .  the sun is below the horizon (night)
//                               -  the sun is up but behind the window's facade
//                               #  the sun is in front but a modelled obstruction blocks it
//                               A..S direct sun; the incidence (angle from the surface's normal) is 5° × (code − 'A')
// A day's row is run-length coded: an optional count before each character ("38.4-6#AB2C…").
//
// Modelled obstructions: the house's walls (every floor and detached building) and roof slopes, the building it is in
// (site.within), the neighbours from
// site.context (prisms of their footprint and height), and the terrain. Not modelled: gables, balconies, trees,
// fences, weather. A window is sampled at its centre; a terrace at a few points over its top and counts as in sun
// when at least half of them are.
import type { Floor, House, P2, SiteFeature } from './spec.ts';
import type { ContextBuilding } from './geo.ts';
import { sunPosition, sunVector } from './solar.ts';
import { compass, inPoly, roomAt, shadowTest, wallFrame as facadeFrame } from './sun-study.ts';
import { dirToSite, toSite } from './frame.ts';
import { gridAt, terrainOf, type TerrainGrid } from '../geom/terrain-mesh.ts';
import { wallFrame as axisFrame } from '../geom/openings.ts';
import { parseOpeningRef } from './edit-ops.ts';
import { buildId } from '../export/twin.ts';
import { openingOrder } from './file-places.ts';
import { builtOnly } from './house-parts.ts';
import { replacesAny } from './part-states.ts';

export const SUN_SCHEMA = 'home-studio/sun-table';
export const SUN_VERSION = 1;
export const SUN_FILE = 'sun.json';
export const DAY_STEP = 7, DAYS = 53, SLOT_MIN = 15, SLOTS = 96, INC_STEP = 5;
/** A table is good for two years after it was computed; then HA marks it unavailable until the next publish. */
export const VALID_DAYS = 730;

type V3 = [number, number, number];

export interface SunElement {
  unique_id: string;
  name: string;
  kind: 'window' | 'terrace';
  ref: string;              // the durable reference: `<floor>.<opening id>` (or its position), a terrace's uid
  floor: string | null;
  room: string | null;
  facing: string | null;    // a window's compass facing (N, NE, ...); null for a terrace
  bearing: number | null;   // a window's outward bearing in degrees from true north
  days: string[] | null;    // DAYS run-length coded rows; null when the table is unavailable
}
export interface SunTable {
  schema: typeof SUN_SCHEMA;
  version: typeof SUN_VERSION;
  revision: string;         // the build id of the model it was computed from (twin.json's build.id)
  computed_at: string;
  valid_until: string;
  available: boolean;
  reason?: string;
  grid: { clock: 'UTC'; day_step: number; days: number; slot_minutes: number; slots: number; incidence_step: number };
  obstructions: string[];
  elements: SunElement[];
  unresolved?: string[];    // entries of ha_entities.sun that name nothing
}

export interface SunTableOptions {
  /** The neighbours' footprints (site.context, read by the caller). */
  neighbours?: ContextBuilding[] | null;
  /** When it is computed (ISO). The publish draft passes the house file's time so the bytes stay the same. */
  now?: string;
}

const RAD = Math.PI / 180;

interface Target {
  el: Omit<SunElement, 'days'>;
  points: V3[];             // where it is sampled
  normal: V3;               // the surface's outward normal (a window: horizontal; a terrace: up)
  facade: boolean;          // a window: the sun must be in front of the facade
}

/** Run-length code a row of slot characters. */
export function rle(row: string): string {
  let out = '';
  for (let i = 0; i < row.length;) {
    let k = i + 1;
    while (k < row.length && row[k] === row[i]) k++;
    out += (k - i > 1 ? String(k - i) : '') + row[i];
    i = k;
  }
  return out;
}
/** The inverse of rle. */
export function unrle(code: string): string {
  let out = '';
  for (const m of code.matchAll(/(\d*)(\D)/g)) out += m[2].repeat(m[1] ? Number(m[1]) : 1);
  return out;
}

/** The ray from `o` along `d` against a neighbour: a prism of its footprint from the ground (`base`) to `base + h`. */
function prismHits(o: V3, d: V3, b: ContextBuilding, base: number): boolean {
  const top = base + b.h;
  if (o[2] >= top && d[2] >= 0) return false;
  const p = b.p;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const ax = p[j][0], ay = p[j][1], ex = p[i][0] - ax, ey = p[i][1] - ay;
    const den = d[0] * ey - d[1] * ex;
    if (Math.abs(den) < 1e-12) continue;
    const qx = ax - o[0], qy = ay - o[1];
    const t = (qx * ey - qy * ex) / den, s = (qx * d[1] - qy * d[0]) / den;
    if (t <= 0.01 || s < 0 || s > 1) continue;
    const z = o[2] + d[2] * t;
    if (z <= top && z >= base) return true;
  }
  return false;
}

/** Does the ray dip under the ground before it leaves the terrain's grid? */
function terrainHits(o: V3, d: V3, g: TerrainGrid): boolean {
  const flat = Math.hypot(d[0], d[1]);
  if (flat < 1e-6) return false;
  const x1 = g.x0 + (g.nx - 1) * g.step, y1 = g.y0 + (g.ny - 1) * g.step;
  const dt = g.step / flat;
  for (let t = Math.max(dt, 0.3); ; t += dt) {
    const x = o[0] + d[0] * t, y = o[1] + d[1] * t;
    if (x < g.x0 || x > x1 || y < g.y0 || y > y1) return false;
    if (o[2] + d[2] * t < gridAt(g, x, y) - 0.05) return true;
  }
}

function polyCentroid(p: P2[]): P2 {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const c = p[j][0] * p[i][1] - p[i][0] * p[j][1];
    a += c; cx += (p[j][0] + p[i][0]) * c; cy += (p[j][1] + p[i][1]) * c;
  }
  if (Math.abs(a) < 1e-9) return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
  return [cx / (3 * a), cy / (3 * a)];
}

/** Every outer window of the house, with its durable reference, and every terrace or deck. */
function candidates(house: House, raw: any): { windows: (Target & { fl: string; wi: number; j: number })[]; terraces: Target[] } {
  const north = house.site.geo?.north ?? 0;
  const windows: (Target & { fl: string; wi: number; j: number })[] = [];
  for (const f of house.floors) {
    const rf = (raw?.floors ?? []).find((x: any) => x?.id === f.id);
    if (!rf) continue;
    f.walls.forEach((w) => {
      const m = /\.walls\[(\d+)\]$/.exec(w.src);
      if (!w.outer || !m) return;
      const wi = Number(m[1]), rw = rf.walls?.[wi];
      const rawOps: any[] = Array.isArray(rw?.openings) ? rw.openings : [];
      // wall.ops is sorted by position, the file's order is the reference (as feasibility.ts)
      const sign = axisFrame(w, wi).sign;
      const order = openingOrder(w, rawOps, sign);
      const fr = facadeFrame(w, f), n = dirToSite(f.frame, fr.n);
      const bearing = ((Math.atan2(n[0], n[1]) / RAD + north) % 360 + 360) % 360;
      order.forEach((j, k) => {
        const o = rawOps[j], op = w.ops[k];
        if (!op || op.kind !== 'window' || String(o?.type ?? 'window') !== 'window') return;
        const own = typeof o?.id === 'string' && o.id ? o.id : null, wid = rw && typeof rw.id === 'string' && rw.id ? rw.id : null;
        const ref = own ? `${f.id}.${own}` : wid ? `${f.id}.${wid}.openings[${j}]` : `${f.id}.walls[${wi}].openings[${j}]`;
        const [px, py] = fr.at((op.a + op.b) / 2);
        const z = f.z + ((op.sill ?? f.sill) + (op.head ?? f.head)) / 2;
        const inset = (w.thickness ?? 0.3) + 0.3;
        const room = roomAt(f, [px - fr.n[0] * inset, py - fr.n[1] * inset]);
        const facing = compass(bearing);
        const name = typeof o?.name === 'string' && o.name ? o.name : `${room ?? f.name} window ${facing}`;
        windows.push({ fl: f.id, wi, j, points: [[...toSite(f.frame, [px, py]), z]], normal: [n[0], n[1], 0], facade: true,
          el: { unique_id: `home_studio:sun:${ref}`, name, kind: 'window', ref, floor: f.id, room, facing, bearing: Math.round(bearing) } });
      });
    });
  }
  const terraces: Target[] = [];
  const grid = terrainOf(house.site);
  for (const t of house.site.features ?? []) {
    if ((t.type !== 'terrace' && t.type !== 'deck') || t.points.length < 3) continue;
    terraces.push(terraceTarget(house, t, grid));
  }
  return { windows, terraces };
}

function terraceTarget(house: House, t: SiteFeature, grid: TerrainGrid | null): Target {
  const c = polyCentroid(t.points);
  const lvl: Floor | undefined = t.level ? house.floors.find((f) => f.id === t.level) : undefined;
  const base = lvl ? lvl.z + t.z : (grid ? gridAt(grid, c[0], c[1]) : house.site.grade) + t.z;
  const z = base + (t.height ?? 0) + 0.1;
  const step = Math.max(1, Math.floor(t.points.length / 8));
  const pts: V3[] = [[c[0], c[1], z]];
  for (let i = 0; i < t.points.length; i += step) {
    const p = t.points[i], q: P2 = [(c[0] + p[0]) / 2, (c[1] + p[1]) / 2];
    if (inPoly(q[0], q[1], t.points)) pts.push([q[0], q[1], z]);
  }
  return { points: pts, normal: [0, 0, 1], facade: false,
    el: { unique_id: `home_studio:sun:${t.uid}`, name: t.name || t.uid, kind: 'terrace', ref: t.uid, floor: t.level ?? null, room: null, facing: null, bearing: null } };
}

/** Which elements `ha_entities.sun` selects, and the entries that name nothing. */
export function sunTargets(house: House, raw: any): { targets: Target[]; unresolved: string[] } {
  const list = house.ha_entities?.sun ?? [];
  const { windows, terraces } = candidates(house, raw);
  const picked = new Map<string, Target>(), unresolved: string[] = [];
  const add = (t: Target) => { if (!picked.has(t.el.unique_id)) picked.set(t.el.unique_id, t); };
  for (const s of list) {
    if (s === 'windows') { windows.forEach(add); continue; }
    if (s === 'terraces') { terraces.forEach(add); continue; }
    const ter = terraces.find((t) => t.el.ref === s || t.el.name === s);
    if (ter) { add(ter); continue; }
    let hit: Target | undefined = windows.find((w) => w.el.ref === s);
    if (!hit) try {
      const r = parseOpeningRef(raw, s), fl = raw.floors?.[r.fi]?.id;
      hit = windows.find((w) => w.fl === fl && w.wi === r.wi && w.j === r.j);
    } catch { /* not an opening reference */ }
    if (hit) add(hit); else unresolved.push(s);
  }
  // names are what HA shows: keep them apart
  const seen = new Map<string, number>();
  const targets = [...picked.values()].sort((a, b) => (a.el.unique_id < b.el.unique_id ? -1 : 1));
  for (const t of targets) {
    const n = (seen.get(t.el.name) ?? 0) + 1;
    seen.set(t.el.name, n);
    if (n > 1) t.el = { ...t.el, name: `${t.el.name} ${n}` };
  }
  return { targets, unresolved };
}

/** The sun table for the elements `ha_entities.sun` selects, or null when it selects nothing. */
export function sunTable(house: House, raw: any, opts: SunTableOptions = {}): SunTable | null {
  if (!house.ha_entities?.sun?.length) return null;
  if (replacesAny(house)) house = builtOnly(house);      // what Home Assistant gets is always today's house (#935)
  const { targets, unresolved } = sunTargets(house, raw);
  const now = opts.now ?? new Date().toISOString();
  const neighbours = opts.neighbours ?? [];
  const grid = terrainOf(house.site);
  const obstructions = ['walls', 'roofs', ...(house.site.within ? ['building'] : []), ...(neighbours.length ? ['neighbours'] : []), ...(grid ? ['terrain'] : [])];
  const base: Omit<SunTable, 'available' | 'elements'> = {
    schema: SUN_SCHEMA, version: SUN_VERSION, revision: buildId(house), computed_at: now,
    valid_until: new Date(Date.parse(now) + VALID_DAYS * 86400000).toISOString(),
    grid: { clock: 'UTC', day_step: DAY_STEP, days: DAYS, slot_minutes: SLOT_MIN, slots: SLOTS, incidence_step: INC_STEP },
    obstructions, ...(unresolved.length ? { unresolved } : {}),
  };
  const lat = house.site.geo?.lat ?? house.site.latitude, lon = house.site.geo?.lon ?? house.site.longitude;
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { ...base, available: false, reason: 'no location: give the house site.geo', elements: targets.map((t) => ({ ...t.el, days: null })) };
  }
  const north = house.site.geo?.north ?? 0;
  const shaded = shadowTest(house);
  const ground = house.site.grade;
  const blocked = (o: V3, v: V3) => shaded(o, v)
    || neighbours.some((b) => prismHits(o, v, b, ground)) || (grid !== null && terrainHits(o, v, grid));

  const year = new Date(now).getUTCFullYear(), jan1 = Date.UTC(year, 0, 1);
  const rows: string[][] = targets.map(() => []);
  for (let d = 0; d < DAYS; d++) {
    const day = jan1 + Math.min(d * DAY_STEP + Math.floor(DAY_STEP / 2), 364) * 86400000;
    const cols: string[] = targets.map(() => '');
    for (let s = 0; s < SLOTS; s++) {
      const pos = sunPosition(new Date(day + (s + 0.5) * SLOT_MIN * 60000), lat, lon);
      if (pos.elevation <= 0) { for (let i = 0; i < targets.length; i++) cols[i] += '.'; continue; }
      const v = sunVector(pos, north);
      targets.forEach((t, i) => {
        const dot = v[0] * t.normal[0] + v[1] * t.normal[1] + v[2] * t.normal[2];
        if (t.facade && dot <= 0.02) { cols[i] += '-'; return; }
        const lit = t.points.filter((p) => !blocked(p, v)).length;
        if (lit * 2 < t.points.length) { cols[i] += '#'; return; }
        const inc = Math.acos(Math.max(-1, Math.min(1, dot))) / RAD;
        cols[i] += String.fromCharCode(65 + Math.min(18, Math.round(inc / INC_STEP)));
      });
    }
    cols.forEach((c, i) => rows[i].push(rle(c)));
  }
  return { ...base, available: true, elements: targets.map((t, i) => ({ ...t.el, days: rows[i] })) };
}

// --- reading a table (the same rules as the integration's sensor) ---------------------------------------

/** The slot character at instant `t` (ms), or null when the table has no rows for the element. */
export function sunAt(el: SunElement, t: number): string | null {
  if (!el.days) return null;
  const d = new Date(t), doy = Math.min(364, Math.floor((t - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000));
  const row = unrle(el.days[Math.min(DAYS - 1, Math.floor(doy / DAY_STEP))]);
  return row[Math.floor((d.getUTCHours() * 60 + d.getUTCMinutes()) / SLOT_MIN)] ?? null;
}
export const isSun = (c: string | null) => !!c && c >= 'A' && c <= 'S';
export const incidenceOf = (c: string | null) => (isSun(c) ? (c!.charCodeAt(0) - 65) * INC_STEP : null);

/** Minutes of direct sun from `start` to `end` (ms), counted per slot. */
export function sunMinutes(el: SunElement, start: number, end: number): number {
  const step = SLOT_MIN * 60000;
  let n = 0;
  for (let t = Math.floor(start / step) * step; t < end; t += step) if (isSun(sunAt(el, t))) n++;
  return n * SLOT_MIN;
}
