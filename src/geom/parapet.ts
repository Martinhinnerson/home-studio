// A flat roof's parapet (#881): the outer walls carried up past the roof, in place of an overhang, with a capping on
// top. Worked out from the roof's outline (the walls it covers) and the walls under it each time:
//
// - Its outside is the wall's: the same facade layer, in the wall's own facade, paint or band, in the same plane, from
//   where the facade under it ends. It is as thick as the wall.
// - Corners are mitred, also inner ones and those between walls at an angle; a curved wall's facets are the wall's own.
// - The capping is one ring, a little wider than the parapet on both sides.
// - No parapet along an edge that stands `against` a wall, nor where another floor's wall rises over the edge: the roof
//   goes up to that wall there, and the parapet beside it ends at it.
// - An edge with no wall under it (a carport, a roof past its walls) has a parapet of its own, FREE thick.
// Pure: roof.ts builds it, section.ts cuts it, sun-study.ts lets it shade.
import type { Floor, House, P2, Rect, Roof, Side, Wall } from '../core/spec.ts';
import { frameKey, type SiteFrame } from '../core/frame.ts';
import { floorOver, SLAB_MAX, stackOf } from '../core/outbuild.ts';
import { wallTop } from '../core/wall-top.ts';
import { arcLocal, wallEnds } from './arc.ts';
import { Mesh, signedArea, type V3 } from './mesh.ts';
import type { Material, Materials } from './materials.ts';
import { growOutline } from './roof-outline.ts';
import { convexPieces } from './roof-faces.ts';
import { ceilingOf, outerBox, roofFloor } from './site.ts';

/** A flat roof's thickness: its surface is this much over its eaves. */
export const FLAT = 0.25;
/** The capping's thickness, and how far it stands out past the parapet on both sides. */
export const CAP = 0.04, LIP = 0.03;
/** The facade layer outside a wall (floor.ts clad()). */
const SKIN = 0.04;
/** A parapet's thickness where no wall stands under it. */
const FREE = 0.2;
/** The roof reaches this far in under the parapet's inside, so that no crack shows. */
const TUCK = 0.01;

/** A stretch of an edge that has a parapet: metres along the edge. */
export interface ParapetRun { a: number; b: number; /** the wall under it */ src?: string; /** null: no wall under it to take it from */ material: string | null; /** where it starts, above the floor */ z0: number }
interface Edge { p: P2; u: P2; n: P2; length: number; open: boolean; skin: number; thick: number; arc?: { centre: P2; sign: number }; runs: ParapetRun[] }
export interface ParapetShape {
  edges: Edge[]; points: P2[];
  /** heights above the floor: the roof's underside and surface, the parapet under its capping, the capping's top */
  eave: number; surface: number; under: number; top: number;
}

const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const along = (p: P2, u: P2, s: number, n: P2, o: number): P2 => [p[0] + u[0] * s + n[0] * o, p[1] + u[1] * s + n[1] * o];
const sideOf = (n: P2): Side => (Math.abs(n[0]) > Math.abs(n[1]) ? (n[0] > 0 ? 'e' : 'w') : n[1] > 0 ? 'n' : 's');
const boxPoints = ([x0, y0, x1, y1]: Rect): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** How high the facade (or the bare wall) under a parapet goes: floor.ts floorOptions() skinTop. */
function wallUpTo(house: House, floor: Floor, w: Wall): number {
  if (!floor.facade) return wallTop(w, floor);
  if (w.top != null) return Math.max(floor.height, w.top);
  const floors = house.floors.map((f) => ({ id: f.id, building: f.building, z: f.z, walls: f.walls.filter((x) => x.outer) })), own = floors.find((f) => f.id === floor.id)!;
  const next = floorOver(floors, own)?.z ?? stackOf(floors, own).map((f) => f.z).filter((z) => z > floor.z + 1e-6).sort((a, b) => a - b)[0];
  return next !== undefined && next - floor.z - floor.height <= SLAB_MAX + 1e-3 ? Math.max(floor.height, next - floor.z) : floor.height;
}

/** Where a wall's outer face runs along an edge, metres along it; null when it does not. */
function under(w: Wall, e: Edge): { from: number; to: number; thick: number; at: (s: number) => number; face: string; arc?: Edge['arc'] } | null {
  if (w.arc) {
    const m = arcLocal(w.arc, along(e.p, e.u, e.length / 2, e.n, 0)), t = w.thickness ?? 0.3;
    if (Math.abs(Math.abs(m.v) - t / 2) > 0.03 || m.u < -1e-3 || m.u > w.arc.length + 1e-3) return null;
    const c = w.arc.centre as P2, mid = along(e.p, e.u, e.length / 2, e.n, 0);
    const us = [e.p, along(e.p, e.u, e.length, e.n, 0)].map((q) => arcLocal(w.arc!, q).u);
    return { from: 0, to: e.length, thick: t, at: (s) => us[0]! + (us[1]! - us[0]!) * (s / e.length), face: m.v > 0 ? 'left' : 'right',
      arc: { centre: c, sign: Math.sign(dot([mid[0] - c[0], mid[1] - c[1]], e.n)) || 1 } };
  }
  const [[a, back], [b]] = wallEnds(w), dir: P2 = [-back[0], -back[1]], straight = w.angle == null;
  const t = straight ? (w.horiz ? w.rect[3] - w.rect[1] : w.rect[2] - w.rect[0]) : w.thickness ?? 0.3;
  if (Math.abs(dir[0] * e.u[1] - dir[1] * e.u[0]) > 0.01 || Math.abs(dot([a[0] - e.p[0], a[1] - e.p[1]], e.n) + t / 2) > 0.03) return null;
  const s = [a, b].map((q) => dot([q[0] - e.p[0], q[1] - e.p[1]], e.u)), k = Math.sign(dot(dir, e.u)) || 1, reach = straight ? 0 : t / 2;
  const from = Math.max(0, Math.min(...s) - reach), to = Math.min(e.length, Math.max(...s) + reach);
  if (to - from < 1e-3) return null;
  // an opening's and a band's place on the wall: x or y on a straight wall, metres from its start on an angled one
  const at = straight ? (v: number) => (w.horiz ? e.p[0] + e.u[0] * v : e.p[1] + e.u[1] * v) : (v: number) => (v - s[0]!) * k;
  return { from, to, thick: t, at, face: straight ? sideOf(e.n) : -dir[1] * e.n[0] + dir[0] * e.n[1] > 0 ? 'left' : 'right' };
}

/** The outline without corners in the middle of a straight run (walls of two thicknesses in one line are one edge). */
function corners(all: P2[], side: number | undefined): { points: P2[]; against?: number } {
  const n = all.length, keep = all.map((p, i) => {
    const a = all[(i + n - 1) % n]!, b = all[(i + 1) % n]!, l = Math.hypot(p[0] - a[0], p[1] - a[1]) * Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    return i === side || (i + n - 1) % n === side || Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) / l > 1e-3;
  });
  return { points: all.filter((_, i) => keep[i]), ...(side === undefined ? {} : { against: keep.slice(0, side).filter(Boolean).length }) };
}

type Band = { material: string; a?: number; b?: number; z1?: number };
/** The bands on the wall's outside that reach up to its top. */
const topBands = (w: Wall, face: string, high: number): Band[] => ((w.bands as Record<string, Band[]> | undefined)?.[face] ?? []).filter((b) => b.z1 == null || b.z1 >= high - 0.01);

/** The parapet of `roof` over `rect` (or its outline), or null when it has none. */
export function parapetShape(house: House, roof: Roof, floor: Floor, rect: Rect, eave: number): ParapetShape | null {
  if (!roof.parapet) return null;
  const { points, against } = corners(roof.outline?.points ?? boxPoints(rect), roof.outline?.against), surface = eave + FLAT, top = surface + roof.parapet.height, capped = top - CAP;
  const outer = floor.walls.filter((w) => w.outer), place = frameKey(floor);
  // the walls of other floors that rise over this roof, with their facade
  const higher = house.floors.filter((f) => f !== floor && f.id !== floor.id && frameKey(f) === place && f.z < floor.z + capped - 0.05).flatMap((f) => f.walls
    .filter((w) => w.outer && w.angle == null && !w.arc && f.z + f.height > floor.z + surface + 0.05).map((w) => w.rect.map((v, i) => (i < 2 ? v - 0.06 : v + 0.06)) as Rect));
  const inside = (p: P2, q: Rect) => p[0] > q[0] && p[0] < q[2] && p[1] > q[1] && p[1] < q[3];
  const edges = points.map((p, i): Edge => {
    const q = points[(i + 1) % points.length]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, u: P2 = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    const e: Edge = { p, u, n: [u[1], -u[0]], length: l, open: false, skin: 0, thick: FREE, runs: [] };
    if (i === against || (roof.against ?? []).includes(sideOf(e.n))) return { ...e, open: true };
    const walls = outer.flatMap((w) => { const x = under(w, e); return x ? [{ w, ...x }] : []; });
    if (walls.length) {
      e.thick = Math.min(0.6, Math.max(0.1, ...walls.map((x) => x.thick)));
      e.skin = floor.facade ? SKIN : 0;
      if (walls[0]!.arc) e.arc = walls[0]!.arc;
    }
    // cut where a wall, a band on it or a higher wall starts or ends
    const cuts = new Set([0, l]);
    const cut = (s: number) => { if (s > 0.005 && s < l - 0.005) cuts.add(s); };
    for (const x of walls) {
      cut(x.from); cut(x.to);
      if (!x.arc) for (const b of topBands(x.w, x.face, floor.height)) for (const v of [b.a, b.b]) if (v != null) { const r = x.at(1) - x.at(0); cut((v - x.at(0)) / r); }
    }
    for (const r of higher) for (const c of boxPoints(r)) cut(dot([c[0] - p[0], c[1] - p[1]], u));
    const at = [...cuts].sort((a, b) => a - b), pieces: (ParapetRun | null)[] = [];
    for (let k = 0; k + 1 < at.length; k++) {
      const a = at[k]!, b = at[k + 1]!, m = (a + b) / 2;
      if ([0.03, -e.thick / 2].some((o) => higher.some((r) => inside(along(p, u, m, e.n, o), r)))) { pieces.push(null); continue; }
      const x = walls.find((o) => m > o.from && m < o.to);
      if (!x) { pieces.push({ a, b, material: null, z0: eave }); continue; }
      let material = (floor.facade ? x.w.facade || (typeof floor.facade === 'string' ? floor.facade : 'brick') : x.w.material || 'wall') as string;
      material = (x.w.finish as Record<string, string> | undefined)?.[x.face] ?? material;
      const v = x.at(m);
      for (const n of topBands(x.w, x.face, floor.height)) if (v > (n.a ?? -Infinity) && v < (n.b ?? Infinity)) material = n.material;
      pieces.push({ a, b, src: x.w.src, material, z0: Math.min(wallUpTo(house, floor, x.w), capped - 0.01) });
    }
    // a corner is the end of the wall across it: that bit is as the wall beside it
    pieces.forEach((r, k) => {
      if (!r || r.src || r.b - r.a > 0.65) return;
      const by = pieces[k - 1]?.src ? pieces[k - 1]! : pieces[k + 1]?.src ? pieces[k + 1]! : null;
      if (by) Object.assign(r, { src: by.src, material: by.material, z0: by.z0 });
    });
    for (const r of pieces) {
      const last = e.runs.at(-1);
      if (r && last && Math.abs(last.b - r.a) < 1e-9 && last.material === r.material && last.z0 === r.z0 && last.src === r.src) last.b = r.b;
      else if (r) e.runs.push({ ...r });
    }
    if (!e.runs.length) e.open = true;
    return e;
  });
  // an edge shorter than the parapet is thick (a step in the wall) must not turn the inside round
  const turned = (f: number) => growOutline(points, (i) => (edges[i]!.open ? 0 : -edges[i]!.thick * f - LIP)).some((a, i, g) => dot([g[(i + 1) % g.length]![0] - a[0], g[(i + 1) % g.length]![1] - a[1]], edges[i]!.u) <= 0);
  const f = [1, 0.75, 0.5, 0.3].find((k) => !turned(k)) ?? 0.3;
  if (f < 1) for (const e of edges) e.thick *= f;
  return { edges, points, eave, surface, under: capped, top };
}

/** The outline moved to `out` outside the walls' face (edge by edge); none where there is no parapet. */
const ring = (s: ParapetShape, out: (e: Edge) => number): P2[] => growOutline(s.points, (i) => (s.edges[i]!.open ? 0 : out(s.edges[i]!)));

/** Each run as a four-sided band between two rings: outer edge from a to b, inner edge back. */
function bands(s: ParapetShape, out: (e: Edge) => number, inn: (e: Edge) => number, whole = false): { edge: Edge; run: ParapetRun; quad: [P2, P2, P2, P2] }[] {
  const O = ring(s, out), I = ring(s, inn), n = O.length;
  return s.edges.flatMap((edge, i) => {
    const runs = whole ? edge.runs.reduce<ParapetRun[]>((l, r) => { const p = l.at(-1); if (p && Math.abs(p.b - r.a) < 1e-9) p.b = r.b; else l.push({ ...r }); return l; }, []) : edge.runs;
    const at = (r: P2[], v: number, o: number): P2 => (v <= 1e-6 ? r[i]! : v >= edge.length - 1e-6 ? r[(i + 1) % n]! : along(edge.p, edge.u, v, edge.n, o));
    return runs.map((run) => ({ edge, run, quad: [at(O, run.a, out(edge)), at(O, run.b, out(edge)), at(I, run.b, inn(edge)), at(I, run.a, inn(edge))] as [P2, P2, P2, P2] }));
  });
}

/** A band as a closed solid; along a curved wall its two long faces are shaded round, as the wall's are. */
function solid(mesh: Mesh, [a, b, c, d]: [P2, P2, P2, P2], z0: number, z1: number, m: Material, arc?: Edge['arc']): void {
  if (z1 - z0 < 1e-4) return;
  const up = (p: P2, z: number): V3 => [p[0], p[1], z];
  mesh.face([d, c, b, a].map((p) => up(p, z0)), m);
  mesh.face([a, b, c, d].map((p) => up(p, z1)), m);
  for (const [p, q, k] of [[a, b, 1], [b, c, 0], [c, d, -1], [d, a, 0]] as [P2, P2, number][]) {
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6) continue;
    const at = [up(p, z0), up(q, z0), up(q, z1), up(p, z1)] as const;
    if (!arc || !k) { mesh.face([...at], m); continue; }
    const n = ([x, y]: P2): V3 => { const v: P2 = [x - arc.centre[0], y - arc.centre[1]], l = (Math.hypot(...v) || 1) * arc.sign * k; return [v[0] / l, v[1] / l, 0]; };
    mesh.tri(at[0], at[1], at[2], m, [n(p), n(q), n(q)]);
    mesh.tri(at[0], at[2], at[3], m, [n(p), n(q), n(p)]);
  }
}

/** The roof between the parapets, in convex pieces: `tuck` under their inside, and up to a higher wall where they break off. */
export function deckPieces(s: ParapetShape, tuck = 0): P2[][] {
  const out: P2[][] = convexPieces(ring(s, (e) => -(e.thick - tuck)));
  for (const { edge, run, quad } of bands({ ...s, edges: s.edges.map((e) => ({ ...e, runs: gaps(e) })) }, () => 0, (e) => -(e.thick - tuck))) if (!edge.open && run.b - run.a > 1e-3 && Math.abs(signedArea(quad)) > 1e-6) out.push(quad);
  return out;
}
/** The stretches of an edge without a parapet. */
function gaps(e: Edge): ParapetRun[] {
  const at = [0, ...e.runs.flatMap((r) => [r.a, r.b]), e.length], out: ParapetRun[] = [];
  for (let k = 0; k < at.length; k += 2) if (at[k + 1]! - at[k]! > 1e-3) out.push({ a: at[k]!, b: at[k + 1]!, material: null, z0: 0 });
  return out;
}

/** The roof's surface and capping, and the parapet's walls, above the floor. `free`: the walls' material where no wall stands under. */
export function parapetMeshes(s: ParapetShape, roof: Roof, mats: Materials, cover: Material, free: Material): { roof: Mesh; walls: Mesh } {
  const mesh = new Mesh(), walls = new Mesh(), cap = mats.get(roof.parapet!.cap);
  for (const q of deckPieces(s, TUCK)) mesh.slab(q, s.eave, s.surface, cover);
  for (const { edge, run, quad } of bands(s, (e) => e.skin, (e) => -e.thick)) solid(walls, quad, run.z0, s.under, run.material ? mats.get(run.material) : free, edge.arc);
  for (const { edge, quad } of bands(s, (e) => e.skin + LIP, (e) => -e.thick - LIP, true)) solid(mesh, quad, s.under, s.top, cap, edge.arc);
  return { roof: mesh, walls };
}

/** What a floor's walls have to say about a parapet over them, and nothing else: what a kept roof is compared by (kept-parts.ts). */
export const parapetWalls = (f: Floor): Wall[] => f.walls.filter((w) => w.outer).map(({ rect, horiz, material, facade, top, finish, bands, angle, origin, length, thickness, arc, src }) =>
  ({ outer: true, rect, horiz, material, facade, top, finish, bands, angle, origin, length, thickness, arc, src }) as unknown as Wall);

/** A house's parapet as upright solids (heights above the site's zero), for drawings and shadows: the walls without
 *  their facade layer, as a section draws them, and the capping. */
export interface ParapetSolid { roof: Roof; floor: Floor; frame?: SiteFrame; kind: 'wall' | 'cap'; /** the wall under it */ src?: string; poly: P2[]; z0: number; z1: number }
export interface HouseParapet { roof: Roof; floor: Floor; shape: ParapetShape; solids: ParapetSolid[] }
export function houseParapets(house: House): HouseParapet[] {
  return (house.site.roofs ?? []).flatMap((roof) => {
    const floor = roof.parapet && roofFloor(roof, house), rect = floor && (roof.rect ?? outerBox(floor));
    if (!floor || !rect) return [];
    const shape = parapetShape(house, roof, floor, rect, roof.eave ?? (ceilingOf(floor, house)?.knee || floor.height))!;
    const of = { roof, floor, ...(floor.frame ? { frame: floor.frame } : {}) }, z = floor.z;
    return [{ roof, floor, shape, solids: [
      ...bands(shape, () => 0, (e) => -e.thick).map(({ run, quad }): ParapetSolid => ({ ...of, kind: 'wall', ...(run.src ? { src: run.src } : {}), poly: quad, z0: z + (run.src ? Math.min(floor.height, run.z0) : run.z0), z1: z + shape.under })),
      ...bands(shape, () => LIP, (e) => -e.thick - LIP, true).map(({ quad }): ParapetSolid => ({ ...of, kind: 'cap', poly: quad, z0: z + shape.under, z1: z + shape.top })),
    ] }];
  });
}

/** How high the parapet over wall `src` goes at `p` (under its capping), above the floor; null where it has none. */
export function parapetOver(s: ParapetShape, src: string, p: P2): number | null {
  return s.edges.some((e) => e.runs.some((r) => {
    if (r.src !== src) return false;
    const q: P2 = [p[0] - e.p[0], p[1] - e.p[1]], v = dot(q, e.u);
    return Math.abs(dot(q, e.n)) < 0.1 && v > r.a - 0.1 && v < r.b + 0.1;
  })) ? s.under : null;
}

/** The parapet's inner edge in plan, for the roof plan: lines, one for each stretch. */
export const parapetLines = (house: House, roof: Roof): P2[][] => houseParapets({ ...house, site: { ...house.site, roofs: [roof] } })
  .flatMap(({ shape }) => bands(shape, () => 0, (e) => -e.thick, true).map(({ quad }) => [quad[3], quad[2]]));
