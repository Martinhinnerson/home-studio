// Quantities and a shopping list (#587): what a house (or an alternative's house) needs per room, with unit prices.
// Pure: the raw house + the normalized house in, plain numbers out. Prices live in the house file's optional top-level
// `prices:` (docs/format.md, Prices); a house without it still gets every quantity, only no money.
// Builds on material-catalogue.ts (roomsOf, wallFaces: faces sampled every 5 cm, net of openings).
import type { House, Item } from './spec.ts';
import { roomsOf, wallFaces, type FloorRooms } from './material-catalogue.ts';
import { ceilingArea } from './ceiling-area.ts';
import { floorOptions } from '../geom/floor.ts';

/** One price entry: a material id, an item type, `skirting` or `ceiling`. */
export interface Price {
  /** Per `unit`. */
  price?: number;
  /** `m2`, `m`, `pcs` or `l` (litres of paint: needs `coverage`). Default: m2 for surfaces, m for skirting, pcs for items. */
  unit?: string;
  /** Per cent extra to buy for cuts and spill. */
  waste?: number;
  /** The shop's pack size, in `unit`: the list rounds up to whole packs. */
  pack?: number;
  /** Paint: m² one litre covers in one coat (here or in `prices.coverage`). */
  coverage?: number;
  /** Paint: coats (here or in `prices.coats`, default 2). */
  coats?: number;
  name?: string;
}
export interface Prices {
  currency?: string; coverage?: number; coats?: number;
  materials?: Record<string, Price>; items?: Record<string, Price>; skirting?: Price; ceiling?: Price; corner_boards?: Price;
}

/** `corner`: corner boards on the façade (#885), its `ref` the material and width ("white 120 mm"). */
export type LineKind = 'floor' | 'wall' | 'ceiling' | 'skirting' | 'corner' | 'item';
export interface Line {
  kind: LineKind; ref: string; name: string;
  /** What was measured: m² (floor, wall, ceiling), m (skirting, corner) or a count (item). */
  measure: number; measureUnit: 'm2' | 'm' | 'pcs';
  /** To buy, in `unit`, waste included (before pack rounding); null when it cannot be told (paint without coverage). */
  qty: number | null; unit: string; price: number | null; cost: number | null;
  note?: string;
}
export interface RoomQuantities {
  floor: string; key: string; name: string;
  floorArea: number; ceilingArea: number; skirtingLength: number; wallArea: number;
  lines: Line[]; cost: number | null;
}
export interface ShoppingLine {
  kind: LineKind; ref: string; name: string; unit: string;
  /** Needed, waste included. */
  need: number | null; pack: number | null; packs: number | null; buy: number | null;
  price: number | null; cost: number | null; rooms: string[];
}
export interface Quantities {
  version: 1; currency?: string; rooms: RoomQuantities[];
  totals: { floorArea: number; ceilingArea: number; skirtingLength: number; wallArea: number; cost: number | null };
  shopping: ShoppingLine[]; shoppingCost: number | null; notes: string[];
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

/** The `prices:` of a raw house, tolerant: anything malformed is left out (the schema reports it). */
export function pricesOf(raw: any): Prices {
  const p = isObj(raw?.prices) ? raw.prices : {};
  const entry = (v: unknown): Price | undefined => {
    if (!isObj(v)) return undefined;
    const o: Price = {};
    for (const k of ['price', 'waste', 'pack', 'coverage', 'coats'] as const) { const n = num(v[k]); if (n !== undefined) o[k] = n; }
    if (typeof v.unit === 'string') o.unit = v.unit;
    if (typeof v.name === 'string') o.name = v.name;
    return o;
  };
  const map = (v: unknown) => Object.fromEntries(Object.entries(isObj(v) ? v : {}).flatMap(([k, x]) => { const e = entry(x); return e ? [[k, e]] : []; }));
  return {
    ...(typeof p.currency === 'string' ? { currency: p.currency } : {}), ...(num(p.coverage) !== undefined ? { coverage: p.coverage } : {}), ...(num(p.coats) !== undefined ? { coats: p.coats } : {}),
    materials: map(p.materials), items: map(p.items), ...(entry(p.skirting) ? { skirting: entry(p.skirting) } : {}), ...(entry(p.ceiling) ? { ceiling: entry(p.ceiling) } : {}),
    ...(entry(p.corner_boards) ? { corner_boards: entry(p.corner_boards) } : {}),
  };
}

const UNITS = new Set(['m2', 'm', 'pcs', 'l']);
const canonUnit = (u: string) => u.toLowerCase().replace('m²', 'm2').replace(/^(?:piece|pieces|pc|st)$/, 'pcs').replace(/^(?:litre|liter|litres|liters|ltr)$/, 'l');

/** What to buy for one measure under one price entry. */
function buy(kind: LineKind, measure: number, count: number, e: Price | undefined, P: Prices): { qty: number | null; unit: string; price: number | null; note?: string } {
  const long = kind === 'skirting' || kind === 'corner', nat = kind === 'item' ? 'pcs' : long ? 'm' : 'm2';
  const unit = canonUnit(e?.unit ?? nat);
  const price = e?.price ?? null;
  if (!UNITS.has(unit)) return { qty: null, unit, price, note: `unknown unit '${e?.unit}'` };
  const waste = 1 + (e?.waste ?? 0) / 100;
  if (unit === 'l') {
    const cov = e?.coverage ?? P.coverage;
    if (!cov || long || kind === 'item') return { qty: null, unit, price, note: cov ? 'litres only for surfaces' : 'paint in litres needs a coverage (m² per litre)' };
    return { qty: (measure * (e?.coats ?? P.coats ?? 2) / cov) * waste, unit, price };
  }
  const base = kind === 'item' ? count : measure;
  if ((unit === 'pcs') !== (kind === 'item')) return { qty: null, unit, price, note: `'${unit}' does not fit a ${kind}` };
  if (unit === 'm' && !long) return { qty: null, unit, price, note: `'m' does not fit a ${kind}` };
  return { qty: base * waste, unit, price };
}

const pt = (it: Item): [number, number] | null => (it.at && it.at.length >= 2 ? [it.at[0], it.at[1]] : it.rect && it.rect.length >= 4 ? [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2] : null);

interface Raw { floor: string; key: string; name: string; floorMat: string | null; ceilingMat?: string | null; area: number; ceiling: number; walls: Map<string, number>; skirting: number; items: Map<string, number>; corners?: Map<string, number> }

/** The things of a floor that are counted, each with the room it stands in (null: outside every room). */
function placedItems(h: House, fi: number, rooms: FloorRooms[]): { item: Item; room: FloorRooms | null }[] {
  const f = h.floors[fi];
  return [...f.furniture, ...f.devices, ...f.lamps].filter((it) => it.kind !== 'listening').map((item) => {
    const p = pt(item);
    return { item, room: (p && rooms.find((r) => r.contains(p))) || null };
  });
}

/** The things behind an item line: those of `type` counted in the room `key` of `floor` ('' : outside every room).
 *  Without `floor`, in the whole house. For a list that selects what it counts. */
export function countedItems(h: House, type: string, floor?: string, key?: string): { floor: string; item: Item }[] {
  return h.floors.flatMap((f, fi) => {
    if (floor !== undefined && f.id !== floor) return [];
    const rooms = roomsOf(h, fi), label = key ? rooms.find((r) => f.rooms[r.ri].key === key)?.label : '';
    return placedItems(h, fi, rooms).filter((x) => x.item.type === type && (key === undefined || (x.room?.label ?? '') === label)).map((x) => ({ floor: f.id, item: x.item }));
  });
}

/** Measure every room: floor, wall faces by material (openings cut out), ceiling, skirting (not across doors), items by type. */
function measureRooms(h: House): Raw[] {
  const out: Raw[] = [];
  h.floors.forEach((f, fi) => {
    const rooms = roomsOf(h, fi), by = new Map<string, Raw>();
    for (const r of rooms) {
      const room = f.rooms[r.ri];
      by.set(r.label, { floor: f.id, key: room.key, name: room.name || room.key, floorMat: room.floor ?? null, ceilingMat: room.ceiling, area: r.area, ceiling: ceilingArea(h, f, room), walls: new Map(), skirting: 0, items: new Map() });
    }
    for (const face of wallFaces(h, fi, rooms)) {
      const bands = (face.wall.bands as Record<string, any[]> | undefined)?.[face.side] ?? [];
      const base = (face.wall.finish as Record<string, string> | undefined)?.[face.side] ?? face.wall.material ?? 'wall';
      // a low wall's top is painted too (#888): half of it counts to the room on each side
      const topHalf = face.wall.height === undefined ? 0 : (face.wall.line?.[2] ?? face.wall.thickness ?? 0.1) / 2, topMat = face.wall.material ?? 'wall';
      for (const s of face.samples) {
        const r = s.room && by.get(s.room);
        if (!r) continue;
        const cut = (z0: number, z1: number) => Math.max(0, z1 - z0) - s.open.reduce((t, [sl, hd]) => t + Math.max(0, Math.min(z1, hd) - Math.max(z0, sl)), 0);
        let rest = s.h;
        for (const b of bands) {
          if (s.at < (b.a ?? -Infinity) || s.at > (b.b ?? Infinity)) continue;
          const z = Math.max(0, cut(Math.max(0, b.z0 ?? 0), Math.min(face.H, b.z1 ?? face.H)));
          rest -= z;
          if (b.material && z > 0) r.walls.set(b.material, (r.walls.get(b.material) ?? 0) + z * s.dl);
        }
        if (rest > 0) r.walls.set(base, (r.walls.get(base) ?? 0) + rest * s.dl);
        if (topHalf && s.h > 0) r.walls.set(topMat, (r.walls.get(topMat) ?? 0) + topHalf * s.dl);
        if (s.h > 0.07 && !s.open.some(([sl]) => sl < 0.07)) r.skirting += s.dl;
      }
    }
    const outside = () => by.get('') ?? (by.set('', { floor: f.id, key: '', name: '(outside rooms)', floorMat: null, area: 0, ceiling: 0, walls: new Map(), skirting: 0, items: new Map() }), by.get('')!);
    if (f.walls.some((w) => w.corners)) for (const b of floorOptions(h, fi).corners ?? []) {   // #885: metres of each board
      const all = (outside().corners ??= new Map()), ref = `${b.material} ${Math.round(b.stock * 1000)} mm`;
      all.set(ref, (all.get(ref) ?? 0) + Math.max(...b.top) - b.z0);
    }
    for (const { item: it, room } of placedItems(h, fi, rooms)) {
      const target = (room && by.get(room.label)) || outside();
      target.items.set(it.type, (target.items.get(it.type) ?? 0) + 1);
    }
    out.push(...by.values());
  });
  return out;
}

/** Match `--room`: a key or name (any case), or `floor/key`. */
export const roomMatches = (r: { floor: string; key: string; name: string }, q: string) => {
  const s = q.toLowerCase();
  return r.key.toLowerCase() === s || r.name.toLowerCase() === s || `${r.floor}/${r.key}`.toLowerCase() === s;
};

export function quantities(raw: any, h: House, opts: { rooms?: string[] } = {}): Quantities {
  const P = pricesOf(raw), notes: string[] = [];
  let rooms = measureRooms(h);
  if (opts.rooms?.length) {
    rooms = rooms.filter((r) => opts.rooms!.some((q) => roomMatches(r, q)));
    for (const q of opts.rooms) if (!rooms.some((r) => roomMatches(r, q))) notes.push(`no room '${q}'`);
  }
  const shop = new Map<string, ShoppingLine & { sum: number | null; unitless?: boolean }>();
  const out: RoomQuantities[] = rooms.map((r) => {
    const lines: Line[] = [];
    const add = (kind: LineKind, ref: string, name: string, measure: number, measureUnit: Line['measureUnit'], e: Price | undefined) => {
      if (measure <= 0) return;
      const b = buy(kind, measure, measure, e, P);
      const cost = b.qty != null && b.price != null ? r2(b.qty * b.price) : null;
      lines.push({ kind, ref, name: e?.name ?? name, measure: r3(measure), measureUnit, qty: b.qty != null ? r3(b.qty) : null, unit: b.unit, price: b.price, cost, ...(b.note ? { note: b.note } : {}) });
      const k = `${kind}|${ref}|${b.unit}`;
      const s = shop.get(k) ?? { kind, ref, name: e?.name ?? name, unit: b.unit, need: 0, pack: e?.pack ?? null, packs: null, buy: null, price: b.price, cost: null, rooms: [], sum: 0 };
      s.sum = s.sum == null || b.qty == null ? null : s.sum + b.qty;
      if (!s.rooms.includes(r.name)) s.rooms.push(r.name);
      shop.set(k, s);
    };
    if (r.floorMat) add('floor', r.floorMat, r.floorMat, r.area, 'm2', P.materials?.[r.floorMat]);
    for (const [m, a] of [...r.walls].sort((x, y) => y[1] - x[1])) add('wall', m, m, a, 'm2', P.materials?.[m]);
    const own = r.ceilingMat;                            // a material of its own (#892): its price, else the price of ceilings
    if (r.ceiling > 0) add('ceiling', own || 'ceiling', own || 'Ceiling', r.ceiling, 'm2', (own && P.materials?.[own]) || P.ceiling);
    add('skirting', 'skirting', 'Skirting', r.skirting, 'm', P.skirting);
    for (const [ref, m] of [...r.corners ?? []].sort()) add('corner', ref, ref, m, 'm', P.corner_boards);
    for (const [t, n] of [...r.items].sort()) {
      const e = P.items?.[t], b = buy('item', n, n, e, P);
      lines.push({ kind: 'item', ref: t, name: e?.name ?? t, measure: n, measureUnit: 'pcs', qty: b.qty != null ? r3(b.qty) : null, unit: b.unit, price: b.price, cost: b.qty != null && b.price != null ? r2(b.qty * b.price) : null, ...(b.note ? { note: b.note } : {}) });
      const k = `item|${t}|${b.unit}`;
      const s = shop.get(k) ?? { kind: 'item' as const, ref: t, name: e?.name ?? t, unit: b.unit, need: 0, pack: e?.pack ?? null, packs: null, buy: null, price: b.price, cost: null, rooms: [], sum: 0 };
      s.sum = s.sum == null || b.qty == null ? null : s.sum + b.qty;
      if (!s.rooms.includes(r.name)) s.rooms.push(r.name);
      shop.set(k, s);
    }
    const priced = lines.filter((l) => l.cost != null);
    const wallArea = [...r.walls.values()].reduce((t, a) => t + a, 0);
    return {
      floor: r.floor, key: r.key, name: r.name, floorArea: r2(r.area), ceilingArea: r2(r.ceiling), skirtingLength: r2(r.skirting), wallArea: r2(wallArea),
      lines, cost: priced.length ? r2(priced.reduce((t, l) => t + l.cost!, 0)) : null,
    };
  });
  const shopping: ShoppingLine[] = [...shop.values()].map(({ sum, ...s }) => {
    const need = sum == null ? null : r3(sum);
    const packs = need != null && s.pack ? Math.ceil(need / s.pack - 1e-9) : null;
    const bought = need == null ? null : packs != null ? r3(packs * s.pack!) : need;
    return { ...s, need, packs, buy: bought, cost: bought != null && s.price != null ? r2(bought * s.price) : null };
  }).sort((a, b) => a.kind.localeCompare(b.kind) || a.ref.localeCompare(b.ref));
  const pricedShop = shopping.filter((s) => s.cost != null);
  const pricedRooms = out.filter((r) => r.cost != null);
  const sum = (k: 'floorArea' | 'ceilingArea' | 'skirtingLength' | 'wallArea') => r2(out.reduce((t, r) => t + r[k], 0));
  if (!P.currency && pricedRooms.length) notes.push('prices has no currency');
  return {
    version: 1, ...(P.currency ? { currency: P.currency } : {}), rooms: out,
    totals: { floorArea: sum('floorArea'), ceilingArea: sum('ceilingArea'), skirtingLength: sum('skirtingLength'), wallArea: sum('wallArea'), cost: pricedRooms.length ? r2(pricedRooms.reduce((t, r) => t + r.cost!, 0)) : null },
    shopping, shoppingCost: pricedShop.length ? r2(pricedShop.reduce((t, s) => t + s.cost!, 0)) : null, notes,
  };
}
