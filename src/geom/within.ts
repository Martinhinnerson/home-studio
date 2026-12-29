// The building round the home (#917, site.within) as plain data for twin.json and the views: its storeys in the home's
// own numbers, and on the home's storeys the part that is the home's own. geom/within-mesh.ts makes the shape of it.
//
// What is taken out of a storey: the home's walls and rooms, with a hair round them so no two faces share a plane;
// its balconies and the decks held at its floor (a loggia inside the outline); and, where the building's wall stands
// less than a metre outside the home's, the strip between them, so it never covers the home's windows.
import type { Floor, House, Opening, P2, Rect } from '../core/spec.ts';
import { mainFloors } from '../core/outbuild.ts';
import { withinStoreys } from '../core/within.ts';
import { LOOK_IN, type Look } from '../core/within-lay.ts';
import { wallOutline } from './arc.ts';
import { lookupStyle } from './opening-styles.ts';
import { wallFrame } from './openings.ts';
import { outwardNormal } from './outer-side.ts';
import { areaMinus, areaOf, ccw, inside, type P } from './site-shape.ts';
import { siteSurface } from './cut-fill.ts';
import { withinBlocks, type WithinData } from './within-mesh.ts';
import { openingOrder } from '../core/file-places.ts';

const HAIR = 0.02, STRIP = LOOK_IN;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const rectRing = ([x0, y0, x1, y1]: Rect): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** How far from a point along a direction the outline is left; Infinity when the point is not inside it. */
function reach(p: P2, dir: P2, ring: P[]): number {
  if (!inside(p, ring)) return Infinity;
  let best = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!, ex = b[0] - a[0], ey = b[1] - a[1], den = dir[0] * ey - dir[1] * ex;
    if (Math.abs(den) < 1e-9) return;
    const qx = a[0] - p[0], qy = a[1] - p[1], t = (qx * ey - qy * ex) / den, s = (qx * dir[1] - qy * dir[0]) / den;
    if (t > -1e-6 && s >= -1e-6 && s <= 1 + 1e-6) best = Math.min(best, Math.max(0, t));
  });
  return best;
}

/** A stretch of an outer wall's outside: its ends on the outer face and the way out. */
function faces(f: Floor): { a: P2; b: P2; n: P2; ops: [P2, P2][] }[] {
  return f.walls.filter((w) => w.outer && !w.arc).map((w) => {
    const n = outwardNormal(f, w), [x0, y0, x1, y1] = w.rect;
    if (w.angle != null && w.origin && w.length != null) {
      const t = (w.thickness ?? 0.2) / 2, r = w.angle * Math.PI / 180, u: P2 = [Math.cos(r), Math.sin(r)];
      const at = (s: number): P2 => [w.origin![0] + u[0] * s + n[0] * t, w.origin![1] + u[1] * s + n[1] * t];
      return { a: at(-t), b: at(w.length + t), n, ops: w.ops.map((o): [P2, P2] => [at(o.a), at(o.b)]) };
    }
    const at = (s: number): P2 => (w.horiz ? [s, n[1] > 0 ? y1 : y0] : [n[0] > 0 ? x1 : x0, s]);
    return { a: at(w.horiz ? x0 : y0), b: at(w.horiz ? x1 : y1), n, ops: w.ops.map((o): [P2, P2] => [at(o.a), at(o.b)]) };
  });
}

/** A home's floor under the open sky: its balconies, and the decks held at its level. */
function openAir(house: House, f: Floor): P[][] {
  return [...(f.balconies ?? []).map((b) => rectRing(b.rect)),
    ...(house.site.features ?? []).filter((x) => (x.type === 'deck' || x.type === 'terrace') && x.level === f.id).map((x) => ccw(x.points as P[]))];
}

/** What a floor of the home takes of its storey, as outlines that may overlap. */
function homeTakes(house: House, f: Floor, ring: P[]): P[][] {
  const out: P[][] = [];
  for (const w of f.walls) out.push(ccw(wallOutline(w, HAIR) as P[]));
  for (const r of f.rooms) { if (r.points?.length) out.push(ccw(r.points as P[])); else for (const q of r.rects) out.push(rectRing(q)); }
  out.push(...openAir(house, f));
  for (const s of faces(f)) {
    const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), n = Math.max(1, Math.round(len / 0.5));
    let far = 0;
    for (let i = 0; i < n; i++) {
      const k = (i + 0.5) / n, p: P2 = [s.a[0] + (s.b[0] - s.a[0]) * k + s.n[0] * 0.001, s.a[1] + (s.b[1] - s.a[1]) * k + s.n[1] * 0.001], d = reach(p, s.n, ring);
      if (d < STRIP) far = Math.max(far, d);
    }
    if (far > 0.002) { const o = far + 0.05; out.push(ccw([[s.a[0], s.a[1]], [s.b[0], s.b[1]], [s.b[0] + s.n[0] * o, s.b[1] + s.n[1] * o], [s.a[0] + s.n[0] * o, s.a[1] + s.n[1] * o]])); }
  }
  return out.map((p) => p.map(([x, y]): P => [r3(x), r3(y)]));
}

const kept = new WeakMap<House, WithinData | null>();
/** The building round the home, or null for a house that is in none. */
export function withinData(house: House): WithinData | null {
  const have = kept.get(house);
  if (have !== undefined) return have;
  const w = house.site.within;
  if (!w) { kept.set(house, null); return null; }
  const ring = ccw(w.outline as P[]), own = mainFloors(house.floors), byId = new Map(own.map((f) => [f.id, f]));
  const storeys = withinStoreys(w, house.floors).map((s): WithinData['storeys'][number] => ({ z: s.z, h: s.height,
    ...(s.home.length ? { home: s.home, cut: s.home.flatMap((id) => homeTakes(house, byId.get(id)!, ring)) } : {}), ...(s.attic ? { attic: true as const } : {}) }));
  // where the building goes on over the home, it goes on from the home's own ceiling
  storeys.forEach((s, i) => { if (s.home && !s.attic && !storeys[i + 1]?.home) s.top = r3(Math.max(...s.home.map((id) => { const f = byId.get(id)!; return f.z + f.height + HAIR - s.z; }))); });
  const surface = siteSurface(house.site), low = Math.min(house.site.grade, ...ring.map((p) => surface(p[0], p[1])));
  // over the home's top floor the building's roof gives way to a roof of the home's own, and to floors that reach up into it
  const attic = storeys.filter((s) => s.attic).flatMap((s) => s.cut ?? []), top = storeys.filter((s) => !s.attic).at(-1)!;
  const roofs = top.home || attic.length ? house.site.roofs.filter((r) => !r.posts && (!r.floor || byId.has(r.floor)) && r.rect) : [];
  const box = house.site.footprint, big = roofs.filter((r) => areaOf(areaMinus([rectRing(box)], [rectRing(r.rect!)])) < 0.5 * areaOf([rectRing(box)]));
  const cut = [...attic, ...big.map((r) => { const o = r.overhang ?? 0, [x0, y0, x1, y1] = r.rect!; return rectRing([x0 - o, y0 - o, x1 + o, y1 + o]); })];
  const data: WithinData = {
    outline: w.outline as P[], base: r3(low - 0.1), storeys,
    roof: { ...w.roof, ...(cut.length ? { cut } : {}) },
    windows: w.windows, color: w.color,
  };
  kept.set(house, data);
  return data;
}

/** Whether the building shades a ray (the sun studies). Null for a home that is in none. */
export function withinShade(house: House): ReturnType<typeof withinBlocks> | null {
  const d = withinData(house);
  return d && withinBlocks(d);
}

/** Whether a building of the map (site.context) is the one the home is in, so that it is not drawn twice. */
export function sameBuilding(within: readonly P2[], other: readonly P2[]): boolean {
  if (other.length < 3 || within.length < 3) return false;
  const a = [ccw([...within] as P[])], b = [ccw([...other] as P[])], least = Math.min(areaOf(a), areaOf(b));
  return least > 0 && (areaOf(b) - areaOf(areaMinus(b, a))) / least > 0.5;
}

/** The windows in the home's straight outer walls, each with its way out. */
export function homeWindows(house: House): (Look & { floor: string; src: string })[] {
  const out: (Look & { floor: string; src: string })[] = [];
  for (const f of mainFloors(house.floors)) {
    const walls = f.walls.filter((x) => x.outer && !x.arc);
    faces(f).forEach((s, i) => walls[i]!.ops.forEach((o, k) => {
      if (o.kind !== 'window') return;
      const [p, q] = s.ops[k]!;
      out.push({ floor: f.id, src: o.src ?? `${walls[i]!.src}.openings[${k}]`, at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], n: s.n });
    }));
  }
  return out;
}

/** How deep the building stands before a point on a wall's outside, straight out: over a balcony there is only air. No
 *  more than `most` is measured. */
function buildingBefore(m: P2, n: P2, ring: P[], open: P[][], most: number): number {
  const d = reach(m, n, ring), step = 0.05;
  if (d === Infinity) return 0;
  if (!open.length) return Math.min(d, most);
  let solid = 0;
  for (let t = step / 2; t < d && solid < most; t += step) if (!open.some((o) => inside([m[0] + n[0] * t, m[1] + n[1] * t], o))) solid += step;
  return solid;
}

/** A door one goes out into the open by: onto a balcony, or one that is a window too (glass from edge to edge, or a
 *  sliding pair). Any other door of a home in a building may well lead to its stairs. */
function outdoorDoor(house: House, op: Opening, out: P2, open: P[][]): boolean {
  if (open.some((o) => inside(out, o))) return true;
  const st = op.style ? lookupStyle(op.style, house.openingStyles) : undefined;
  return st?.kind === 'door' && (st.slide === 'patio' || (st.bands.length > 0 && st.bands.every((b) => b.fill === 'glass')));
}

export interface FacingInside { floor: string; src: string; kind: 'window' | 'door'; at: P2 }
/** The home's windows that look into the building instead of out, and with `doors` its balcony doors that do. `raw`: the
 *  file, for the reference of an opening its wall does not list in order. */
export function facingInside(house: House, { doors = false, raw }: { doors?: boolean; raw?: any } = {}): FacingInside[] {
  const w = house.site.within;
  if (!w) return [];
  const ring = ccw(w.outline as P[]), out: FacingInside[] = [];
  for (const f of mainFloors(house.floors)) {
    const walls = f.walls.filter((x) => x.outer && !x.arc), open = openAir(house, f), given = raw?.floors?.find((x: any) => x?.id === f.id)?.walls;
    faces(f).forEach((s, i) => {
      const wall = walls[i]!, wi = Number(/\.walls\[(\d+)\]$/.exec(wall.src)?.[1] ?? 0), sign = wallFrame(wall, wi).sign;
      // wall.ops goes along the axis, the file's order is the reference (as core/sun-table.ts)
      const ops: any[] = Array.isArray(given?.[wi]?.openings) ? given[wi].openings : [];
      const order = ops.length === wall.ops.length || wall.ops.some((o) => o.src) ? openingOrder(wall, ops, sign)
        : wall.ops.map((_, j) => (sign > 0 ? j : wall.ops.length - 1 - j));
      wall.ops.forEach((o, k) => {
        if (o.kind === 'open' || (o.kind === 'door' && !doors)) return;
        const [p, q] = s.ops[k]!, off = (d: number): P2 => [(p[0] + q[0]) / 2 + s.n[0] * d, (p[1] + q[1]) / 2 + s.n[1] * d];
        if (o.kind === 'door' && !outdoorDoor(house, o, off(0.3), open)) return;
        if (buildingBefore(off(0.01), s.n, ring, open, STRIP) >= STRIP - 1e-6) out.push({ floor: f.id, src: `${wall.src}.openings[${order[k]}]`, kind: o.kind, at: off(0.01) });
      });
    });
  }
  return out;
}

/** Where the home stands out of its building the farthest, by its walls and rooms (a balcony hangs outside as it should):
 *  the distance to the outline, metres. Null for a home that is all inside, or in no building. */
export function homeOutside(house: House): { floor: string; at: P2; by: number } | null {
  const w = house.site.within;
  if (!w) return null;
  const ring = ccw(w.outline as P[]);
  const away = (p: P2) => Math.min(...ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!, ex = b[0] - a[0], ey = b[1] - a[1], l = ex * ex + ey * ey;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l)) : 0;
    return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t);
  }));
  let worst: { floor: string; at: P2; by: number } | null = null;
  for (const f of mainFloors(house.floors)) {
    const parts = [...f.walls.map((x) => wallOutline(x) as P[]), ...f.rooms.flatMap((r) => (r.points?.length ? [r.points as P[]] : r.rects.map(rectRing)))];
    for (const ps of parts) ps.forEach((a, i) => {
      const b = ps[(i + 1) % ps.length]!, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25));
      for (let k = 0; k < n; k++) {
        const p: P2 = [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n];
        if (inside(p, ring)) continue;
        const by = away(p);
        if (by > 1e-3 && by > (worst?.by ?? 0) + 1e-6) worst = { floor: f.id, at: [r3(p[0]), r3(p[1])], by };
      }
    });
  }
  return worst && { ...(worst as { floor: string; at: P2; by: number }), by: r3((worst as { by: number }).by) };
}
