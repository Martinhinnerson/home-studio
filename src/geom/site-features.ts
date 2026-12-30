// The garden's features (site.features, src/core/site-features.ts) as meshes: paths and roads lying
// on the ground with rounded bends, kerbs, fences with posts, rails and pickets (and gates the viewer
// can swing), hedges as soft blocks, garden walls with a coping, lawns (the ground minus everything
// on it), paving in its pattern, decks, beds, ponds (cut into the ground) and raised terraces with
// steps. Every node is `role: ground_item`, so the viewer counts it as the garden; a deck or terrace held at a floor's
// `level` is `role: deck` with that `level`, and build.ts hangs it on that floor (#524): a floor below does not show it.

import { shoreBank } from './shore.ts';
import { wallOutline } from './arc.ts';
import { Mesh, faceNormal, type V3 } from './mesh.ts';
import type { Material, Materials } from './materials.ts';
import type { SceneNode } from './scene.ts';
import type { Floor, Gate, House, Item, Rect, Side, SiteFeature } from '../core/spec.ts';
import { PAVING, growRing, retainAt } from '../core/site-features.ts';
import { buildings, mainFloors } from '../core/outbuild.ts';
import { rampCuts } from './outbuild.ts';
import { wellCuts } from './window-wells.ts';
import { rectRing, ringToSite } from '../core/frame.ts';
import { groundAt, solveTerrain, type TerrainGrid } from './terrain.ts';
import { stairExit, stairLayout } from './stair-layout.ts';
import { centreLine } from './path-profile.ts';
import { widened, widthQuads } from './path-outline.ts';
import { boatSize, isBoat } from './boats.ts';
import { bedPlants } from './bed-plants.ts';
import { drape, drapeKept, highestUnder, lowestOnOutline, meshAt } from './terrain-drape.ts';
import {
  type P, areaMinus, areaOf, between, ccw, fillet, inside, lengthOf, mitres, pointAt, runs, stripQuads,
} from './site-shape.ts';

const DIRS: Record<Side, P> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
/** How far above the base the flat things' tops lie, so nothing lies in the same plane as another. */
const LIFT: Record<string, number> = { lawn: 0.01, bed: 0.05, paving: 0.02, road: 0.02, driveway: 0.028, path: 0.03 };   // a road's centre marks reach 4 mm over it: a drive's mouth stays above them (#520)
/** How far a retaining wall's top stands over the ground it holds when it has no parapet. */
const PROUD = 0.01;
const CUTS_LAWN = new Set(['path', 'road', 'driveway', 'kerb', 'edging', 'hedge', 'wall', 'paving', 'deck', 'bed', 'water', 'terrace', 'pool']);
/** The garden things a lawn is cut round. */
export const FLAT_ITEMS = new Set(['paving', 'water', 'flowerbed', 'stones', 'shed']);
/** The features that drape on a sloped ground (#155): built flat at grade, then lifted onto the terrain. */
const DRAPED = new Set(['path', 'road', 'driveway', 'kerb', 'edging', 'lawn', 'paving', 'bed', 'hedge', 'wall']);

/** The site's solved terrain, or null when the ground is flat. */
function groundGrid(house: House): TerrainGrid | null {
  return house.site.terrain ? solveTerrain(house.site) : null;
}

// ---------------------------------------------------------------- shapes in the plane

/** A line feature's centre line with its corners rounded, or an area's outline. */
export function shapeOf(f: SiteFeature): P[] {
  return fillet(f.points as P[], f.radius, f.closed);
}

export { widthSides } from './path-outline.ts';

/** The ground a feature covers, as polygons (a line: a quad per segment; where its width varies, per piece of its outline). */
export function footprint(f: SiteFeature): P[][] {
  const pts = shapeOf(f);
  if (f.shape === 'area') {
    if (f.type === 'water' || f.type === 'pool') return [ccw(fillet(f.points as P[], Math.max(f.radius, 0), true))];
    return [pts];
  }
  const varying = widthQuads(f);
  if (varying) return varying;
  const w = f.type === 'wall' && f.rim ? (f.width ?? 0) + 0.06 : f.width ?? 0;
  return stripQuads(pts, w, f.closed);
}

/** The gaps the gates leave: [from, to] metres along the centre line. */
function gaps(f: SiteFeature): [number, number][] {
  return (f.gates ?? []).map((g) => [g.at - g.width / 2, g.at + g.width / 2] as [number, number]).sort((a, b) => a[0] - b[0]);
}

/** The runs of a fence, wall or hedge between its gates. */
export function runsOf(f: SiteFeature): P[][] {
  return runs(shapeOf(f), f.closed, gaps(f));
}

/** Where a fence's or rail's posts stand: at both ends of each run, at its corners and in between,
 *  no more than `spacing` apart. */
export function fencePosts(f: SiteFeature): P[] {
  const s = f.spacing ?? 2;
  const out: P[] = [];
  const add = (p: P) => { if (!out.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.05)) out.push(p); };
  for (const run of runsOf(f)) {
    // anchors: the ends and the corners (turns of more than 20°)
    const anchors: number[] = [0];
    let acc = 0;
    for (let i = 1; i < run.length; i++) {
      acc += Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]);
      if (i === run.length - 1) break;
      const a = run[i - 1], b = run[i], c = run[i + 1];
      const d0 = Math.atan2(b[1] - a[1], b[0] - a[0]), d1 = Math.atan2(c[1] - b[1], c[0] - b[0]);
      let t = Math.abs(d1 - d0); if (t > Math.PI) t = 2 * Math.PI - t;
      if (t > (20 * Math.PI) / 180) anchors.push(acc);
    }
    anchors.push(lengthOf(run));
    for (let k = 0; k + 1 < anchors.length; k++) {
      const a = anchors[k], b = anchors[k + 1];
      const n = Math.max(1, Math.ceil((b - a) / s - 1e-9));
      for (let j = 0; j <= n; j++) add(pointAt(run, a + ((b - a) * j) / n).at);
    }
  }
  return out;
}

export interface GateFrame { gate: Gate; index: number; hinge: P; free: P; angle: number; sign: number }

/** Each gate's leaf: its hinge, its free end (closed), the angle it points at closed (degrees from
 *  east) and which way it turns to open (+1 counter-clockwise). */
export function gateFrames(f: SiteFeature): GateFrame[] {
  const line = shapeOf(f), loop = f.closed ? [...line, line[0]] : line;
  return (f.gates ?? []).map((gate, index) => {
    const a = pointAt(loop, gate.at - gate.width / 2).at, b = pointAt(loop, gate.at + gate.width / 2).at;
    const [h0, h1] = gate.hinge === 'end' ? [b, a] : [a, b];
    const l = Math.hypot(h1[0] - h0[0], h1[1] - h0[1]) || 1;
    const d: P = [(h1[0] - h0[0]) / l, (h1[1] - h0[1]) / l];
    const c = 0.015;                                   // clearance at each end
    const hinge: P = [h0[0] + d[0] * c, h0[1] + d[1] * c], free: P = [h1[0] - d[0] * c, h1[1] - d[1] * c];
    const sign = (gate.hinge === 'end' ? -1 : 1) * (gate.opens === 'left' ? 1 : -1);
    return { gate, index, hinge, free, angle: (Math.atan2(d[1], d[0]) * 180) / Math.PI, sign };
  });
}

/** The edge an area's steps go down from: the side of the outline facing `side` most (longest of
 *  equals). Returns its ends (the outline runs counter-clockwise, so outside is to the right). */
export function stepEdge(f: SiteFeature): [P, P] | null {
  if (!f.steps) return null;
  const p = f.points as P[], want = DIRS[f.steps.side];
  let best: [P, P] | null = null, score = -Infinity;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    const out: P = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
    const s = out[0] * want[0] + out[1] * want[1] + l * 1e-4;
    if (s > score) { score = s; best = [a, b]; }
  }
  return best;
}

/** The edge of an outline (counter-clockwise) that faces `side` most: its index, longest of equals. */
export function edgeFacing(p: P[], side: Side): number {
  const want = DIRS[side];
  let best = -1, score = -Infinity;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    const s = ((b[1] - a[1]) * want[0] - (b[0] - a[0]) * want[1]) / l + l * 1e-4;
    if (s > score) { score = s; best = i; }
  }
  return best;
}

/** The side an outline's edge faces (outside is to its right). */
export function sideOf(a: P, b: P): Side {
  const nx = b[1] - a[1], ny = -(b[0] - a[0]);
  return Math.abs(nx) >= Math.abs(ny) ? (nx > 0 ? 'e' : 'w') : (ny > 0 ? 'n' : 's');
}

const distToSeg = (p: P, a: P, b: P): number => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
};

/** Whether an edge lies against the house: its middle and quarter points are within 15 cm of a house
 *  outline (or inside it). */
function againstHouse(a: P, b: P, holes: P[][]): boolean {
  return [0.25, 0.5, 0.75].every((t) => {
    const q: P = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return holes.some((h) => h.some((u, i) => distToSeg(q, u, h[(i + 1) % h.length]) < 0.15));
  });
}

/** Where stairs of their own (floors[].stairs) arrive at an edge a-b of a deck or terrace whose top is at `top`: the
 *  stretches of the edge ([from, to] metres along it) their top treads meet (#847). The deck is the top step, so the
 *  stair may end a riser below it. */
function stairLandings(house: House, a: P, b: P, top: number): [number, number][] {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), d: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], out: [number, number][] = [];
  for (const fl of house.floors) for (const st of fl.stairs ?? []) {
    const s = stairLayout(st, fl.height), last = stairExit(s);
    const z = fl.z + s.base + s.rise;
    if (!last || z > top + 0.1 || z < top - 0.3) continue;
    const q = ringToSite(fl.frame, last.edge as P[]) as P[];      // the top tread's far side, the way one walks up
    const along = q.map((p) => (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]), off = q.map((p) => (p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0]);
    if (off.some((o) => Math.abs(o) > 0.15)) continue;
    const from = Math.max(0, Math.min(...along)), to = Math.min(L, Math.max(...along));
    if (to - from > 0.3) out.push([from, to]);
  }
  return out;
}

/** An edge of a deck's or terrace's outline as its railing sees it (#847). */
export interface RailEdge {
  a: P; b: P; length: number;
  side: Side;
  house: boolean;                 // against the house's wall
  faces: boolean;                 // the house's wall is against it or within about 60 cm
  free: boolean;                  // carries a railing when no sides are named: not against the house, not the steps' edge
  railed: boolean;                // a railing stands on it (less its openings)
  openings: { from: number; to: number; by: 'gap' | 'steps' | 'stair'; gap?: number }[];   // metres along it; gap: its place in `gaps`
  gapEdge: boolean;               // the edge a gap on this side is cut in (the one that faces it most)
}

/** The edges of a deck or terrace: which carry its railing, and the openings in them: the `gaps`, and by themselves
 *  where its own steps go down and where a stair arrives. */
export function railEdges(house: House, f: SiteFeature): RailEdge[] {
  const p = f.points as P[], n = p.length, r = f.railing;
  const holes = houseHoles(house), stepIdx = f.steps ? edgeFacing(p, f.steps.side) : -1, span = stepSpan(f), top = deckTop(house, f);
  return p.flatMap((a, i): RailEdge[] => {
    const b = p[(i + 1) % n], length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const side = sideOf(a, b), wall = length > 1e-6 && againstHouse(a, b, holes);
    if (length < 1e-6) return [{ a, b, length: 0, side, house: false, faces: false, free: false, railed: false, openings: [], gapEdge: false }];
    const openings: RailEdge['openings'] = [];
    (r?.gaps ?? []).forEach((g, gap) => {
      if (edgeFacing(p, g.side) === i) openings.push({ from: length / 2 + g.offset - g.width / 2, to: length / 2 + g.offset + g.width / 2, by: 'gap', gap });
    });
    if (i === stepIdx && span) {
      const t = span.map((q) => Math.hypot(q[0] - a[0], q[1] - a[1]));
      openings.push({ from: Math.min(...t), to: Math.max(...t), by: 'steps' });
    }
    for (const [from, to] of stairLandings(house, a, b, top)) openings.push({ from, to, by: 'stair' });
    const free = i !== stepIdx && !wall, out: P = [(b[1] - a[1]) / length, -(b[0] - a[0]) / length];
    const faces = wall || [0.25, 0.5].some((k) => againstHouse([a[0] + out[0] * k, a[1] + out[1] * k], [b[0] + out[0] * k, b[1] + out[1] * k], holes));
    return [{ a, b, length, side, house: wall, faces, free, railed: !!r && (r.sides ? r.sides.includes(side) : free), openings, gapEdge: edgeFacing(p, side) === i }];
  });
}

/** A deck's or terrace's railing as open runs of its outline: the free sides (not against the house,
 *  not the side with steps) or the `sides` given, less the `gaps` and where steps or a stair meet it. */
export function railingRuns(house: House, f: SiteFeature): P[][] {
  if (!f.railing || f.shape !== 'area') return [];
  const p = f.points as P[], n = p.length;
  // each edge: the stretches [t0, t1] (metres along it) that carry railing
  const stretch: ([number, number][] | null)[] = railEdges(house, f).map((x) => {
    if (!x.railed) return null;
    let on: [number, number][] = [[0, x.length]];
    for (const g of x.openings) {
      on = on.flatMap(([s, e]) => [[s, Math.min(e, g.from)], [Math.max(s, g.to), e]] as [number, number][]).filter(([s, e]) => e - s > 0.05);
    }
    return on.length ? on : null;   // a gap over the whole edge (#793)
  });
  const at = (i: number, t: number): P => {
    const a = p[i], b = p[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + ((b[0] - a[0]) * t) / L, a[1] + ((b[1] - a[1]) * t) / L];
  };
  const edgeLen = (i: number) => Math.hypot(p[(i + 1) % n][0] - p[i][0], p[(i + 1) % n][1] - p[i][1]);
  // start at an edge that is cut (a gap or an end), so the loop's seam is a run's end; the first and last runs may join
  let s0 = stretch.findIndex((x, i) => !x || x.length > 1 || x[0][0] > 1e-6 || x[0][1] < edgeLen(i) - 1e-6);
  if (s0 < 0) return [[...p, p[0]]];                 // all round: a closed loop, open at its first corner
  const out: P[][] = [];
  let cur: P[] = [];
  const flush = () => { if (cur.length > 1) out.push(cur); cur = []; };
  for (let k = 0; k < n; k++) {
    const i = (s0 + k) % n, st = stretch[i], L = edgeLen(i);
    if (!st) { flush(); continue; }
    for (const [s, e] of st) {
      if (!(cur.length && s < 1e-6)) flush();
      if (!cur.length) cur.push(at(i, s));
      cur.push(at(i, e));
    }
    if (st[st.length - 1][1] < L - 1e-6) flush();
  }
  flush();
  const a = out[0], z = out[out.length - 1];
  if (out.length > 1 && Math.hypot(a[0][0] - z[z.length - 1][0], a[0][1] - z[z.length - 1][1]) < 1e-6) { out.shift(); out[out.length - 1] = [...z, ...a.slice(1)]; }
  return out;
}

/** The levels of a feature: its base and (deck, terrace) its top, absolute. */
/** Whether a floor's thing at `at` has a place out of doors: on a balcony of the floor, or on a deck or terrace at its height. */
export const onBalcony = (house: House | undefined, f: Floor, at: readonly number[]): boolean =>
  (f.balconies ?? []).some(({ rect: b }) => at[0] >= b[0] && at[0] <= b[2] && at[1] >= b[1] && at[1] <= b[3]) || onDeck(house, f.z, at);

/** Whether a floor's thing at `at` stands on a deck or terrace at about that floor's height: garden furniture there
 *  has a place, so it is not "outside every room" (#659). */
export function onDeck(house: House | undefined, floorZ: number, at: readonly number[]): boolean {
  return (house?.site?.features ?? []).some((x) => {
    if (x.type !== 'deck' && x.type !== 'terrace') return false;
    const q = shapeOf(x);
    if (q.length < 3 || Math.abs(levels(x, house!).top - floorZ) > 0.5) return false;
    let hit = false;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
      const [ax, ay] = q[i], [bx, by] = q[j];
      if ((ay > at[1]) !== (by > at[1]) && at[0] < ((bx - ax) * (at[1] - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  });
}

/** The deck or terrace a railing stands on (#762), when it names one. */
export function railingDeck(house: House, f: SiteFeature): SiteFeature | null {
  if (f.type !== 'railing' || !f.on) return null;
  return (house.site.features ?? []).find((x) => x.uid === f.on && (x.type === 'deck' || x.type === 'terrace')) ?? null;
}

/** A deck's or terrace's top as built: on a sloped ground (#155) over the highest ground under it, unless held at a floor's level. */
export function deckTop(house: House, d: SiteFeature): number {
  const grid = !d.level ? groundGrid(house) : null;
  return grid ? highestUnder(grid, ccw(shapeOf(d))) + d.z + (d.height ?? 0) : levels(d, house).top;
}

/** Where a feature's handles are drawn and dragged when it does not lie on the ground: a deck's or terrace's top, the top
 *  of a railing on one or on a floor. Null: it follows the ground (or, on a stair, its flight). */
export function raisedTop(house: House, f: SiteFeature): number | null {
  if (f.type === 'deck' || f.type === 'terrace') return deckTop(house, f);
  return f.type === 'railing' && !f.stair && (f.level || railingDeck(house, f)) ? levels(f, house).top : null;
}

/** The floor a feature belongs to (a deck or terrace, a railing with `level`, or a railing on such a deck), or undefined. */
export function heldAt(house: House, f: SiteFeature): string | undefined {
  if (f.type === 'deck' || f.type === 'terrace') return f.level ?? undefined;
  if (f.type === 'railing') return f.level ?? railingDeck(house, f)?.level ?? undefined;
  return undefined;
}

export function levels(f: SiteFeature, house: House): { base: number; top: number } {
  const g = house.site.grade;
  const deck = railingDeck(house, f);
  if (deck) { const b = deckTop(house, deck) + f.z; return { base: b, top: b + (f.height ?? 0) }; }
  const fz = (id: string) => house.floors.find((x) => x.id === id)?.z ?? g;
  if (f.type === 'deck' || f.type === 'terrace') {
    if (f.level) return { base: g, top: fz(f.level) + f.z };
    return { base: g + f.z, top: g + f.z + (f.height ?? 0) };
  }
  const base = (f.level ? fz(f.level) : g) + f.z;
  return { base, top: base + (f.height ?? 0) };
}

/** The floors the garden lies round: the base floor (the lowest at or above ground) and those below
 *  it. Their outer walls and rooms are cut out of lawns. */
export function houseHoles(house: House): P[][] {
  const zs = mainFloors(house.floors).map((f) => f.z);
  const above = zs.filter((z) => z >= -1e-6);
  const baseZ = Math.min(...(above.length ? above : zs));
  const out: P[][] = [];
  for (const f of house.floors as Floor[]) {
    if (f.building ? f !== buildings(house.floors).get(f.building)![0] : f.z > baseZ + 1e-6) continue;   // a detached building's lowest floor stands on the garden too (#122)
    const add = (ring: P[]) => out.push(ringToSite(f.frame, ring));      // a turned building's (#603)
    for (const w of f.walls) if (w.outer) add(w.arc ? ccw(wallOutline(w) as P[]) : rectRing(w.rect));   // a curved wall by its band (#476)
    for (const r of f.rooms) {
      if (r.points?.length) add(ccw(r.points as P[]));
      else for (const q of r.rects) add(rectRing(q));
    }
  }
  return out;
}

/** A garden thing's footprint (an `at` with `size` and `rot`, or a `rect`). */
export function itemFootprint(it: Item): P[] | null {
  if (it.rect) { const [a, b, c, d] = it.rect.map(Number); return [[a, b], [c, b], [c, d], [a, d]]; }
  const size = it.size ?? (isBoat(it) ? boatSize(it) : null);
  if (!it.at || !size) return null;
  const [x, y] = it.at.map(Number), [w, d] = [Number(size[0] ?? 1), Number(size[1] ?? 1)];
  const r = (Number(it.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return ([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as P[]).map(([u, v]) => [x + u * c - v * s, y + u * s + v * c] as P);
}

/** A lawn: its outline minus the house, every other feature on it (earlier lawns too), the ramps
 *  and the flat garden things (paving, ponds, beds, sheds). */
export function lawnPieces(house: House, f: SiteFeature): P[][] {
  const all = house.site.features ?? [];
  const cut: P[][] = [...houseHoles(house)];
  for (const o of all) {
    if (o === f) break;
    if (o.type === 'lawn') cut.push(...footprint(o));
  }
  for (const o of all) if (CUTS_LAWN.has(o.type)) cut.push(...footprint(o));
  for (const it of house.site.outdoor) if (FLAT_ITEMS.has(it.type)) { const q = itemFootprint(it); if (q) cut.push(q); }
  cut.push(...rampCuts(house));                        // a ramp drops below the lawn, as it does below the ground plate
  cut.push(...wellCuts(house));
  return areaMinus([shapeOf(f)], cut);
}

/** The ponds and pools, which the ground plate is cut round. */
export function groundCuts(house: House): P[][] {
  return (house.site.features ?? []).filter((f) => f.type === 'water' || f.type === 'pool').map((f) => f.type === 'water' ? waterOutline(f, house.site.plot) : footprint(f)[0]);
}

/** A pond's or lake's outline, its points within 30 cm of the plot's edge put on it (#745): a lake drawn to the edge
 *  reaches it, with no sliver of ground standing between it and the water past the plot. */
export function waterOutline(f: SiteFeature, plot?: Rect): P[] {
  const o = footprint(f)[0];
  if (!plot) return o;
  const S = 0.3, near = (v: number, e: number) => (Math.abs(v - e) < S ? e : v);
  return o.map(([x, y]) => [near(near(x, plot[0]), plot[2]), near(near(y, plot[1]), plot[3])] as P);
}

// ---------------------------------------------------------------- meshes

/** A profile [(u across, z up)], counter-clockwise (u to the left of the line), swept along a line
 *  with mitred bends. `top`: the material of faces that look up. `caps`: close the ends. `dz`: raised by
 *  this much at each point of the line (a fence raked along a slope). `du`: each side moved out by this much at each point. `zmap`: each profile height z at point i becomes zmap(i, z). */
export function sweep(mesh: Mesh, line: P[], closed: boolean, profile: [number, number][], m: Material, top?: Material, caps = true, dz?: number[], du?: number[], zmap?: (i: number, z: number) => number): void {
  if (line.length < 2) return;
  const mit = mitres(line, closed), n = line.length, k = profile.length;
  const at = (i: number, j: number): V3 => {
    const [u0, z] = profile[j % k], u = du ? u0 + Math.sign(u0) * du[i] : u0;   // du: half-width added at each point (a path that widens)
    return [line[i][0] + mit[i][0] * u, line[i][1] + mit[i][1] * u, zmap ? zmap(i, z) : dz ? z + dz[i] : z];
  };
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const i1 = (i + 1) % n;
    const dx = line[i1][0] - line[i][0], dy = line[i1][1] - line[i][1], l = Math.hypot(dx, dy) || 1;
    const left: V3 = [-dy / l, dx / l, 0];
    for (let j = 0; j < k; j++) {
      const [u0, z0] = profile[j], [u1, z1] = profile[(j + 1) % k];
      const nu = z1 - z0, nz = -(u1 - u0);                   // outward, for a counter-clockwise profile
      const want: V3 = [left[0] * nu, left[1] * nu, nz];
      const q = [at(i, j), at(i1, j), at(i1, j + 1), at(i, j + 1)];
      face(mesh, q, want, top && nz > 0.5 * Math.hypot(nu, nz) ? top : m);
    }
  }
  if (caps && !closed) {
    const d0: V3 = [line[1][0] - line[0][0], line[1][1] - line[0][1], 0];
    const d1: V3 = [line[n - 1][0] - line[n - 2][0], line[n - 1][1] - line[n - 2][1], 0];
    face(mesh, profile.map((_, j) => at(0, j)), [-d0[0], -d0[1], 0], m);
    face(mesh, profile.map((_, j) => at(n - 1, j)), d1, m);
  }
}

/** A face turned to look towards `want`. */
function face(mesh: Mesh, pts: V3[], want: V3, m: Material): void {
  const n = faceNormal(pts);
  if (n[0] === 0 && n[1] === 0 && n[2] === 0) return;
  mesh.face(n[0] * want[0] + n[1] * want[1] + n[2] * want[2] < 0 ? [...pts].reverse() : pts, m);
}

/** sweep under another name, for a builder that sweeps with its own defaults. */
const sweepLine = sweep;

const rectProfile = (u0: number, u1: number, z0: number, z1: number): [number, number][] => [[u0, z0], [u1, z0], [u1, z1], [u0, z1]];

/** A box along a short line from a to b (a post, a picket, a step). */
function obox(mesh: Mesh, a: P, b: P, u0: number, u1: number, z0: number, z1: number, m: Material, top?: Material): void {
  sweep(mesh, [a, b], false, rectProfile(u0, u1, z0, z1), m, top);
}

/** A box centred on p, turned to the direction d (a post). */
function post(mesh: Mesh, p: P, d: P, size: number, z0: number, z1: number, m: Material): void {
  const h = size / 2;
  obox(mesh, [p[0] - d[0] * h, p[1] - d[1] * h], [p[0] + d[0] * h, p[1] + d[1] * h], -h, h, z0, z1, m);
}

const PATTERNED = new WeakMap<Materials, Map<string, Material>>();
const LAID = new Set(Object.values(PAVING));
/** Whether an area of this material is laid in pieces and so takes the paving pattern (#365): pavers, slabs, gravel, a plain colour, an unpatterned material that is not marked paved. Asphalt, concrete and stone stay plain; decking or brick keep their own pattern. The plan hatch and the site panel use the same rule. */
export function takesPavingPattern(material: string, mats: Materials): boolean {
  const base = mats.get(material);
  const own = base.extras.pattern;
  return own !== undefined ? LAID.has(String(own)) : base.extras.cover !== 'paved';
}

/** A material drawn with another pattern (paving: herringbone, stretcher bond, slabs, gravel). Only laid
 *  materials take a paving's laying pattern: a plain colour, the house's own material without a surface of
 *  its own, or one already drawn as pavers, slabs or gravel. A material with its own surface keeps it (#365):
 *  asphalt, concrete and stone (paved, no pattern) stay plain, decking or brick keep their pattern. */
export function patterned(mats: Materials, key: string, pattern: string): Material {
  const base = mats.get(key);
  if (base.extras.pattern === pattern) return base;
  if (!takesPavingPattern(key, mats)) return base;
  let cache = PATTERNED.get(mats);
  if (!cache) PATTERNED.set(mats, (cache = new Map()));
  const k = `${key}|${pattern}`;
  let m = cache.get(k);
  if (!m) {
    const name = pattern === 'pavers_herringbone' && key === 'pavers' ? 'Pavers herringbone' : `${base.name} ${pattern.replace(/_/g, ' ')}`;
    m = { ...base, key: k, name, extras: { ...base.extras, pattern, cover: 'paved' } };
    cache.set(k, m);
  }
  return m;
}

/** Top faces only (a lawn's pieces) at height z. */
function tops(mesh: Mesh, pieces: P[][], z: number, m: Material): void {
  for (const q of pieces) mesh.face(ccw(q).map(([x, y]) => [x, y, z] as V3), m);
}

/** The whole garden: one node per feature, and one per gate. `make`: another way to get a feature's nodes (the
 *  editor takes them from an earlier build when nothing they are made from changed, kept-parts.ts). */
export function buildFeatures(house: House, mats: Materials, make: (f: SiteFeature, k: number) => SceneNode[] = (f, k) => buildFeature(house, f, mats, k)): SceneNode[] {
  const out: SceneNode[] = [];
  const order = new Map<string, number>();
  for (const f of house.site.features ?? []) {
    if (f.type === 'railing' && f.stair) continue;   // a railing on a stair is its floor's, cut like the stair (#764, geom/floor.ts)
    const k = order.get(f.type) ?? 0;
    order.set(f.type, k + 1);
    out.push(...make(f, k));
  }
  return out;
}

const DECK_SLAB = 0.25;

/** Whether a deck at `top` lies over a room of a floor below it (headroom under it): sampled on a 0.5 m grid. */
function overRoom(house: House, outline: P[], top: number): boolean {
  const rooms = house.floors.filter((x) => x.z < top - 1.5).flatMap((x) => x.rooms);
  if (!rooms.length) return false;
  const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
  for (let x = Math.min(...xs) + 0.25; x < Math.max(...xs); x += 0.5) for (let y = Math.min(...ys) + 0.25; y < Math.max(...ys); y += 0.5) {
    if (!inside([x, y], outline)) continue;
    if (rooms.some((r) => (r.points?.length ? inside([x, y], r.points as P[]) : r.rects.some((q) => x > q[0] && x < q[2] && y > q[1] && y < q[3])))) return true;
  }
  return false;
}

function extrasOf(house: House, f: SiteFeature): Record<string, unknown> {
  const held = heldAt(house, f);
  const x: Record<string, unknown> = { role: held ? 'deck' : 'ground_item', ...(held ? { level: held } : {}), src: f.src, uid: f.uid, feature: f.type };
  if (f.entity) { x.entity_id = f.entity; x.kind = f.kind ?? 'running'; }
  else if (f.kind) x.kind = f.kind;
  if (f.alert !== undefined) x.alert = f.alert;
  if (f.alert_text !== undefined) x.alert_text = f.alert_text;
  return x;
}

/** One feature's nodes. k: how many of its type came before it (lifts it a hair above them). */
export function buildFeature(house: House, f: SiteFeature, mats: Materials, k = 0): SceneNode[] {
  let mesh = new Mesh();
  let { base, top } = levels(f, house);
  const m = mats.get(f.material);
  const line = shapeOf(f);
  const w = f.width ?? 0, h = f.height ?? 0;
  const lift = (LIFT[f.type] ?? 0) + k * 0.0007;
  const nodes: SceneNode[] = [];
  // on a sloped ground (#155): a deck's top is flat over the highest ground under it, a pond's water level with
  // the lowest ground round it, and fences rake along the ground (features held at a floor's level keep theirs)
  const grid = groundGrid(house), G = house.site.grade;
  const ground = grid && !f.level && !(f.type === 'railing' && f.on) ? grid : null;
  if (ground && (f.type === 'deck' || f.type === 'terrace')) { base = highestUnder(ground, ccw(line)) + f.z; top = base + h; }
  if (ground && f.type === 'water') base = lowestOnOutline(ground, footprint(f)[0]) + f.z;
  const rake = ground && (f.type === 'fence' || f.type === 'rail' || f.type === 'railing') ? raker(ground, f, G) : undefined;
  const gateLift = ground ? (p: P) => groundAt(ground, p[0], p[1]) - G : undefined;
  switch (f.type) {
    case 'path': case 'road': case 'driveway':
      // a width that varies along the line (#380): the line gets a point every half metre, each side moves out by its half-width less the feature's
      const vary = f.widths?.length ? widened(f, line) : null, pl = vary?.line ?? line, du = vary?.du;
      sweep(mesh, pl, f.closed, rectProfile(-w / 2, w / 2, base - 0.06, base + lift), m, undefined, true, undefined, du);
      if (f.kerbs) {                                   // thin strips just outside both edges
        const km = mats.get(f.kerbs.material), kw = f.kerbs.width, kt = base + lift + f.kerbs.height;
        sweep(mesh, pl, f.closed, rectProfile(w / 2, w / 2 + kw, base - 0.06, kt), km, undefined, true, undefined, du);
        sweep(mesh, pl, f.closed, rectProfile(-w / 2 - kw, -w / 2, base - 0.06, kt), km, undefined, true, undefined, du);
      }
      if (f.type === 'road') centreMarks(mesh, f, line, base + lift, mats.get('#f2f2f2'));
      break;
    case 'kerb': case 'edging':
      sweep(mesh, line, f.closed, rectProfile(-w / 2, w / 2, base - 0.08, base + h), m);
      break;
    case 'hedge': {
      const b = Math.min(0.15, w / 3, h / 3);
      for (const run of runsOf(f)) {
        sweep(mesh, run, f.closed && !f.gates?.length,
          [[-w / 2, base], [w / 2, base], [w / 2, base + h - b], [w / 2 - b, base + h], [-w / 2 + b, base + h], [-w / 2, base + h - b]], m);
      }
      break;
    }
    case 'wall': {
      // a retaining wall (#160) runs from the lower side's ground up to the upper side's plus its parapet (height)
      // without a parapet it stands a hair over the ground it holds, which runs on to its middle: level with it, grass and
      // stone flickered through each other (#992)
      const r = f.retain, up = r ? Math.max(h, PROUD) : h, bot = r ? G + Math.min(r.upper, r.lower) - 0.1 : base - 0.1, wtop = r ? G + Math.max(r.upper, r.lower) + up : base + h;
      // the cap's height by the wall's own; where that varies along it, by its highest place (from the two ends alone it could be nothing)
      const tall = r ? Math.max(wtop - bot - 0.1, ...(r.stations ?? []).map((t) => Math.abs(t.upper - t.lower) + up)) : h;
      const cap = f.rim ? mats.get(f.rim) : null, ch = cap ? Math.min(0.06, tall / 4) : 0;
      if (r?.stations && !f.gates?.length) {
        // heights that vary along the wall (#383): a point at each station, the foot and top following the heights there
        const line2 = shapeOf(f), ring = f.closed ? [...line2, line2[0]] : line2, pts: P[] = [], arcs: number[] = [];
        let s = 0;
        for (let i = 0; i < ring.length - 1; i++) {
          const a = ring[i], b = ring[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const cuts = [0, ...r.stations.map((t) => (t.at - s) / (L || 1)).filter((u) => u > 1e-6 && u < 1 - 1e-6).sort((x, y) => x - y)];
          for (const u of cuts) { pts.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]); arcs.push(s + L * u); }
          s += L;
        }
        if (!f.closed) { pts.push(ring[ring.length - 1]); arcs.push(s); }
        const hs = arcs.map((x) => retainAt(r, x));
        const foot = hs.map((v) => G + Math.min(v.upper, v.lower) - 0.1), crest = hs.map((v) => G + Math.max(v.upper, v.lower) + up);
        sweep(mesh, pts, !!f.closed, rectProfile(-w / 2, w / 2, 0, 1), m, undefined, true, undefined, undefined, (i, z) => foot[i] + z * (crest[i] - ch - foot[i]));
        if (cap) sweep(mesh, pts, !!f.closed, rectProfile(-w / 2 - 0.03, w / 2 + 0.03, 0, 1), cap, undefined, true, undefined, undefined, (i, z) => crest[i] - ch + z * ch);
        break;
      }
      for (const run of runsOf(f)) {
        const loop = f.closed && !f.gates?.length;
        sweep(mesh, run, loop, rectProfile(-w / 2, w / 2, bot, wtop - ch), m);
        if (cap) sweep(mesh, run, loop, rectProfile(-w / 2 - 0.03, w / 2 + 0.03, wtop - ch, wtop), cap);
      }
      break;
    }
    case 'fence': fence(mesh, f, base, m, mats, rake); break;
    case 'railing': freeRailing(mesh, f, base, m, mats, rake); break;
    case 'rail': {
      for (const p of fencePosts(f)) { const d = rake?.at(p) ?? 0; post(mesh, p, dirNear(line, f.closed, p), 0.04, base + d, base + d + h - 0.02, m); }
      for (const run0 of runsOf(f)) {
        const loop = f.closed && !f.gates?.length, r = rake?.run(run0), run = r?.line ?? run0;
        sweep(mesh, run, loop, rectProfile(-0.025, 0.025, base + h - 0.04, base + h), m, undefined, true, r?.dz);
        sweep(mesh, run, loop, rectProfile(-0.012, 0.012, base + h / 2 - 0.015, base + h / 2 + 0.015), m, undefined, true, r?.dz);
      }
      break;
    }
    case 'lawn':
      tops(mesh, lawnPieces(house, f), base + lift, m);
      break;
    case 'paving':
      mesh.slab(line, base - 0.06, base + lift, patterned(mats, f.material, PAVING[f.pattern ?? 'stretcher']));
      break;
    case 'bed':
      mesh.slab(line, base - 0.05, base + h, m);
      if (f.colors || f.density !== undefined) bedPlants(mesh, line, f, base + h, mats);
      break;
    case 'deck': case 'terrace': {
      const sides = f.sides ? mats.get(f.sides) : m;
      // a deck or terrace held at a floor's level may lie below grade (a walk-out terrace): then it is a thin slab at
      // its level, never inverted or dropped (the ground over it is not cut away)
      // a deck over a room of a floor below (a carport under the ground floor's deck, #524) is a slab, not a block to the ground
      // and so is the balcony of a flat up in its apartment house (#917)
      const over = f.level && ((house.site.within?.on_floor ?? 0) > 0 || overRoom(house, line, top));
      if (f.type === 'deck' && f.under === 'posts' && !over) {
        // on posts (#913): a thin top of boards and joists, open beneath, on posts down to the ground or a lake's bottom
        postedDeck(mesh, house, f, line, top, m, sides, grid);
        const span = stepSpan(f);
        if (span) {
          const foot = grid ? groundAt(grid, (span[0][0] + span[1][0]) / 2, (span[0][1] + span[1][1]) / 2) + (f.level ? 0 : f.z) : base;
          const st = new Mesh();
          steps(st, f, foot, top, m, sides);
          if (grid) drape(mesh, st, grid, (x, y, z) => (z < foot - 0.05 + 1e-6 ? groundAt(grid, x, y) - foot : 0));
          else mesh.add(st);
        }
        if (f.railing) railing(mesh, house, f, top, mats);
        break;
      }
      const bot = over ? top - DECK_SLAB : top - (base - 0.05) > 0.02 ? base - 0.05 : top - 0.1, bot0 = bot === base - 0.05 ? base : bot + 0.05;
      if (grid && !over) {
        // the top keeps its level; the bottom of the sides and of the steps runs down onto the ground
        const flat = new Mesh();
        flat.slab(line, bot, top, sides, m);
        drape(mesh, flat, grid, (x, y, z) => (z < bot + 1e-6 ? Math.min(groundAt(grid, x, y), top - 0.05) - bot0 : 0));
        const span = stepSpan(f);
        if (span) {
          const foot = groundAt(grid, (span[0][0] + span[1][0]) / 2, (span[0][1] + span[1][1]) / 2) + (f.level ? 0 : f.z);
          const st = new Mesh();
          steps(st, f, foot, top, m, sides);
          drape(mesh, st, grid, (x, y, z) => (z < foot - 0.05 + 1e-6 ? groundAt(grid, x, y) - foot : 0));
        }
      } else {
        mesh.slab(line, bot, top, sides, m);
        steps(mesh, f, base, top, m, sides);
      }
      if (f.railing) railing(mesh, house, f, top, mats);
      break;
    }
    case 'pool':                                       // flat at its rim level: with terrain the ground is pinned to it (poolPads)
      pool(mesh, f, base, m, mats);
      break;
    case 'water': {
      if (!ground) { pond(mesh, f, base, m, mats, house.site.plot); break; }
      // the water and the bottom keep their level; the sides' tops and the rim follow the ground round it. A lake,
      // and a pond with no rim of stones, has instead a bank the ground runs down into the water by (#838)
      const flat = new Mesh(), o = waterOutline(f, house.site.plot), natural = !f.rim || areaOf([o]) >= LAKE;
      pond(flat, f, base, m, mats, house.site.plot, !natural);
      if (natural) shoreBank(mesh, ground, house.site.plot, o, base - waterBelow(o), base - (f.depth ?? 0.5),
        mats.get(house.site.ground || 'ground'), mats.get('soil'));
      drapeKept(mesh, flat, ground, `pond ${base}`, (x, y, z) => (z > base - 0.03 ? groundAt(ground, x, y) - base : 0));
      break;
    }
  }
  if (ground && DRAPED.has(f.type) && !(f.type === 'wall' && f.retain)) {
    const flat = mesh;
    mesh = new Mesh();
    drapeKept(mesh, flat, ground, `mesh ${G}`, (x, y) => meshAt(ground, x, y) - G, f.type !== 'hedge' && f.type !== 'wall');   // on the mesh's own triangles (#520)
  }
  const bb = mesh.bounds();
  if (bb) {
    // a shore goes on from the plot's ground: placed from the same corner, so the ground's pattern runs across the join
    const shore = ground && f.type === 'water' && (!f.rim || areaOf([waterOutline(f, house.site.plot)]) >= LAKE);
    const c: V3 = shore ? [0, 0, base] : [(bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, base];
    const body = new Mesh();
    body.add(mesh, [-c[0], -c[1], -c[2]]);
    nodes.push({ name: f.name, mesh: body, loc: c, extras: extrasOf(house, f) });
  }
  if (f.gates?.length) nodes.push(...gateNodes(f, base, mats, gateLift));
  return nodes;
}

/** A deck on posts (#913): its boards, joists and beams, and the posts under them. */
export const DECK_POSTS = { boards: 0.035, depth: 0.18, joist: 0.12, size: 0.14, along: 1.9, across: 2.0, inset: 0.15, joists: 0.6 };

/** Where a posted deck's posts stand: in rows along its longest edge, at most DECK_POSTS.along apart, the rows at most
 *  DECK_POSTS.across apart, all inset from the edge; a post at every corner too. */
export function deckPosts(f: SiteFeature): P[] {
  const o = ccw(shapeOf(f)), { frame, poly } = deckFrame(o), { inset, along, across } = DECK_POSTS;
  const ring = (growRing(o, -inset) as P[]).filter((p) => inside(p, o));
  const out: P[] = [...ring];
  const ts = poly.map((p) => p[1]), t0 = Math.min(...ts) + inset, t1 = Math.max(...ts) - inset;
  const rows = Math.max(1, Math.ceil((t1 - t0) / across));
  for (let r = 0; r <= rows; r++) {
    const t = t1 > t0 ? t0 + ((t1 - t0) * r) / rows : (t0 + t1) / 2;
    for (const [a, b] of chords(poly, t)) {
      const s0 = a + inset, s1 = b - inset;
      if (s1 < s0) continue;
      const n = Math.max(1, Math.ceil((s1 - s0) / along));
      for (let i = 0; i <= n; i++) {
        const p = frame([s0 + ((s1 - s0) * i) / n, t]);
        if (inside(p, o) && !out.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < along / 2)) out.push(p);
      }
    }
  }
  return out;
}

/** A frame along an outline's longest edge: s along it, t across; `frame` takes (s, t) back to the plan. */
function deckFrame(o: P[]): { frame: (q: P) => P; local: (q: P) => P; poly: P[] } {
  let k = 0, L = 0;
  for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > L) { L = l; k = i; } }
  const a = o[k], b = o[(k + 1) % o.length], d: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], n: P = [-d[1], d[0]];
  const local = ([x, y]: P): P => [(x - a[0]) * d[0] + (y - a[1]) * d[1], (x - a[0]) * n[0] + (y - a[1]) * n[1]];
  return { frame: ([s, t]) => [a[0] + d[0] * s + n[0] * t, a[1] + d[1] * s + n[1] * t], local, poly: o.map(local) };
}

/** The spans of s where the line t = const lies inside a polygon given in (s, t). */
function chords(poly: P[], t: number): [number, number][] {
  const xs: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const [s0, t0] = poly[i], [s1, t1] = poly[(i + 1) % poly.length];
    if ((t0 <= t && t1 > t) || (t1 <= t && t0 > t)) xs.push(s0 + ((t - t0) / (t1 - t0)) * (s1 - s0));
  }
  xs.sort((p, q) => p - q);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
  return out;
}

/** The level a posted deck's post stands on at p: a lake's or pond's bottom where p is over one, else the ground. */
export function postFoot(house: House, p: P, grid: TerrainGrid | null): number {
  for (const w of house.site.features ?? []) {
    if (w.type !== 'water' || !inside(p, waterOutline(w, house.site.plot))) continue;
    const base = grid && !w.level ? lowestOnOutline(grid, footprint(w)[0]) + w.z : levels(w, house).base;
    return base - (w.depth ?? 0.5);
  }
  return grid ? groundAt(grid, p[0], p[1]) : house.site.grade;
}

/** A deck on posts (#913): the boards (its material) over joists and beams (its sides' material), a rim beam round the
 *  edge, and a post under each place of deckPosts from the beams' underside down to the ground or a lake's bottom. */
function postedDeck(mesh: Mesh, house: House, f: SiteFeature, line: P[], top: number, m: Material, sides: Material, grid: TerrainGrid | null): void {
  const { boards, depth, joist, size, joists } = DECK_POSTS;
  const o = ccw(line), under = top - boards, low = top - depth, { frame, local, poly } = deckFrame(o);
  mesh.slab(o, under, top, m);
  sweep(mesh, o, true, rectProfile(0, 0.05, low, under), sides);            // the rim beam, just inside the edge
  const posts = deckPosts(f);
  // beams along the long edge under each row of posts, joists across them
  const rows = [...new Set(posts.map((p) => Math.round(local(p)[1] * 100) / 100))];
  for (const t of rows) for (const [a, b] of chords(poly, t)) if (b - a > 0.1) obox(mesh, frame([a + 0.05, t]), frame([b - 0.05, t]), -0.035, 0.035, low, under - joist, sides);
  const ss = poly.map((q) => q[0]), s0 = Math.min(...ss), s1 = Math.max(...ss);
  const n = Math.max(1, Math.round((s1 - s0) / joists));
  for (let i = 0; i <= n; i++) {
    const s = Math.min(Math.max(s0 + ((s1 - s0) * i) / n, s0 + 0.08), s1 - 0.08);
    const across = poly.map(([x, y]) => [y, x] as P);                        // chords at s = const: swap the axes
    for (const [a, b] of chords(across, s)) if (b - a > 0.1) obox(mesh, frame([s, a + 0.05]), frame([s, b - 0.05]), -0.0225, 0.0225, under - joist, under, sides);
  }
  for (const p of posts) mesh.cyl(p[0], p[1], size / 2, Math.min(postFoot(house, p, grid), low - 0.05) - 0.1, low, sides, 12);
}

/** A road's centre marking: thin white strips 10 cm wide just above its surface, 1.5 m of paint and
 *  1.5 m of gap (the plan's dashes) or one solid line, following the centre line round its bends. */
function centreMarks(mesh: Mesh, f: SiteFeature, line: P[], top: number, m: Material): void {
  if (f.centre === 'none') return;
  const L = lengthOf(line, f.closed), z0 = top + 0.001, z1 = top + 0.004;
  const prof = rectProfile(-0.05, 0.05, z0, z1);
  if (f.centre === 'solid') { sweep(mesh, line, f.closed, prof, m); return; }
  for (let s = 0; s < L - 0.05; s += 3) {
    const run = between(line, s, Math.min(s + 1.5, L), f.closed);
    if (run.length >= 2) sweep(mesh, run, false, prof, m);
  }
}

/** The direction of the line nearest to p. */
function dirNear(line: P[], closed: boolean, p: P): P {
  let best: P = [1, 0], bd = Infinity;
  const segs = closed ? line.length : line.length - 1;
  for (let i = 0; i < segs; i++) {
    const a = line[i], b = line[(i + 1) % line.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    const d = Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
    if (d < bd - 1e-9) { bd = d; const l = Math.sqrt(l2); best = [dx / l, dy / l]; }
  }
  return best;
}

/** How a fence or rail follows a sloped ground (#155): each post stands on the ground at its middle (`at`: the
 *  ground there less grade), and the panels between two posts are raked from the one's ground to the other's.
 *  `run`: a run with its posts' points added, the rise at each point, and the rise s metres along it. */
interface Rake { at(p: P): number; run(run: P[]): { line: P[]; dz: number[]; along(s: number): number } }

function raker(g: TerrainGrid, f: SiteFeature, grade: number): Rake {
  const at = (p: P) => groundAt(g, p[0], p[1]) - grade;
  const posts = fencePosts(f);
  return {
    at,
    run(run) {
      const acc = [0];
      for (let i = 1; i < run.length; i++) acc.push(acc[i - 1] + Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]));
      // the posts on this run, by how far along it they stand
      const marks: { s: number; p: P; d: number }[] = [];
      for (const p of posts) {
        for (let i = 0; i + 1 < run.length; i++) {
          const a = run[i], b = run[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
          if (l2 < 1e-12) continue;
          const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
          if (Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]) > 1e-4) continue;
          marks.push({ s: acc[i] + t * Math.sqrt(l2), p, d: at(p) });
          break;
        }
      }
      marks.sort((a, b) => a.s - b.s);
      const along = (s: number): number => {
        if (!marks.length) return at(pointAt(run, s).at);
        if (s <= marks[0].s) return marks[0].d;
        for (let k = 0; k + 1 < marks.length; k++) {
          const a = marks[k], b = marks[k + 1];
          if (s <= b.s) return b.s - a.s < 1e-9 ? b.d : a.d + ((b.d - a.d) * (s - a.s)) / (b.s - a.s);
        }
        return marks[marks.length - 1].d;
      };
      // the line with the posts' points added, so each panel is straight from post to post
      const pts: { s: number; p: P }[] = run.map((p, i) => ({ s: acc[i], p }));
      for (const mk of marks) if (!pts.some((q) => Math.abs(q.s - mk.s) < 1e-6)) pts.push({ s: mk.s, p: mk.p });
      pts.sort((a, b) => a.s - b.s);
      return { line: pts.map((q) => q.p), dz: pts.map((q) => along(q.s)), along };
    },
  };
}

/** Posts, and between them pickets on two rails, boards, or panels. `rake`: on a sloped ground. */
function fence(mesh: Mesh, f: SiteFeature, base: number, m: Material, mats: Materials, rake?: Rake): void {
  const h = f.height ?? 1.2, line = shapeOf(f);
  const style = f.style ?? 'picket';
  for (const p of fencePosts(f)) { const d = rake?.at(p) ?? 0; post(mesh, p, dirNear(line, f.closed, p), 0.09, base + d - 0.05, base + d + h + 0.05, m); }
  for (const run0 of runsOf(f)) {
    const loop = f.closed && !f.gates?.length;
    const r = rake?.run(run0), run = r?.line ?? run0, dz = r?.dz;
    const sweep = (mesh: Mesh, line: P[], closed: boolean, profile: [number, number][], m: Material) => sweepLine(mesh, line, closed, profile, m, undefined, true, dz);
    if (style === 'picket') {
      for (const z of [0.25, h - 0.3]) sweep(mesh, run, loop, rectProfile(-0.045, -0.02, base + z, base + z + 0.07), m);
      pickets(mesh, run, base, h, m, 0.1, r?.along);
    } else if (style === 'mesh') {
      sweep(mesh, run, loop, rectProfile(-0.01, 0.01, base + 0.05, base + 0.07), m);
      sweep(mesh, run, loop, rectProfile(-0.015, 0.015, base + h - 0.03, base + h), m);
      sweep(mesh, run, loop, rectProfile(-0.004, 0.004, base + 0.07, base + h - 0.03), m);   // the wire panel
      for (const z of [h * 0.35, h * 0.65]) sweep(mesh, run, loop, rectProfile(-0.008, 0.008, base + z, base + z + 0.012), m);
    } else if (style === 'glass') {
      sweep(mesh, run, loop, rectProfile(-0.008, 0.008, base + 0.1, base + h - 0.03), m);
      sweep(mesh, run, loop, rectProfile(-0.02, 0.02, base + h - 0.03, base + h), mats.get('steel'));
      sweep(mesh, run, loop, rectProfile(-0.02, 0.02, base + 0.06, base + 0.1), mats.get('steel'));
    } else if (style === 'bars') {   // metal bars: two rails and thin uprights every 11 cm
      sweep(mesh, run, loop, rectProfile(-0.02, 0.02, base + h - 0.04, base + h), m);
      sweep(mesh, run, loop, rectProfile(-0.02, 0.02, base + 0.04, base + 0.08), m);
      pickets(mesh, run, base, h - 0.04, m, 0.06, r?.along, 0.02, 0.11);
    } else if (style === 'board') {
      sweep(mesh, run, loop, rectProfile(-0.012, 0.012, base + 0.04, base + h), m);
      sweep(mesh, run, loop, rectProfile(-0.03, 0.03, base + h, base + h + 0.03), m);
    } else {
      sweep(mesh, run, loop, rectProfile(-0.02, 0.02, base + 0.08, base + h - 0.05), m);
      sweep(mesh, run, loop, rectProfile(-0.035, 0.035, base + h - 0.05, base + h), m);
    }
  }
}

/** A railing of its own (#762): the fence styles (or posts and a handrail, `rail`) along its line, on `base`;
 *  `handrail` adds a round rail on top. */
function freeRailing(mesh: Mesh, f: SiteFeature, base: number, m: Material, mats: Materials, rake?: Rake): void {
  const h = f.height ?? 1, line = shapeOf(f), loop = f.closed && !f.gates?.length;
  if (f.style === 'rail') {
    for (const p of fencePosts(f)) { const d = rake?.at(p) ?? 0; post(mesh, p, dirNear(line, f.closed, p), 0.05, base + d - 0.02, base + d + h - 0.02, m); }
    for (const run0 of runsOf(f)) {
      const r = rake?.run(run0), run = r?.line ?? run0;
      sweep(mesh, run, loop, rectProfile(-0.025, 0.025, base + h - 0.04, base + h), m, undefined, true, r?.dz);
      for (const z of [h * 0.35, h * 0.65]) sweep(mesh, run, loop, rectProfile(-0.012, 0.012, base + z - 0.012, base + z + 0.012), m, undefined, true, r?.dz);
    }
  } else fence(mesh, f, base, m, mats, rake);
  if (f.handrail) {
    // an octagon about 5 cm across, just over the top
    const r = 0.025, c = base + h + 0.05 + r, prof: [number, number][] = [];
    for (let k = 0; k < 8; k++) { const a = ((k + 0.5) * Math.PI) / 4; prof.push([r * Math.cos(a), c + r * Math.sin(a)]); }
    for (const run0 of runsOf(f)) { const rr = rake?.run(run0); sweep(mesh, rr?.line ?? run0, loop, prof, m, undefined, true, rr?.dz); }
  }
}

/** A railing that follows a stair (#764): the fence styles along `pts` (x, y and the base under each point, in the
 *  floor's coordinates), raked from point to point like a fence on a slope; `handrail` is the caller's. */
export function slopedRailing(mesh: Mesh, r: SiteFeature, pts: V3[], mats: Materials): void {
  const line: P[] = pts.map((p) => [p[0], p[1]]);
  const acc = [0];
  for (let i = 1; i < line.length; i++) acc.push(acc[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const zAt = (s: number): number => {
    if (s <= 0) return pts[0][2];
    for (let i = 1; i < pts.length; i++) {
      if (s <= acc[i] + 1e-9) { const L = acc[i] - acc[i - 1]; return L < 1e-12 ? pts[i][2] : pts[i - 1][2] + ((pts[i][2] - pts[i - 1][2]) * (s - acc[i - 1])) / L; }
    }
    return pts[pts.length - 1][2];
  };
  const sOf = (p: P): number => {
    let best = 0, bd = Infinity;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      const d = Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
      if (d < bd - 1e-9) { bd = d; best = acc[i - 1] + t * Math.sqrt(l2); }
    }
    return best;
  };
  const rake: Rake = {
    at: (p) => zAt(sOf(p)),
    run(run) {
      const s0 = sOf(run[0]);
      return { line: run, dz: run.map((p) => zAt(sOf(p))), along: (s: number) => zAt(s0 + s) };
    },
  };
  const f = { ...r, points: line, closed: false, radius: 0, gates: undefined, handrail: false } as SiteFeature;
  freeRailing(mesh, f, 0, mats.get(r.material), mats, rake);
}

/** A mesh cut in two at height H (#764): the triangles below it and those above, each one crossing it clipped. */
export function splitAt(mesh: Mesh, H: number): { low: Mesh; up: Mesh } {
  const low = new Mesh(), up = new Mesh();
  const clip = (poly: V3[], keepBelow: boolean): V3[] => {
    const out: V3[] = [];
    const inside = (p: V3) => (keepBelow ? p[2] <= H + 1e-9 : p[2] >= H - 1e-9);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (inside(a)) out.push(a);
      if (inside(a) !== inside(b)) {
        const t = (H - a[2]) / (b[2] - a[2]);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, H]);
      }
    }
    return out;
  };
  for (const [m, g] of mesh.groups) {
    for (let i = 0; i < g.pos.length; i += 9) {
      const tri: V3[] = [[g.pos[i], g.pos[i + 1], g.pos[i + 2]], [g.pos[i + 3], g.pos[i + 4], g.pos[i + 5]], [g.pos[i + 6], g.pos[i + 7], g.pos[i + 8]]];
      const n: V3 = [g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]];
      const zs = tri.map((p) => p[2]);
      if (Math.max(...zs) <= H + 1e-9) { low.tri(tri[0], tri[1], tri[2], m, [n, n, n]); continue; }
      if (Math.min(...zs) >= H - 1e-9) { up.tri(tri[0], tri[1], tri[2], m, [n, n, n]); continue; }
      for (const [poly, into] of [[clip(tri, true), low], [clip(tri, false), up]] as const) {
        for (let k = 1; k + 1 < poly.length; k++) into.tri(poly[0], poly[k], poly[k + 1], m, [n, n, n]);
      }
    }
  }
  return { low, up };
}

/** One railing run (a balcony's side) built with the fence styles, standing on `base`. */
export function railingRun(mesh: Mesh, run: P[], r: { style: string; height: number; material: string }, base: number, mats: Materials): void {
  const fe = { type: 'fence', shape: 'line', closed: false, radius: 0, width: 0.05, height: r.height, style: r.style, material: r.material,
    spacing: r.style === 'panel' ? 1.8 : 2.0, points: run } as unknown as SiteFeature;
  fence(mesh, fe, base, mats.get(r.material), mats);
}

/** A railing: the fence builder on each run of the outline, standing on the top. */
function railing(mesh: Mesh, house: House, f: SiteFeature, top: number, mats: Materials): void {
  const r = f.railing!;
  const fe: SiteFeature = { ...f, type: 'fence', shape: 'line', closed: false, radius: 0, width: 0.05, height: r.height, style: r.style,
    material: r.material, spacing: r.style === 'panel' ? 1.8 : 2.0, gates: undefined };
  for (const run of railingRuns(house, f)) {
    const g = { ...fe, points: run as [number, number][] };
    fence(mesh, g, top, mats.get(r.material), mats);
  }
}

/** Pickets 8 cm wide every 14 cm along a run, clear of its ends (where the posts stand). `along`: each one's
 *  rise s metres along the run (a raked fence). */
function pickets(mesh: Mesh, run: P[], z0: number, h: number, m: Material, from = 0.1, along?: (s: number) => number, pw = 0.08, step = 0.14): void {
  const L = lengthOf(run);
  const n = Math.floor((L - 2 * from) / step);
  if (n < 1) return;
  const start = (L - n * step) / 2;
  for (let i = 0; i <= n; i++) {
    const s = start + i * step;
    const { at, dir } = pointAt(run, s);
    const z = z0 + (along ? along(s) : 0);
    obox(mesh, [at[0] - dir[0] * pw / 2, at[1] - dir[1] * pw / 2], [at[0] + dir[0] * pw / 2, at[1] + dir[1] * pw / 2], -0.02, 0.002, z + 0.06, z + h, m);
  }
}

/** A gate's leaf: its own node with its origin on the hinge, so the viewer can swing it. `lift`: on a sloped
 *  ground, the ground less grade at a point; the leaf (it must stay level to swing) hangs from the higher end's. */
function gateNodes(f: SiteFeature, base: number, mats: Materials, lift?: (p: P) => number): SceneNode[] {
  const out: SceneNode[] = [];
  for (const g of gateFrames(f)) {
    const gate = g.gate;
    const gm = mats.get(gate.material ?? (f.type === 'fence' ? f.material : 'timber'));
    const len = Math.hypot(g.free[0] - g.hinge[0], g.free[1] - g.hinge[1]);
    const h = gate.height ?? (f.type === 'fence' ? f.height ?? 1.2 : Math.min(f.height ?? 1.2, 1.2));
    const mesh = new Mesh();
    const leaf: P[] = [[0, 0], [len, 0]];
    for (const x of [0.03, len - 0.03]) post(mesh, [x, 0], [1, 0], 0.05, 0.05, h, gm);       // stiles
    for (const z of [0.2, h - 0.3]) obox(mesh, [0.05, 0], [len - 0.05, 0], -0.045, -0.02, z, z + 0.07, gm);
    if (f.type === 'fence' && (f.style ?? 'picket') === 'picket') pickets(mesh, leaf, 0, h, gm, 0.09);
    else obox(mesh, [0.05, 0], [len - 0.05, 0], -0.012, 0.012, 0.08, h - 0.04, gm);
    const extras: Record<string, unknown> = { role: 'ground_item', src: `${f.src}.gates[${g.index}]`, uid: `${f.uid}:gate-${g.index + 1}`, feature: 'gate' };
    if (gate.entity) Object.assign(extras, { entity_id: gate.entity, kind: 'door', swing: g.sign * Math.abs(gate.swing) });
    const z = lift ? base + Math.max(lift(g.hinge), lift(g.free)) : base;
    out.push({ name: gate.name ?? `${f.name} gate${(f.gates?.length ?? 0) > 1 ? ' ' + (g.index + 1) : ''}`, mesh, loc: [g.hinge[0], g.hinge[1], z],
      rot: g.angle + g.sign * gate.open, extras });
  }
  return out;
}

/** Where a deck's or terrace's steps meet its edge: the ends of their top tread's front. */
export function stepSpan(f: SiteFeature): [P, P] | null {
  const e = stepEdge(f);
  if (!e || !f.steps) return null;
  const [a, b] = e;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), d: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const w = Math.min(f.steps.width, L), mid = L / 2 + f.steps.offset;
  const s0 = Math.max(0, mid - w / 2), s1 = Math.min(L, mid + w / 2);
  return [[a[0] + d[0] * s0, a[1] + d[1] * s0], [a[0] + d[0] * s1, a[1] + d[1] * s1]];
}

/** Steps down from a deck's or terrace's edge: risers of about 17 cm, treads of 30 cm. */
function steps(mesh: Mesh, f: SiteFeature, base: number, top: number, m: Material, sides: Material): void {
  const span = stepSpan(f);
  const h = top - base;
  if (!span || h < 0.12) return;
  const [p0, p1] = span;
  const n = Math.max(2, Math.round(h / 0.17)), rise = h / n, tread = 0.3;
  for (let i = 1; i < n; i++) obox(mesh, p0, p1, -i * tread, 0, base - 0.05, top - i * rise, sides, m);
}

/** A pool (#161): straight walls and a flat floor `depth` below its rim (the level `base`), the water 10 cm below the
 *  rim, coping round it (`rim`) and steps down inside from the `steps` side. Tile walls sit 1 cm inside the outline so
 *  they do not share a plane with the ground plate's cut. */
function pool(mesh: Mesh, f: SiteFeature, base: number, tile: Material, mats: Materials): void {
  const out = footprint(f)[0], depth = f.depth ?? 1.4, o = growRing(out, -0.01) as P[];
  const floor = base - depth, n = o.length;
  for (let i = 0; i < n; i++) {
    const a = o[i], b = o[(i + 1) % n];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    face(mesh, [[a[0], a[1], floor], [b[0], b[1], floor], [b[0], b[1], base], [a[0], a[1], base]], [-(b[1] - a[1]) / l, (b[0] - a[0]) / l, 0], tile);
  }
  mesh.face(o.map(([x, y]) => [x, y, floor] as V3), tile);
  mesh.face(o.map(([x, y]) => [x, y, base - 0.1] as V3), mats.get('water'));
  const span = stepSpan(f);
  if (span && depth >= 0.5) {
    const k = Math.max(2, Math.round(depth / 0.25)), rise = depth / k, tread = 0.3;
    for (let i = 1; i < k; i++) obox(mesh, span[0], span[1], -0.01, i * tread, floor, base - i * rise, tile, tile);
  }
  if (f.rim) sweep(mesh, out, true, [[-0.35, base - 0.03], [0.02, base - 0.03], [0.02, base + 0.03], [-0.35, base + 0.03]], mats.get(f.rim));
}

/** A pond: cut into the ground, its sides and bottom, the water a little below the edge, stones round it.
 *  A lake that reaches the plot's edge has no side along it (#745): the water goes on past the plot, and a
 *  brown wall there made the model a box. */
function pond(mesh: Mesh, f: SiteFeature, base: number, water: Material, mats: Materials, plot?: Rect, sides = true): void {
  const o = waterOutline(f, plot), depth = f.depth ?? 0.5;
  const lake = areaOf([o]) >= LAKE, below = waterBelow(o);
  const side = mats.get('soil'), n = o.length;
  const onEdge = (a: P, b: P) => !!plot && [[0, plot[0]], [1, plot[1]], [0, plot[2]], [1, plot[3]]].some(([k, v]) => Math.abs(a[k] - v) < 1e-6 && Math.abs(b[k] - v) < 1e-6);
  for (let i = 0; i < n; i++) {
    const a = o[i], b = o[(i + 1) % n];
    if (!sides || onEdge(a, b)) continue;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    face(mesh, [[a[0], a[1], base - depth], [b[0], b[1], base - depth], [b[0], b[1], base], [a[0], a[1], base]], [-(b[1] - a[1]) / l, (b[0] - a[0]) / l, 0], side);
  }
  mesh.face(o.map(([x, y]) => [x, y, base - depth] as V3), side);
  mesh.face(o.map(([x, y]) => [x, y, base - below] as V3), water);
  // a ring of stones edges a garden pond; a lake (LAKE m² or more) has the ground's own shore, not a kerb round it (#745)
  if (f.rim && !lake) {
    sweep(mesh, o, true, [[-0.34, base - 0.02], [0.04, base - 0.02], [0.04, base + 0.04], [0.0, base + 0.08], [-0.3, base + 0.08], [-0.34, base + 0.04]], mats.get(f.rim));
  }
}

/** Water this large (m²) is a lake: brim-full, with no rim of stones. */
export const LAKE = 400;
/** How far below the lowest ground round it the water lies: a lake brim-full, no dark band of bank round it. */
const waterBelow = (o: P[]) => (areaOf([o]) >= LAKE ? 0.04 : 0.1);
