// B8 (#231) · Renovation phases, derived from an alternative. The existing house is the house file as it stands
// (phase `existing`); the proposed house is the alternative taken onto it (alt adopt's merge, nothing written).
// Per element: in the existing house but not in the proposed one -> `demolish`; in the proposed one only -> `new`;
// changed -> both (the old one demolished, the new one built). A wall counts as changed when its geometry, material
// or thickness changes (a new finish, a band of tiles or an id alone is no demolition: finishes are wall properties).
// Openings are compared per wall by position and kind: a moved or resized opening is a removed one plus a new one.
// Nothing is stored and nothing is written: the existing house (its build, its twin and its HA bindings) stays as it
// is until the alternative is adopted. Pure: house texts in, marks and quantities out.
import { areaWord, imperial, showArea, showLength } from './display-units.ts';
import { leafHeight } from '../geom/openings.ts';
import { parse } from 'yaml';
import { elements } from './alternatives.ts';
import { loadHouse, problemText } from './index.ts';
import { LISTS } from './normalize.ts';
import type { Floor, House, Opening, Wall } from './spec.ts';
import { roomArea, wallLength } from './compare-alts.ts';
import { wallHeight } from './wall-top.ts';

export type Phase = 'existing' | 'demolish' | 'new';
export type PhaseView = 'existing' | 'demolition' | 'proposed';

/** What a drawing marks in one phase, by the normalized house's ids: walls and items by `src` ("main.walls[2]"),
 *  openings as `<wall src>:<index in wall.ops>` (in `demolish`, also every opening of a demolished wall), rooms as `<floor id>/<room key>`. */
export interface PhaseMarks { walls: string[]; openings: string[]; rooms: string[]; items: string[] }

export interface WallQty { material: string; thickness: number; count: number; length: number; area: number }
export interface OpeningRow { floor: string; wall: string; kind: Opening['kind']; width: number; height: number }
export interface RoomRow { floor: string; key: string; name: string; existing: number | null; proposed: number | null; delta: number }
export interface ItemRow { floor: string; uid: string; type: string; name: string }

export interface Renovation {
  existing: House;
  proposed: House;
  demolish: PhaseMarks;        // marks on the existing house
  added: PhaseMarks;           // marks on the proposed house
  walls: { demolish: WallQty[]; new: WallQty[] };
  openings: { removed: OpeningRow[]; added: OpeningRow[] };
  rooms: RoomRow[];            // only rooms whose floor area changes (gone: proposed null; new: existing null)
  items: { removed: ItemRow[]; added: ItemRow[] };
  totals: {
    wallsDemolished: { length: number; area: number }; wallsNew: { length: number; area: number };
    openingsRemoved: number; openingsAdded: number;
    floorArea: { existing: number; proposed: number; delta: number };
  };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const thick = (w: Wall) => w.thickness ?? w.line?.[2] ?? Math.min(w.rect[2] - w.rect[0], w.rect[3] - w.rect[1]);
const wallSig = (w: Wall) => JSON.stringify([w.line?.slice(0, 2), r3(thick(w)), w.material, w.outer, w.height ?? w.top ?? null, w.angle ?? null, w.origin ?? null, w.length ?? null]);
const opSig = (o: Opening) => JSON.stringify([o.a, o.b, o.kind, o.sill ?? null, o.head ?? null, o.shape ?? null]);
const opHeight = (o: Opening, f: Floor) => (o.kind === 'window' ? o.head ?? f.head : o.kind === 'door' ? leafHeight(o.head, f) : o.head ?? f.door_height) - (o.sill ?? (o.kind === 'window' ? f.sill : 0));

function load(text: string, what: string, dir?: string): House {
  const l = loadHouse(text, { dir, lenient: true });
  if (l.problems.length) throw Error(`${what}: ${problemText(l.problems)}`);
  return l.house;
}

/** The normalized element an alternatives element key points at: a wall by its path, a room by key, an item by uid. */
function locate(house: House, path: (string | number)[]): { floor: Floor; wall?: Wall } | null {
  const floor = house.floors[path[1] as number];
  if (!floor) return null;
  if (path[2] === 'walls' && path.length === 4) return { floor, wall: floor.walls.find((w) => w.src === `${floor.id}.walls[${path[3]}]`) };
  return { floor };
}

function addWallQty(list: WallQty[], w: Wall, f: Floor) {
  const t = r3(thick(w)), len = wallLength(w);
  let q = list.find((x) => x.material === w.material && x.thickness === t);
  if (!q) list.push(q = { material: w.material, thickness: t, count: 0, length: 0, area: 0 });
  q.count++; q.length = r3(q.length + len); q.area = r3(q.area + len * wallHeight(w, f));
}

const empty = (): PhaseMarks => ({ walls: [], openings: [], rooms: [], items: [] });

/** The renovation from `existingText` (the house as it stands) to `proposedText` (the alternative taken onto it). */
export function renovation(existingText: string, proposedText: string, opts: { dir?: string } = {}): Renovation {
  const existing = load(existingText, 'the existing house', opts.dir), proposed = load(proposedText, 'the proposed house', opts.dir);
  const before = parse(existingText), E = elements(before), P = elements(parse(proposedText), before);
  const demolish = empty(), added = empty();
  const walls = { demolish: [] as WallQty[], new: [] as WallQty[] };
  const openings = { removed: [] as OpeningRow[], added: [] as OpeningRow[] };
  const opRow = (f: Floor, w: Wall, o: Opening): OpeningRow => ({ floor: f.id, wall: w.src, kind: o.kind, width: r3(o.b - o.a), height: r3(opHeight(o, f)) });
  // a demolished wall's openings go with it: marked too, so the demolition plan draws them as removed, not as doors
  const gone = (f: Floor, w: Wall) => {
    demolish.walls.push(w.src); addWallQty(walls.demolish, w, f);
    w.ops.forEach((o, i) => { demolish.openings.push(`${w.src}:${i}`); openings.removed.push(opRow(f, w, o)); });
  };
  const built = (f: Floor, w: Wall) => { added.walls.push(w.src); addWallQty(walls.new, w, f); for (const o of w.ops) openings.added.push(opRow(f, w, o)); };

  // walls (their openings ride along: elements() keys openings apart, but they are compared here by geometry)
  const isWall = (k: string, e: { path: (string | number)[]; parent?: string }) => !e.parent && e.path[2] === 'walls' && e.path.length === 4 && !k.startsWith('top/');
  for (const [k, e] of E) {
    if (!isWall(k, e)) continue;
    const a = locate(existing, e.path), pe = P.get(k), b = pe ? locate(proposed, pe.path) : null;
    if (!a?.wall) continue;
    if (!b?.wall) { gone(a.floor, a.wall); continue; }
    if (wallSig(a.wall) !== wallSig(b.wall)) { gone(a.floor, a.wall); built(b.floor, b.wall); continue; }
    // the same wall: which openings differ
    const before = a.wall.ops.map(opSig), after = b.wall.ops.map(opSig);
    a.wall.ops.forEach((o, i) => { if (!after.includes(before[i])) { demolish.openings.push(`${a.wall!.src}:${i}`); openings.removed.push(opRow(a.floor, a.wall!, o)); } });
    b.wall.ops.forEach((o, i) => { if (!before.includes(after[i])) { added.openings.push(`${b.wall!.src}:${i}`); openings.added.push(opRow(b.floor, b.wall!, o)); } });
  }
  for (const [k, e] of P) {
    if (!isWall(k, e) || E.has(k)) continue;
    const b = locate(proposed, e.path);
    if (b?.wall) built(b.floor, b.wall);
  }

  // rooms, by floor and key
  const roomMap = (h: House) => new Map(h.floors.flatMap((f) => f.rooms.map((r) => [`${f.id}/${r.key}`, { f, r, area: roomArea(f, r) }] as const)));
  const re = roomMap(existing), rp = roomMap(proposed), rooms: RoomRow[] = [];
  for (const [k, x] of re) {
    const y = rp.get(k);
    if (!y) { demolish.rooms.push(k); rooms.push({ floor: x.f.id, key: x.r.key, name: x.r.name || x.r.key, existing: r2(x.area), proposed: null, delta: r2(-x.area) }); }
    else if (Math.abs(y.area - x.area) > 0.005) rooms.push({ floor: x.f.id, key: x.r.key, name: y.r.name || x.r.key, existing: r2(x.area), proposed: r2(y.area), delta: r2(y.area - x.area) });
  }
  for (const [k, y] of rp) if (!re.has(k)) { added.rooms.push(k); rooms.push({ floor: y.f.id, key: y.r.key, name: y.r.name || y.r.key, existing: null, proposed: r2(y.area), delta: r2(y.area) }); }

  // items (furniture, devices, lamps), by uid
  const itemMap = (h: House) => new Map(h.floors.flatMap((f) => LISTS.flatMap((l) => ((f as any)[l] ?? []) as any[]).map((it) => [it.uid as string, { f, it }] as const)));
  const ie = itemMap(existing), ip = itemMap(proposed), items = { removed: [] as ItemRow[], added: [] as ItemRow[] };
  const itemRow = (f: Floor, it: any): ItemRow => ({ floor: f.id, uid: it.uid, type: it.type, name: it.name ?? it.uid });
  for (const [u, x] of ie) if (!ip.has(u)) { demolish.items.push(x.it.src); items.removed.push(itemRow(x.f, x.it)); }
  for (const [u, y] of ip) if (!ie.has(u)) { added.items.push(y.it.src); items.added.push(itemRow(y.f, y.it)); }

  const sum = (l: WallQty[]) => ({ length: r3(l.reduce((s, q) => s + q.length, 0)), area: r3(l.reduce((s, q) => s + q.area, 0)) });
  const floorArea = (h: House) => r2(h.floors.reduce((s, f) => s + f.rooms.reduce((t, r) => t + roomArea(f, r), 0), 0));
  const fe = floorArea(existing), fp = floorArea(proposed);
  return {
    existing, proposed, demolish, added, walls, openings, rooms, items,
    totals: {
      wallsDemolished: sum(walls.demolish), wallsNew: sum(walls.new),
      openingsRemoved: openings.removed.length, openingsAdded: openings.added.length,
      floorArea: { existing: fe, proposed: fp, delta: r2(fp - fe) },
    },
  };
}

/** The quantities as plain text. */
export function renovationText(r: Renovation): string {
  const L: string[] = [], m = (n: number) => n.toFixed(2), ml = (n: number) => showLength(n), ma = (n: number) => showArea(n);
  const wallLines = (title: string, l: WallQty[], t: { length: number; area: number }) => {
    L.push(`${title}: ${ml(t.length)}, ${ma(t.area)} (gross, floor height)`);
    for (const q of l) L.push(`  ${q.material} ${showLength(q.thickness, (v) => `${Math.round(v * 1000)} mm`)}: ${q.count} wall${q.count === 1 ? '' : 's'}, ${ml(q.length)}, ${ma(q.area)}`);
  };
  wallLines('Walls demolished', r.walls.demolish, r.totals.wallsDemolished);
  wallLines('Walls new', r.walls.new, r.totals.wallsNew);
  const ops = (title: string, l: OpeningRow[]) => {
    L.push(`${title}: ${l.length}`);
    for (const o of l) L.push(`  ${o.kind} ${imperial() ? `${showLength(o.width)} x ${showLength(o.height)}` : `${Math.round(o.width * 1000)} x ${Math.round(o.height * 1000)} mm`} in ${o.wall}`);
  };
  ops('Openings removed', r.openings.removed);
  ops('Openings added', r.openings.added);
  L.push(`Floor area: ${imperial() ? ma(r.totals.floorArea.existing) : m(r.totals.floorArea.existing)} -> ${ma(r.totals.floorArea.proposed)} (${r.totals.floorArea.delta >= 0 ? '+' : ''}${imperial() ? ma(r.totals.floorArea.delta) : m(r.totals.floorArea.delta)})`);
  for (const x of r.rooms) L.push(`  ${x.floor}/${x.name}: ${x.existing == null ? 'new' : imperial() ? ma(x.existing) : m(x.existing)} -> ${x.proposed == null ? `gone ${areaWord()}` : ma(x.proposed)} (${x.delta >= 0 ? '+' : ''}${imperial() ? ma(x.delta) : m(x.delta)})`);
  if (r.items.removed.length || r.items.added.length) L.push(`Items removed: ${r.items.removed.length}, added: ${r.items.added.length}`);
  return L.join('\n');
}

/** For JSON: without the two loaded houses. */
export function renovationJson(r: Renovation) {
  const { existing: _e, proposed: _p, ...rest } = r;
  return rest;
}
