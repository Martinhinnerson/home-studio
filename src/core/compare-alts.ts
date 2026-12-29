// H1 (#260) · Compare layouts. Pure: a loaded house (plus its clearance-violation count, which lives in the CLI layer)
// goes in, plain metrics come out; `compareAlts` lines up base, A, B and gives each metric's delta against the first.
import { leafHeight } from '../geom/openings.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import type { House, Item, Wall } from './spec.ts';
import { CATALOGUE } from '../app/catalogue.ts';
import { wallHeight } from './wall-top.ts';

export interface Costs { floor_m2?: number; wall_m?: number; wall_m2?: number; opening?: number; currency?: string;
  finishes?: Record<string, number> }   // per m2 of each finish material (room floors, wall faces and bands)
export interface RoomMetric { floor: string; key: string; name: string; area: number }
export interface Metrics {
  floors: { id: string; area: number; rooms: number; wallLength: number; wallArea: number }[];
  rooms: RoomMetric[];
  area: number; roomCount: number; wallLength: number; wallArea: number;
  openings: { door: number; window: number; open: number; total: number };
  clearanceViolations: number;
  storage: { items: number; volume: number };
  finishes: Record<string, number>;         // m2 per finish material: room floors, wall faces (`finish`) and bands, openings cut out
  quantities: Record<string, number>;       // furniture/device/lamp count by type
  cost?: { total: number; currency?: string; parts: Record<string, number> };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const STORAGE = /^(closet|wardrobe|shelf|shelves|bookcase|cabinet|kitchen|drawer|dresser|sideboard|cupboard|storage)/i;
/** An item's own `size`, else its library/catalogue size by type (the nominal envelope). */
export const itemSize = (it: Item): number[] | undefined => (it.size?.length ? it.size : CATALOGUE.find((c) => c.type === it.type)?.size);
export const isStorage = (it: Item) => it.storage === true || STORAGE.test(it.type);

/** A room's floor area inside its floor's walls (#712); 0 for an unusable outline. */
export function roomArea(f: Parameters<typeof insideOrNull>[0], r: Parameters<typeof insideOrNull>[1]) {
  return insideOrNull(f, r)?.area ?? 0;
}
export function wallLength(w: Wall) {
  if (w.line) return Math.hypot(w.line[1][0] - w.line[0][0], w.line[1][1] - w.line[0][1]);
  if (w.length != null) return w.length;
  return Math.max(w.rect[2] - w.rect[0], w.rect[3] - w.rect[1]);
}

export function metricsOf(house: House, clearanceViolations: number, costs?: Costs): Metrics {
  const rooms: RoomMetric[] = [], openings = { door: 0, window: 0, open: 0, total: 0 };
  const quantities: Record<string, number> = {}, finishes: Record<string, number> = {};
  const fin = (m: string | null | undefined, a: number) => { if (m && a > 0) finishes[m] = (finishes[m] ?? 0) + a; };
  let storageItems = 0, storageVolume = 0;
  const floors = house.floors.map((f) => {
    let area = 0, wl = 0, wa = 0;
    for (const r of f.rooms) { const a = r3(roomArea(f, r)); area += a; rooms.push({ floor: f.id, key: r.key, name: r.name, area: a }); fin(r.floor, a); }
    for (const w of f.walls) {
      const len = wallLength(w); let cut = 0;
      for (const o of w.ops) {
        openings[o.kind]++; openings.total++;
        const sill = o.sill ?? (o.kind === 'window' ? f.sill : 0), head = (o.kind === 'window' ? o.head ?? f.head : o.kind === 'door' ? leafHeight(o.head, f) : o.head ?? f.door_height);
        cut += Math.max(0, o.b - o.a) * Math.max(0, (w.height === undefined ? head : Math.min(head, w.height)) - sill);
      }
      const face = Math.max(0, len * wallHeight(w, f) - cut);
      wl += len; wa += face;
      for (const side of new Set([...Object.keys(w.finish ?? {}), ...Object.keys(w.bands ?? {})]) as Set<'n' | 's' | 'e' | 'w'>) {
        let banded = 0;
        for (const b of w.bands?.[side] ?? []) {
          const lo = w.angle ? 0 : w.horiz ? w.rect[0] : w.rect[1], hi = w.angle ? len : w.horiz ? w.rect[2] : w.rect[3];   // a, b are on the wall's axis
          const a = Math.min(len, Math.max(0, Math.min(b.b ?? hi, hi) - Math.max(b.a ?? lo, lo))) * Math.max(0, Math.min(b.z1 ?? Infinity, wallHeight(w, f)) - Math.max(b.z0 ?? 0, 0));
          banded += a; fin(b.material, a);
        }
        fin(w.finish?.[side], Math.max(0, face - Math.min(banded, face)));
      }
    }
    for (const it of [...f.furniture, ...f.devices, ...f.lamps]) {
      quantities[it.type] = (quantities[it.type] ?? 0) + 1;
      const size = itemSize(it);
      if (size && isStorage(it)) { storageItems++; storageVolume += (size[0] ?? 0) * (size[1] ?? 0) * (size[2] ?? 0); }
    }
    return { id: f.id, area: r3(area), rooms: f.rooms.length, wallLength: r3(wl), wallArea: r3(wa) };
  });
  const sum = (k: 'area' | 'rooms' | 'wallLength' | 'wallArea') => r3(floors.reduce((s, f) => s + f[k], 0));
  const m: Metrics = {
    floors, rooms, area: sum('area'), roomCount: sum('rooms'), wallLength: sum('wallLength'), wallArea: sum('wallArea'), openings,
    clearanceViolations, finishes: Object.fromEntries(Object.entries(finishes).map(([k, v]) => [k, r3(v)])), storage: { items: storageItems, volume: r3(storageVolume) }, quantities,
  };
  if (costs) {
    const parts: Record<string, number> = {};
    if (costs.floor_m2 != null) parts.floor = r3(m.area * costs.floor_m2);
    if (costs.wall_m != null) parts.walls = r3(m.wallLength * costs.wall_m);
    if (costs.wall_m2 != null) parts.wallSurface = r3(m.wallArea * costs.wall_m2);
    for (const [mat, rate] of Object.entries(costs.finishes ?? {})) if (m.finishes[mat]) parts[`finish ${mat}`] = r3(m.finishes[mat] * rate);
    if (costs.opening != null) parts.openings = r3(openings.total * costs.opening);
    m.cost = { total: r3(Object.values(parts).reduce((s, v) => s + v, 0)), ...(costs.currency ? { currency: costs.currency } : {}), parts };
  }
  return m;
}

export interface Row { metric: string; values: (number | null)[]; deltas: (number | null)[] }   // deltas against the first column; the first is null
export interface Comparison { names: string[]; rows: Row[]; rooms: { floor: string; key: string; areas: (number | null)[]; deltas: (number | null)[] }[] }

function scalars(m: Metrics): Record<string, number | undefined> {
  return {
    'area m2': m.area, rooms: m.roomCount, 'wall length m': m.wallLength, 'wall area m2': m.wallArea,
    doors: m.openings.door, windows: m.openings.window, 'open passages': m.openings.open, openings: m.openings.total,
    'clearance violations': m.clearanceViolations, 'storage items': m.storage.items, 'storage volume m3': m.storage.volume,
    ...Object.fromEntries(m.floors.map((f) => [`floor ${f.id} area m2`, f.area])),
    ...Object.fromEntries(Object.entries(m.quantities).map(([t, n]) => [`qty ${t}`, n])),
    ...(m.cost ? { [`cost${m.cost.currency ? ' ' + m.cost.currency : ''}`]: m.cost.total } : {}),
  };
}

export function compareAlts(entries: { name: string; metrics: Metrics }[]): Comparison {
  const sc = entries.map((e) => scalars(e.metrics));
  const keys = [...new Set(sc.flatMap((s) => Object.keys(s)))];
  const delta = (vals: (number | null)[]) => vals.map((v, i) => (i === 0 || v == null || vals[0] == null ? null : r3(v - vals[0]!)));
  const rows = keys.map((metric) => { const values = sc.map((s) => s[metric] ?? null); return { metric, values, deltas: delta(values) }; });
  const roomKeys = new Map<string, { floor: string; key: string }>();
  for (const e of entries) for (const r of e.metrics.rooms) roomKeys.set(r.floor + '/' + r.key, r);
  const rooms = [...roomKeys].map(([id, { floor, key }]) => {
    const areas = entries.map((e) => e.metrics.rooms.find((r) => r.floor + '/' + r.key === id)?.area ?? null);
    return { floor, key, areas, deltas: delta(areas) };
  });
  return { names: entries.map((e) => e.name), rows, rooms };
}

export function comparisonTable(c: Comparison): string {
  const fmt = (v: number | null) => (v == null ? '-' : String(v));
  const dl = (v: number | null) => (v == null ? '' : ` (${v > 0 ? '+' : ''}${v})`);
  const line = (label: string, vals: (number | null)[], ds: (number | null)[]) =>
    label.padEnd(26) + vals.map((v, i) => (fmt(v) + dl(ds[i])).padStart(18)).join('');
  return [
    'metric'.padEnd(26) + c.names.map((n) => n.padStart(18)).join(''),
    ...c.rows.map((r) => line(r.metric, r.values, r.deltas)),
    ...c.rooms.map((r) => line(`room ${r.floor}/${r.key} m2`, r.areas, r.deltas)),
  ].join('\n');
}
