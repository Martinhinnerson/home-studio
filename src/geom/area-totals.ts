// The area totals people are asked for (#882), per building: living area (boarea), secondary area (biarea), gross area
// (bruttoarea) and footprint (byggnadsarea), by the measuring rules of the Swedish standard SS 21054 as public sources
// give them. The standard itself is not free to read; what each rule here rests on:
//   A  "Så mäter du din bostad" (SIS and Svensk Areamätning, 2012), the standard body's own summary of SS 21054:2009:
//      between the outer walls' insides; inner walls count, of a wall or shaft thicker than 30 cm 15 cm from each side;
//      rooms lower than 1.90 m do not count; under a sloping ceiling the floor with 1.90 m (at least 60 cm wide) and
//      60 cm more; stairs with their stairwell count on every floor; a floor wholly under the ground is secondary; one
//      partly under it is living within 6.00 m of an outer wall where the floor is level with or above the ground;
//      garage, boiler room, refuse room and a glazed veranda are secondary.
//   B  Skatteverket, "Så mäter du ditt småhus": the same rules, after SS 21054:2020.
//   C  Mark- och miljööverdomstolen P 14547-21, P 8395-19 (SS 21054:2020) and P 6928-17 (2009): the footprint is what
//      the building covers of the ground and what projects over it, if lower than 3 m above the ground and more than
//      0.5 m deep, or 3 to 5 m above it and more than 1.5 m deep; roofed terraces count.
//   D  Areabegrepp, Aneby kommun (2009): gross area is measured to the outsides, with the same 1.9 and 0.6 m.
// Not certain, so said to be approximate where the figures are shown: openings in a floor (SIS says the 2020 edition
// moved their width limit from 60 to 50 cm; here one wider than 0.5 m is not floor, and a hatch is), and the 10 cm of
// ground that is let by at an outer wall. An estimate, never a certified measurement. Pure: a normalized house in.
import type { Floor, House, P2, Rect, Room, Wall } from '../core/spec.ts';
import { toSite } from '../core/frame.ts';
import { buildingFigures, buildingNames } from './building-figures.ts';
import { wallSpan } from './plan-walls.ts';
import { roofFaces } from './roof.ts';
import { tidyOutline } from './room-geometry.ts';
import { solids } from './room-inside.ts';
import { inRing, rectsOutline } from './setbacks.ts';
import { groundFloorOf, stackFloors } from './settle.ts';
import { ceilingOf, roofFloor, type CeilingFn } from './site.ts';
import { areaOf, boundsOf, slabsMinus } from './site-shape.ts';
import { groundAt, solveTerrain } from './terrain.ts';

export const COUNTS = ['living', 'secondary', 'none'] as const;
export type Counts = (typeof COUNTS)[number];

const HEAD = 1.9, STRIP = 0.6, WALL_MAX = 0.3, FREE_DEPTH = 6, OPENING = 0.5, SOIL = 0.1;

export interface RoomCount {
  floor: string; key: string; name: string; src: string;
  /** what it counts as when the file says nothing; both: partly living, partly secondary (a floor partly under the ground) */
  auto: 'living' | 'secondary' | 'both';
  /** `counts_as` in the file */
  given?: Counts;
}
/** above: wholly above the ground; slope: partly under it; under: wholly. */
export type FloorStands = 'above' | 'slope' | 'under';
export interface FloorAreas { floor: string; stands: FloorStands; living: number; secondary: number; gross: number }
/** What the footprint has besides the ground floor. */
export interface FootprintPart { what: 'roof' | 'balcony' | 'floor'; name: string; area: number }
export interface AreaTotals {
  /** null: the main house */
  building: string | null;
  living: number; secondary: number; gross: number; footprint: number;
  floors: FloorAreas[];
  rooms: RoomCount[];
  footprintParts: FootprintPart[];
  /** angled: outer walls at an angle, or curved: measured from the rooms and walls; no-walls: a floor without outer walls, from its rooms */
  approximate: ('angled' | 'no-walls')[];
  /** the outline that limits and setbacks go by (building-figures.ts), when it is another number than `footprint` */
  limitFootprint?: { area: number; eaves: boolean };
  /** the gross area of building-figures.ts, which counts low floor too, when it is another number than `gross` */
  wholeGross?: number;
}

type Poly = P2[];
const r2 = (v: number) => Math.round(v * 100 + 1e-4) / 100 + 0;
const box = ([x0, y0, x1, y1]: Rect | number[]): Poly => [[x0!, y0!], [x1!, y0!], [x1!, y1!], [x0!, y1!]];
const minus = (a: Poly[], b: Poly[]): Poly[] => (a.length ? slabsMinus(a, b) : []);
/** What `a` and `b` share. */
const both = (a: Poly[], b: Poly[]): Poly[] => (a.length && b.length ? minus(a, minus(a, b)) : []);
/** The area of a union. */
const size = (a: Poly[]): number => (a.length ? areaOf(slabsMinus(a, [])) : 0);
const roomPolys = (r: Room): Poly[] => (r.points ? [tidyOutline(r.points)] : r.rects.map(box));

/** The convex outline round some points. */
function hull(points: P2[]): Poly {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: P2[]) => {
    const out: P2[] = [];
    for (const q of list) {
      while (out.length > 1) {
        const [a, b] = [out.at(-2)!, out.at(-1)!];
        if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 1e-12) break;
        out.pop();
      }
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half(p.reverse())];
}

/** The floor with 1.90 m under `ceil` in a box, and 60 cm more on every side. Scanned across x: where the scan line's
 *  ends change the change is searched out, so a straight slope comes out exact whichever way it runs. */
export function highFloor(ceil: CeilingFn, [x0, y0, x1, y1]: Rect): Poly[] {
  const step = 0.1, high = (x: number, y: number) => ceil(x, y) >= HEAD - 1e-9;
  const line = (x: number): [number, number][] => {
    const n = Math.max(1, Math.ceil((y1 - y0) / step)), out: [number, number][] = [];
    const edge = (lo: number, hi: number, rising: boolean) => {
      for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (high(x, m) === rising) hi = m; else lo = m; }
      return (lo + hi) / 2;
    };
    let from = high(x, y0) ? y0 : null, was = y0;
    for (let i = 1; i <= n; i++) {
      const y = y0 + ((y1 - y0) * i) / n, on = high(x, y);
      if (on && from === null) from = edge(was, y, true);
      else if (!on && from !== null) { out.push([from, edge(was, y, false)]); from = null; }
      was = y;
    }
    if (from !== null) out.push([from, y1]);
    return out;
  };
  type Piece = { a: number; b: number; l: [number, number]; r: [number, number] };
  const pieces: Piece[] = [];
  const between = (a: number, la: [number, number][], b: number, lb: [number, number][]): void => {
    if (!la.length && !lb.length) return;
    if (la.length === lb.length && la.every((s, i) => Math.abs(s[0] - lb[i]![0]) < 0.3 && Math.abs(s[1] - lb[i]![1]) < 0.3)) {
      la.forEach((l, i) => pieces.push({ a, b, l, r: lb[i]! }));
      return;
    }
    if (b - a < 1e-5) return;
    const m = (a + b) / 2, lm = line(m);
    between(a, la, m, lm); between(m, lm, b, lb);
  };
  const n = Math.max(1, Math.ceil((x1 - x0) / step));
  let a = x0, la = line(a);
  for (let i = 1; i <= n; i++) { const b = x0 + ((x1 - x0) * i) / n, lb = line(b); between(a, la, b, lb); a = b; la = lb; }
  // equal pieces beside each other are one
  const joined: Piece[] = [];
  const same = (p: [number, number], q: [number, number]) => Math.abs(p[0] - q[0]) < 1e-5 && Math.abs(p[1] - q[1]) < 1e-5;
  for (const p of pieces) {
    const last = joined.find((q) => Math.abs(q.b - p.a) < 1e-4 && same(q.l, q.r) && same(q.r, p.l) && same(p.l, p.r));
    if (last) last.b = p.b; else joined.push({ ...p });
  }
  // what hangs together must be 60 cm wide both ways
  const boxes = joined.map((p): Rect => [p.a, Math.min(p.l[0], p.r[0]), p.b, Math.max(p.l[1], p.r[1])]);
  const group = boxes.map((_, i) => i);
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i]!)));
  boxes.forEach((p, i) => { for (let j = 0; j < i; j++) { const q = boxes[j]!; if (p[0] <= q[2] + 1e-4 && q[0] <= p[2] + 1e-4 && p[1] <= q[3] && q[1] <= p[3]) group[find(i)] = find(j); } });
  const wide = (i: number) => {
    const b = boundsOf(boxes.filter((_, j) => find(j) === find(i)).map(box))!;
    return Math.min(b[2] - b[0], b[3] - b[1]) >= STRIP - 1e-6;
  };
  return joined.filter((_, i) => wide(i)).map((p) => hull(([[p.a, p.l[0]], [p.a, p.l[1]], [p.b, p.r[0]], [p.b, p.r[1]]] as P2[])
    .flatMap(([x, y]): P2[] => [[x - STRIP, y - STRIP], [x + STRIP, y - STRIP], [x + STRIP, y + STRIP], [x - STRIP, y + STRIP]])));
}

const slanted = (w: Wall) => w.angle !== undefined || w.arc !== undefined;
/** A quad in a wall's own directions (u along it, v across). */
function along(w: Wall, f: Floor, u0: number, u1: number, v0: number, v1: number): Poly {
  const s = wallSpan(w, f), c = Math.cos(s.theta), n = Math.sin(s.theta);
  return ([[u0, v0], [u1, v0], [u1, v1], [u0, v1]] as P2[]).map(([u, v]): P2 => [s.ox + u * c - v * n, s.oy + u * n + v * c]);
}

/** What a floor covers, to the outsides of its outer walls. */
function covered(f: Floor): { polys: Poly[]; how: 'exact' | 'angled' | 'no-walls' } {
  const outer = f.walls.filter((w) => w.outer);
  if (outer.length && !outer.some(slanted)) {
    const ring = rectsOutline(outer.map((w) => w.rect));
    if (ring) return { polys: [ring], how: 'exact' };
  }
  return { polys: [...f.rooms.flatMap(roomPolys), ...solids({ walls: f.walls }).map((s) => s.poly)], how: outer.length ? 'angled' : 'no-walls' };
}

/** A floor none of whose walls is marked as outer, though they go round its rooms: those with open air on one side are. */
function withOuter(f: Floor): Floor {
  if (!f.walls.length || f.walls.some((w) => w.outer || slanted(w))) return f;
  const ring = rectsOutline(f.walls.map((w) => w.rect)), rooms = f.rooms.flatMap(roomPolys);
  if (!ring || size(minus(rooms, [ring])) > 0.05) return f;
  const open = (w: Wall) => {
    const s = wallSpan(w, f), u = (s.start + s.end) / 2;
    return [1, -1].some((k) => !inRing(along(w, f, u, u, k * (s.half + 0.05), k * (s.half + 0.05))[0]!, ring));
  };
  return { ...f, walls: f.walls.map((w) => (open(w) ? { ...w, outer: true } : w)) };
}

/** Where a floor stands in the ground, and what of it lies within 6 m of an outer wall that is free of it. */
function inGround(house: House, f: Floor, polys: Poly[]): { stands: FloorStands; near: Poly[] } {
  const grid = solveTerrain(house.site), near: Poly[] = [];
  const outside = (p: P2) => !polys.some((q) => inRing(p, q));
  let free = 0, buried = 0;
  for (const w of f.walls) {
    if (!w.outer || w.arc) continue;
    const s = wallSpan(w, f), mid = (s.start + s.end) / 2;
    const at = (u: number, v: number): P2 => { const c = Math.cos(s.theta), n = Math.sin(s.theta); return [s.ox + u * c - v * n, s.oy + u * n + v * c]; };
    const out = [1, -1].find((k) => outside(at(mid, k * (s.half + 0.3))) && !outside(at(mid, -k * (s.half + 0.05))));
    if (out === undefined) continue;
    const clear = (u: number) => f.z >= (grid ? groundAt(grid, ...toSite(f.frame, at(u, out * (s.half + 0.3)))) : house.site.grade) - SOIL;
    const n = grid ? Math.max(1, Math.ceil((s.end - s.start) / 0.25)) : 1;
    let from = clear(s.start) ? s.start : null, was = s.start;
    const run = (a: number, b: number) => { free += b - a; near.push(along(w, f, a, b, -out * (s.half + FREE_DEPTH), out * s.half)); };
    for (let i = 1; i <= n; i++) {
      const u = s.start + ((s.end - s.start) * i) / n, on = clear(u);
      if (on !== (from !== null)) {
        let lo = was, hi = u;
        for (let k = 0; k < 20; k++) { const m = (lo + hi) / 2; if (clear(m) === on) hi = m; else lo = m; }
        if (on) { buried += lo - was; from = hi; } else { run(from!, lo); from = null; }
      }
      if (!on) buried += u - was;
      was = u;
    }
    if (from !== null) run(from, s.end);
  }
  return { stands: buried < 0.05 ? 'above' : free < 0.05 ? 'under' : 'slope', near };
}

/** The floor of a room inside the walls, with its share of the inner walls round it: half of each, at most 15 cm. */
function roomShare(f: Floor, r: Room, walls: Poly[]): Poly[] {
  const own = size(roomPolys(r));
  const inner = f.rooms.filter((o) => o !== r && size(roomPolys(o)) < own - 1e-6).flatMap(roomPolys);    // a store walled off in its outline
  const inside = minus(roomPolys(r), [...walls, ...inner]), out = [...inside];
  const near = boundsOf(inside);
  if (!near) return out;
  for (const w of f.walls) {
    if (w.outer || w.arc) continue;
    const [x0, y0, x1, y1] = w.rect;
    if (x0 > near[2] + 0.5 || x1 < near[0] - 0.5 || y0 > near[3] + 0.5 || y1 < near[1] - 0.5) continue;
    const s = wallSpan(w, f), d = Math.min(s.half, WALL_MAX / 2), n: P2 = [-Math.sin(s.theta), Math.cos(s.theta)];
    for (const k of [1, -1]) {
      const strip = along(w, f, s.start, s.end, Math.min(k * s.half, k * (s.half - d)), Math.max(k * s.half, k * (s.half - d)));
      out.push(...both([strip], inside.map((p) => p.map(([x, y]): P2 => [x - k * d * n[0], y - k * d * n[1]]))));
    }
  }
  return out;
}

/** What is not floor: the middle of walls and shafts thicker than 30 cm, and openings in the floor. */
function notFloor(f: Floor, outer: Poly[]): { cores: Poly[]; open: Poly[] } {
  const cores: Poly[] = [], open: Poly[] = [], half = WALL_MAX / 2;
  for (const w of f.walls) {
    if (w.outer || w.arc) continue;
    const s = wallSpan(w, f);
    if (s.t > WALL_MAX + 1e-6) cores.push(along(w, f, s.start, s.end, -s.half + half, s.half - half));
  }
  for (const b of f.blocks ?? []) {
    if (b.height !== null && b.height < HEAD) continue;                    // a plinth or a bench, not a shaft
    const [x0, y0, x1, y1] = boundsOf([b.points])!;
    if (Math.min(x1 - x0, y1 - y0) <= WALL_MAX + 1e-6) continue;
    const against = size(both([box([x0 - 0.02, y0 - 0.02, x1 + 0.02, y1 + 0.02])], outer)) > 1e-4;
    cores.push(against || !b.rect ? b.points : box([x0 + half, y0 + half, x1 - half, y1 - half]));
  }
  for (const w of f.wells ?? []) {
    if (w.kind !== 'void') continue;
    const [x0, y0, x1, y1] = boundsOf(w.rects.map(box))!;
    if (Math.min(x1 - x0, y1 - y0) > OPENING + 1e-6) open.push(...w.rects.map(box));
  }
  return { cores, open };
}

function floorAreas(house: House, floor: Floor, approximate: Set<'angled' | 'no-walls'>): { areas: FloorAreas; rooms: RoomCount[] } | null {
  const f = withOuter(floor);
  const { polys, how } = covered(f), bounds = boundsOf(polys);
  if (!bounds) return null;
  if (how !== 'exact') approximate.add(how);
  const walls = solids({ walls: f.walls, blocks: f.blocks }).map((s) => s.poly), outer = solids({ walls: f.walls.filter((w) => w.outer) }).map((s) => s.poly);
  const ceil = ceilingOf(floor, house)?.ceil;
  // without a slope all of it, or (a crawl space) none
  const tall = (a: Poly[]): Poly[] => (ceil ? both(a, high) : f.height >= HEAD - 1e-9 ? a : []);
  const high = ceil ? highFloor(ceil, bounds as Rect) : [];
  const { cores, open } = notFloor(f, outer);
  const gross = tall(minus(polys, open)), measured = tall(minus(polys, [...outer, ...cores, ...open]));
  const { stands, near } = inGround(house, f, polys);
  const dim = stands === 'above' ? [] : stands === 'under' ? measured : minus(measured, near);      // secondary unless a room says otherwise

  const share = new Map<Counts, Poly[]>(COUNTS.map((c) => [c, []]));
  const rooms = f.rooms.map((r): RoomCount => {
    const given = r.counts_as, own = given || stands === 'slope' ? roomShare(f, r, walls) : [];
    if (given) share.get(given)!.push(...own);
    let auto: RoomCount['auto'] = stands === 'under' ? 'secondary' : 'living';
    if (stands === 'slope') { const all = size(own), low = size(both(own, dim)); auto = low < 0.05 ? 'living' : low > all - 0.05 ? 'secondary' : 'both'; }
    return { floor: f.id, key: r.key, name: r.name, src: r.src, auto, ...(given ? { given } : {}) };
  });
  const none = share.get('none')!, marked = both(share.get('secondary')!, measured);
  const secondary = size([...minus(dim, [...share.get('living')!, ...none]), ...marked]);
  const living = size(measured) - size(both(none, measured)) - secondary;
  return { areas: { floor: f.id, stands, living: Math.max(0, living), secondary, gross: size(gross) }, rooms };
}

/** The parts of `over` outside `base` that count: a projection lower than 3 m above the ground and more than 0.5 m deep,
 *  or lower than 5 m and more than 1.5 m deep. `lowest`: the lowest point of a part, above the ground there. `stands`:
 *  it stands on posts of its own, so it counts where it does not reach the walls either. */
function projecting(over: Poly[], base: Poly[], lowest: (part: Poly) => number, stands: boolean): Poly[] {
  const turn = (p: Poly): Poly => p.map(([x, y]): P2 => [y, x]).reverse();
  const counted: Poly[] = [];
  const loose = [...minus(over, base)];
  for (let pass = 0; pass < 2; pass++) {                 // twice: the corner between two sides that count
    const from = [...base, ...counted], found: Poly[] = [];
    for (const flip of [false, true]) {
      const [a, b] = flip ? [over.map(turn), from.map(turn)] : [over, from];
      const holds = (p: P2) => b.some((q) => inRing(p, q));
      for (const s of minus(a, b)) {
        const ys = s.map((p) => p[1]), y0 = Math.min(...ys), y1 = Math.max(...ys), xs = s.map((p) => p[0]);
        if (y1 - y0 < 1e-6) continue;
        const depth = areaOf([s]) / (y1 - y0), y = (y0 + y1) / 2, x0 = Math.min(...xs), x1 = Math.max(...xs);
        if (!holds([x0 - 0.01, y]) && !holds([x1 + 0.01, y])) continue;
        const part = flip ? turn(s) : s, z = lowest(part);
        if ((z < 3 && depth > 0.5 + 1e-3) || (z <= 5 && depth > 1.5 + 1e-3)) found.push(part);
      }
    }
    if (!found.length) break;
    counted.push(...found);
  }
  if (stands) counted.push(...loose.filter((p) => lowest(p) <= 5));
  return counted;
}

function footprintOf(house: House, building: string | null): { area: number; parts: FootprintPart[] } {
  const base = groundFloorOf(house.floors, building, house.site);
  if (!base) return { area: 0, parts: [] };
  const grid = solveTerrain(house.site), all = [...covered(withOuter(base)).polys], parts: FootprintPart[] = [];
  const ground = (p: Poly): number => {
    if (!grid) return house.site.grade;
    const c: P2 = [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
    return groundAt(grid, ...toSite(base.frame, c));
  };
  const add = (what: FootprintPart['what'], name: string, over: Poly[], lowest: (p: Poly) => number, stands = false) => {
    const before = size(all);
    all.push(...projecting(over, [...all], (p) => lowest(p) - ground(p), stands));
    const area = r2(size(all) - before);
    if (area > 0) parts.push({ what, name, area });
  };
  for (const f of stackFloors(house.floors, building)) {
    if (f.z < base.z - 1e-6) continue;
    if (f !== base) add('floor', f.name ?? f.id, covered(withOuter(f)).polys, () => f.z);
    for (const b of f.balconies ?? []) add('balcony', b.name ?? '', [box(b.rect)], () => f.z - b.thickness);
  }
  for (const roof of house.site.roofs ?? []) {
    const f = roofFloor(roof, house);
    if (!f || (f.building ?? null) !== building) continue;
    let faces: ReturnType<typeof roofFaces>;
    try { faces = roofFaces({ ...house, site: { ...house.site, roofs: [{ ...roof, floor: f.id }] } }); } catch { continue; }
    if (!faces.length) continue;
    const z = (p: Poly) => Math.min(...p.map(([x, y]) => Math.max(...faces.filter((q) => { const b = boundsOf([q.poly])!; return x > b[0] - 0.01 && x < b[2] + 0.01 && y > b[1] - 0.01 && y < b[3] + 0.01; })
      .map((q) => q.plane.a * x + q.plane.b * y + q.plane.c), -Infinity)).map((v) => (v === -Infinity ? f.z + f.height : v)));
    add('roof', roof.name, faces.map((q) => q.poly), z, !!roof.posts);
  }
  return { area: size(all), parts };
}

const kept = new WeakMap<House, AreaTotals[]>();

/** Every building's area totals: the main house first. Counts what the house it is given holds: planned parts too,
 *  unless they are taken out first (house-parts.ts), as building-figures.ts does. */
export function areaTotals(house: House): AreaTotals[] {
  const had = kept.get(house);
  if (had) return had;
  const out = buildingNames(house).flatMap((building): AreaTotals[] => {
    const approximate = new Set<'angled' | 'no-walls'>();
    const each = stackFloors(house.floors, building).flatMap((f) => floorAreas(house, f, approximate) ?? []);
    if (!each.length) return [];
    const sum = (k: 'living' | 'secondary' | 'gross') => r2(each.reduce((s, e) => s + e.areas[k], 0));
    const foot = footprintOf(house, building), footprint = r2(foot.area), gross = sum('gross');
    if (covered(groundFloorOf(house.floors, building, house.site)!).how === 'angled') approximate.add('angled');
    const figures = buildingFigures(house, building), limit = figures?.footprint ?? null, whole = figures?.grossArea ?? null;
    return [{
      building, living: sum('living'), secondary: sum('secondary'), gross, footprint,
      floors: each.map(({ areas: a }) => ({ ...a, living: r2(a.living), secondary: r2(a.secondary), gross: r2(a.gross) })),
      rooms: each.flatMap((e) => e.rooms), footprintParts: foot.parts, approximate: [...approximate],
      ...(limit !== null && Math.abs(limit - footprint) > 0.05 ? { limitFootprint: { area: limit, eaves: figures!.eavesCounted } } : {}),
      ...(whole !== null && Math.abs(whole - gross) > 0.05 ? { wholeGross: whole } : {}),
    }];
  });
  kept.set(house, out);
  return out;
}

/** Rooms that nothing is said about and whose names are those of rooms the rules always count as secondary (garage, boiler
 *  room, refuse room, glazed veranda), but count as living now. For a question to the person, never for the sums. */
export function askAbout(totals: AreaTotals): RoomCount[] {
  const SECONDARY = /garage|carport|pannrum|boiler|furnace|soprum|sophus|refuse|bin room|uterum|glasveranda|inglasad|sun ?room|conservatory|glazed/i;
  return totals.rooms.filter((r) => !r.given && r.auto !== 'secondary' && SECONDARY.test(r.name));
}
