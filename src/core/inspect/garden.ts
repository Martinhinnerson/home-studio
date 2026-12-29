// The garden (#651): the things in site.outdoor and the drawn hedges, fences and garden walls.
//  - clipping   a thing in an outer wall or a building; two things in each other where that is not ordinary
//  - doors      something solid in front of an outer door, a garage door or a gate
//  - placement  a thing wholly outside the property outline (only with `site.parcel`)
//  - walkway    something solid in a path or driveway so that it cannot be passed
// What is ordinary in a garden is left out: a crown over a bench or a roof (only the trunk is solid), planting in
// planting, planting against a fence or a wall, things on paving, decks and flowerbeds, a chair at a table, a thing
// resting on another, a parasol, a pergola, a car on a drive. Heights count, from the ground at each thing.
import { H_PER_R } from '../tree-kind.ts';
import type { Door, Floor, House, Item, P2, SiteFeature } from '../spec.ts';
import { BOATS } from '../../geom/boats.ts';
import { bodyOf, circlePoly, doorZone, footprint, penetration, rotatedRect, wallPieces, type BodyOptions, type Poly } from '../../geom/clearance.ts';
import { swingLeaves } from '../../geom/door-forms.ts';
import { wallId, wallSegment } from '../../geom/wall-graph.ts';
import { gateFrames, runsOf, shapeOf } from '../../geom/site-features.ts';
import { groundAt, solveTerrain } from '../../geom/terrain.ts';
import { inside, stripQuads } from '../../geom/site-shape.ts';
import { standing } from '../../geom/outdoor-level.ts';
import { roomGeometry } from '../../geom/room-geometry.ts';
import { toOwn, toSite } from '../frame.ts';
import { stackOf } from '../outbuild.ts';
import { showLength } from '../display-units.ts';
import { ruleLimit } from '../rules.ts';
import { finding } from './items.ts';
import type { Box3, Finding, InspectSeverity } from './types.ts';
import { wallAt } from '../file-places.ts';

/** soft: foliage (only its middle is solid); trunk: a tree; line: a hedge or fence; post: a mailbox or post light. */
type Kind = 'soft' | 'trunk' | 'line' | 'post' | 'solid';
interface Thing {
  id: string; uid: string; src: string; type: string; name: string; kind: Kind;
  at: P2;
  /** what is solid in plan (convex pieces) */
  polys: Poly[];
  /** absolute heights, at its middle */
  z0: number; z1: number;
  /** a drawn hedge, fence or wall follows the ground: its heights at a point */
  span?: (p: P2) => [number, number];
  /** a line's centre line (in pieces) */
  runs: P2[][];
}

/** Lies on the ground, or is open: nothing runs into it. */
const OPEN = new Set(['paving', 'flowerbed', 'water', 'stones', 'lawn', 'gravel', 'path', 'pond', 'rug', 'carpet', 'pergola', 'parasol', 'import']);
const SEATS = new Set(['chair', 'stool', 'armchair', 'bench']);
const SURFACES = new Set(['table', 'round_table', 'desk', 'island']);
/** The builder's own sizes (geom/furniture-shapes.ts) for the garden types a file may give none for. */
const SIZES: Record<string, [number, number, number]> = {
  hedge: [4, 0.6, 1.2], fence: [4, 0.05, 1.1], car: [1.85, 4.6, 1.45], planter: [1.8, 0.8, 0.4], shed: [2.6, 2, 2.1],
  mailbox: [0.35, 0.45, 1.37], box: [1, 0.5, 0.8], table: [1.6, 0.9, 0.74], sofa: [2.2, 0.9, 0.8], armchair: [0.85, 0.85, 0.8],
  chair: [0.44, 0.46, 0.88], desk: [1.4, 0.7, 0.74], sport_boat: BOATS.sport_boat.size, small_motorboat: BOATS.small_motorboat.size,
};
/** Planting and fixed things that do not belong inside a building (furniture and cars may be kept in one). */
const OUTSIDE_ONLY = new Set(['tree', 'bush', 'hedge', 'fence', 'shed', 'trampoline', 'mailbox', 'lamppost', 'wall']);
/** A hedge, fence or wall may end against the house: this much of its length inside is a fault. */
const INTO = 0.5;
/** Something this low in front of a door is a step or a mat; this far into the way through blocks it. */
const SILL = 0.1;
const BLOCKS = 0.1;
/** A path is looked at in slices this long. */
const SLICE = 0.1;

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const cm = (m: number) => showLength(m, v => `${Math.round(v * 100)} cm`);
const bounds = (ps: P2[]) => [Math.min(...ps.map(p => p[0])), Math.min(...ps.map(p => p[1])), Math.max(...ps.map(p => p[0])), Math.max(...ps.map(p => p[1]))];
const boxOf = (polys: Poly[], z0: number, z1: number): Box3 => { const [a, b, c, d] = bounds(polys.flat()); return [a, b, z0, c, d, z1]; };
const apart = (a: number[], b: number[]) => a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1];
/** How deep two sets of pieces overlap, or null. */
function overlap(a: Poly[], b: Poly[]): number | null {
  let best: number | null = null;
  for (const p of a) for (const q of b) { const d = penetration(p, q); if (d != null && (best == null || d > best)) best = d; }
  return best;
}
const ladder = (d: number): InspectSeverity => (d >= 0.15 ? 'high' : d >= 0.06 ? 'medium' : 'low');
const spaced = (s: string) => s.replace(/_/g, ' ');

/** An outdoor item as something with a solid part and a height; null: flat, open, or of no known size. */
function outdoorThing(it: Item, ground: (x: number, y: number) => number, opts: BodyOptions): Thing | null {
  const raw = it as Record<string, unknown>, type = it.type;
  if (OPEN.has(type)) return null;
  const rect = Array.isArray(it.rect) && it.rect.length === 4 ? it.rect.map(Number) : null;
  const at: P2 | null = Array.isArray(it.at) ? [Number(it.at[0]), Number(it.at[1])] : rect ? [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2] : null;
  if (!at) return null;
  let kind: Kind = 'solid', h: number, polys: Poly[], runs: P2[][] = [];
  if (type === 'tree') {
    const r = num(raw.r, 1.3), shape = raw.shape ?? 'round';
    const trunk = shape === 'conifer' ? 0.07 + r * 0.04 : shape === 'pine' ? 0.08 + r * 0.05 : shape === 'birch' ? 0.06 + r * 0.03 : 0.09 + r * 0.05;
    h = shape === 'conifer' || shape === 'pine' ? num(raw.h, r * H_PER_R[shape]!) : num(raw.trunk, 1.4) + r * (shape === 'birch' ? 1.2 : 0.5);
    kind = 'trunk'; polys = [circlePoly(at, trunk, 12)];
  } else if (type === 'bush' || type === 'plant') {
    const r = num(raw.r, type === 'plant' ? 0.16 : 0.5);
    h = raw.shape === 'column' ? num(raw.h, r * 4) : r * (type === 'plant' ? 3 : 1.5);
    kind = 'soft'; polys = [circlePoly(at, r / 2, 12)];
  } else if (type === 'lamppost') {
    h = num(raw.h, 0.8) + 0.26; kind = 'post'; polys = [circlePoly(at, 0.09, 8)];
  } else if (type === 'trampoline' || type === 'cylinder') {
    const r = num(raw.r, type === 'trampoline' ? 1.7 : 0.3);
    h = type === 'trampoline' ? 0.84 : num(raw.h, 0.8); polys = [circlePoly(at, r, 24)];
  } else {
    const own = SIZES[type], size = Array.isArray(it.size) ? it.size.map(Number) : [];
    const b = bodyOf({ ...it, ...(own && !rect && raw.r === undefined ? { size: [size[0] ?? own[0], size[1] ?? own[1], size[2] ?? own[2]] } : {}), z: 0 } as Item, 'outdoor', 'site', opts);
    // a device or a thing of a type nobody knows, with no size in the file: what it takes up is not known
    if (!b || b.flags.includes('size-default')) return null;
    h = own && (rect || raw.r !== undefined) ? num(raw.h, own[2]) : b.size[2];
    polys = footprint(b);
    if (type === 'mailbox') kind = 'post';
    if (type === 'hedge' || type === 'fence') {
      kind = 'line';
      const [w, , ] = b.size, a = (b.rot * Math.PI) / 180, long = w >= b.size[1];
      const len = long ? w : b.size[1], u: P2 = long ? [Math.cos(a), Math.sin(a)] : [-Math.sin(a), Math.cos(a)];
      runs = [[[at[0] - u[0] * len / 2, at[1] - u[1] * len / 2], [at[0] + u[0] * len / 2, at[1] + u[1] * len / 2]]];
    }
  }
  if (h <= 0.05) return null;
  const z0 = ground(at[0], at[1]) + num(it.z, 0);
  const id = (raw.id as string | undefined) || it.uid;
  return { id, uid: it.uid, src: it.src, type, name: String(raw.name ?? `${spaced(type)} ${id}`), kind, at, polys, z0, z1: z0 + h, runs };
}

/** A drawn hedge, fence or garden wall. A retaining wall holds the ground, so its height is the terrain's: left out. */
function featureThing(f: SiteFeature, ground: (x: number, y: number) => number, floorZ: (id: string) => number | undefined): Thing | null {
  if (f.shape !== 'line' || !['hedge', 'fence', 'wall'].includes(f.type) || f.retain) return null;
  const runs = runsOf(f) as P2[][], polys = runs.flatMap(r => stripQuads(r, f.width ?? 0.05, false)) as Poly[];
  if (!polys.length) return null;
  const at = runs[0][0], base = f.level ? floorZ(f.level) : undefined;
  const height = f.height ?? 1.1, span = (p: P2): [number, number] => { const z = (base ?? ground(p[0], p[1])) + f.z; return [z, z + height]; };
  const [z0, z1] = span(at);
  return { id: f.uid, uid: f.uid, src: f.src, type: f.type, name: f.name || `${f.type} ${f.uid}`, kind: 'line', at, polys, z0, z1, span, runs };
}

interface Built { floor: Floor; z0: number; z1: number; pieces: { id: string; poly: Poly }[]; rooms: { g: ReturnType<typeof roomGeometry> }[] }

/** Each floor's outer walls (in the site's coordinates) and rooms. */
function buildingsOf(house: House): Built[] {
  return house.floors.map(f => {
    const stack = stackOf(house.floors, f), foundation = ((f.building && house.buildingFoundations?.[f.building]) || house.foundation)?.type;
    // one can stand under a house on piers
    const lowest = stack.every(o => o.z >= f.z) && foundation !== 'piers' && foundation !== 'raised';
    const outer = f.walls.map((w, i) => ({ w, i })).filter(x => x.w.outer);
    const pieces = wallPieces(f.walls).filter(p => outer.some(o => o.i === p.wall.index))
      .map(p => ({ id: wallId(f.walls[p.wall.index]), poly: p.body.map(q => toSite(f.frame, q)) as Poly }));
    const rooms: Built['rooms'] = [];
    for (const r of f.rooms) if (r.floor !== null) try { rooms.push({ g: roomGeometry(r) }); } catch { /* an invalid outline */ }
    // under the lowest floor stands its foundation
    return { floor: f, z0: lowest ? -Infinity : f.z, z1: f.z + f.height, pieces, rooms };
  });
}
const inRoom = (b: Built, p: P2) => { const q = toOwn(b.floor.frame, p); return b.rooms.some(r => r.g.contains(q)); };
/** How much of z0..z1 a thing takes up, where `p` is. */
function upright(t: Thing, z0: number, z1: number, p: P2 = t.at): number {
  const [a, b] = t.span?.(p) ?? [t.z0, t.z1];
  return Math.min(b, z1) - Math.max(a, z0);
}

/** Points every `step` along a polyline, each with its direction, leaving `trim` metres at both ends. */
function along(line: P2[], step: number, trim = 0): { at: P2; dir: P2 }[] {
  const out: { at: P2; dir: P2 }[] = [];
  let done = 0;
  const total = line.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    const dir: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    for (let s = step / 2; s < l; s += step) if (done + s >= trim && done + s <= total - trim) out.push({ at: [a[0] + dir[0] * s, a[1] + dir[1] * s], dir });
    done += l;
  }
  return out;
}

function buildingFindings(things: Thing[], built: Built[], inWall: number): Finding[] {
  const out: Finding[] = [];
  for (const t of things) {
    const tb = bounds(t.polys.flat());
    for (const b of built) {
      if (t.kind !== 'line' && upright(t, b.z0, b.z1) <= 0.05) continue;
      const where = b.floor.building ? b.floor.building : 'the house';
      const put = (what: string, severity: InspectSeverity, size: number, ids: string[], reason: string) => out.push(finding('clipping', severity, size, {
        ref: t.id, place: t.src, floor: 'site', what, ids: [t.id, ...ids], uids: [t.uid], reason, interior: false,
        box: boxOf(t.polys, t.z0, t.z1), group: `clipping:site:${t.type}+${what.split(':')[0]}`,
      }));
      if (t.kind === 'line') {
        // the length of its centre line inside the walls and rooms
        const n = t.runs.reduce((sum, run) => sum + along(run, 0.05).filter(p => upright(t, b.z0, b.z1, p.at) > 0.05 && (b.pieces.some(w => inside(p.at, w.poly)) || inRoom(b, p.at))).length, 0) * 0.05;
        if (n > INTO) { put(`wall:${b.floor.id}`, 'high', n, [b.floor.id], `${t.name} runs ${showLength(n)} into ${where}`); break; }
        continue;
      }
      let worst = 0, wall = '';
      for (const w of b.pieces) {
        if (apart(tb, bounds(w.poly))) continue;
        const d = overlap(t.polys, [w.poly]);
        if (d != null && d > worst) { worst = d; wall = w.id; }
      }
      // planting grows against a wall: only when its middle is in it
      if (t.kind === 'soft' && !b.pieces.some(w => w.id === wall && inside(t.at, w.poly))) wall = '';
      if (wall && worst > inWall) { put(`wall:${wall}`, ladder(worst), worst, [wall], `${t.name} goes ${cm(worst)} into wall ${wall} of ${where}`); break; }
      if (OUTSIDE_ONLY.has(t.type) && inRoom(b, t.at)) { put('building', 'high', 0.5, [b.floor.id], `${t.name} stands inside ${where}`); break; }
    }
  }
  return out;
}

/** Whether the upper thing stands on or in the lower one. */
const rests = (a: Thing, b: Thing) => {
  const [hi, lo] = a.z0 >= b.z0 ? [a, b] : [b, a];
  return hi.z0 >= lo.z0 + 0.05 && lo.polys.some(p => inside(hi.at, p));
};

/** How deep two things are in each other when that is not ordinary; 0 when it is, or when they do not meet. */
function clash(a: Thing, b: Thing, into: number): number {
  const kinds = [a.kind, b.kind], has = (k: Kind) => kinds.includes(k), only = (...ks: Kind[]) => kinds.every(k => ks.includes(k));
  // planting, hedges, fences and posts grow and stand in each other; two trunks in one place are a fault
  if (!has('solid') && !only('trunk')) return 0;
  if ((has('soft') || has('trunk')) && (a.type === 'planter' || b.type === 'planter')) return 0;
  if ((SEATS.has(a.type) && SURFACES.has(b.type)) || (SEATS.has(b.type) && SURFACES.has(a.type))) return 0;
  const other = a.span ? b : a, [z0, z1] = (a.span ?? b.span)?.(other.at) ?? [b.z0, b.z1];
  const vertical = Math.min(other.z1, z1) - Math.max(other.z0, z0);
  if (vertical <= 0.05 || rests(a, b)) return 0;
  const d = overlap(a.polys, b.polys);
  if (d == null) return 0;
  if (has('soft')) {
    const [plant, hard] = a.kind === 'soft' ? [a, b] : [b, a];
    if (!hard.polys.some(p => inside(plant.at, p))) return 0;
  }
  // things are pushed into a hedge or set against a fence
  if (d <= (has('line') ? Math.max(0.15, into) : into)) return 0;
  return Math.min(d, vertical);
}

function pairFindings(things: Thing[], into: number): Finding[] {
  const out: Finding[] = [], boxes = things.map(t => bounds(t.polys.flat()));
  for (let i = 0; i < things.length; i++) for (let j = i + 1; j < things.length; j++) {
    if (apart(boxes[i], boxes[j])) continue;
    const a = things[i], b = things[j], d = clash(a, b, into);
    if (d <= into) continue;
    out.push(finding('clipping', ladder(d), d, {
      ref: a.id, place: a.src, floor: 'site', what: b.id, ids: [a.id, b.id], uids: [a.uid, b.uid], interior: false,
      reason: `${a.name} and ${b.name} are ${cm(d)} into each other`,
      box: boxOf([...a.polys, ...b.polys], Math.min(a.z0, b.z0), Math.max(a.z1, b.z1)), group: `clipping:site:${a.type}+${b.type}`,
    }));
  }
  return out;
}

/** What stands in a way through (a zone in plan, from z0 to z1), deepest first. */
function inWay(things: Thing[], zone: Poly[], z0: number, z1: number): { t: Thing; depth: number }[] {
  const zb = bounds(zone.flat());
  const mid: P2 = [(zb[0] + zb[2]) / 2, (zb[1] + zb[3]) / 2];
  return things.flatMap(t => {
    if (upright(t, z0, z1, mid) <= 0 || apart(zb, bounds(t.polys.flat()))) return [];
    const depth = overlap(t.polys, zone);
    return depth != null && depth > BLOCKS ? [{ t, depth }] : [];
  }).sort((a, b) => b.depth - a.depth);
}
const parts = (hits: { t: Thing; depth: number }[]) => hits.map(h => `${h.t.name} stands ${cm(h.depth)} into the way through it`).join(', ');

const reaches = (hits: { t: Thing; depth: number }[], detail?: boolean) =>
  detail ? { reaches: hits.map((h): [string, number] => [h.t.id, Number(h.depth.toFixed(3))]) } : {};

function doorFindings(house: House, things: Thing[], built: Built[], detail?: boolean): Finding[] {
  const out: Finding[] = [];
  for (const b of built) {
    const f = b.floor, thickness = (src: string) => { const i = wallAt(f, src); return i < 0 ? undefined : wallSegment(f.walls[i], i).thickness; };
    for (const door of f.doors.filter((d: Door) => d.outer)) {
      const zones = swingLeaves(door).map(d => doorZone(d, { thickness, passageDepth: ruleLimit(house, 'door-blocked') })).filter(z => !!z)
        .flatMap(z => [z.swing, z.passage]).filter(z => z.length >= 3).map(z => z.map(q => toSite(f.frame, q)) as Poly);
      if (!zones.length) continue;
      // a car kept in the garage stands inside its own door
      const hits = inWay(things.filter(t => !(t.type === 'car' && inRoom(b, t.at))), zones, f.z + SILL, f.z + door.height);
      if (!hits.length) continue;
      const car = !!door.overhead && hits.every(h => h.t.type === 'car');
      out.push(finding('doors', car ? 'medium' : 'high', hits[0].depth, {
        ref: door.src, floor: f.id, what: 'garden', ids: [door.src, ...hits.map(h => h.t.id)], uids: hits.map(h => h.t.uid), interior: false,
        reason: `The door "${door.name}" is blocked from outside: ${parts(hits)}`,
        box: boxOf([...zones, ...hits.flatMap(h => h.t.polys)], f.z, f.z + door.height), ...reaches(hits, detail),
      }));
    }
  }
  return out;
}

function gateFindings(house: House, things: Thing[], ground: (x: number, y: number) => number, detail?: boolean): Finding[] {
  const out: Finding[] = [];
  for (const f of house.site.features ?? []) {
    if (!f.gates?.length) continue;
    for (const g of gateFrames(f)) {
      const mid: P2 = [(g.hinge[0] + g.free[0]) / 2, (g.hinge[1] + g.free[1]) / 2];
      const width = Math.hypot(g.free[0] - g.hinge[0], g.free[1] - g.hinge[1]);
      const zone = rotatedRect(mid, width, 2 * ruleLimit(house, 'door-blocked'), g.angle), z = ground(mid[0], mid[1]) + f.z;
      const hits = inWay(things.filter(t => t.uid !== f.uid), [zone], z + SILL, z + 1.8);
      if (!hits.length) continue;
      out.push(finding('doors', 'medium', hits[0].depth, {
        ref: f.uid, place: f.src, floor: 'site', what: `gate:${g.index}`, ids: [f.uid, ...hits.map(h => h.t.id)], uids: [f.uid, ...hits.map(h => h.t.uid)], interior: false,
        reason: `The gate in ${f.name || f.uid} is blocked: ${parts(hits)}`,
        box: boxOf([zone, ...hits.flatMap(h => h.t.polys)], z, z + 1.8), ...reaches(hits, detail),
      }));
    }
  }
  return out;
}

/** What convex pieces take of a path's width in one slice of it: [from, to] across, metres from its middle. The slice
 *  lies at `at`, across `dir`, SLICE long, so that a fence straight across is met too. */
function taken(at: P2, dir: P2, polys: Poly[]): [number, number][] {
  return polys.flatMap(poly => {
    let q: P2[] = poly.map(p => [(p[1] - at[1]) * dir[0] - (p[0] - at[0]) * dir[1], (p[0] - at[0]) * dir[0] + (p[1] - at[1]) * dir[1]]);
    for (const side of [1, -1]) {
      const out: P2[] = [];
      q.forEach((v, i) => {
        const w = q[(i + 1) % q.length], a = v[1] * side - SLICE / 2, b = w[1] * side - SLICE / 2;
        if (a <= 0) out.push(v);
        if ((a <= 0) !== (b <= 0)) out.push([v[0] + (w[0] - v[0]) * a / (a - b), v[1] + (w[1] - v[1]) * a / (a - b)]);
      });
      q = out;
    }
    return q.length ? [[Math.min(...q.map(v => v[0])), Math.max(...q.map(v => v[0]))] as [number, number]] : [];
  });
}

/** The widest free stretch of a width round the middle, past what is taken of it. */
function freeGap(width: number, spans: [number, number][]): number {
  let free = 0, at = -width / 2;
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) { free = Math.max(free, Math.min(from, width / 2) - at); at = Math.max(at, to); }
  return Math.max(free, width / 2 - at);
}

function pathFindings(house: House, things: Thing[], ground: (x: number, y: number) => number, floorZ: (id: string) => number | undefined): Finding[] {
  const out: Finding[] = [], WALKWAY = ruleLimit(house, 'walkway');
  // a car on a drive is what the drive is for
  const obstacles = things.filter(t => t.type !== 'car').map(t => ({ t, bb: bounds(t.polys.flat()) }));
  for (const f of house.site.features ?? []) {
    const width = f.width ?? 0;
    if ((f.type !== 'path' && f.type !== 'driveway') || width < WALKWAY) continue;
    const level = f.level ? floorZ(f.level) : undefined;
    let worst: { at: P2; gap: number; hits: Thing[] } | null = null;
    for (const { at, dir } of along(shapeOf(f) as P2[], SLICE, 0.5)) {
      const bb = [at[0] - width / 2, at[1] - width / 2, at[0] + width / 2, at[1] + width / 2], z = (level ?? ground(at[0], at[1])) + f.z;
      // only what is at a walker's height: not under the path, not a crown or a bridge over it
      const near = obstacles.filter(o => !apart(bb, o.bb) && upright(o.t, z + 0.15, z + 1.8, at) > 0).map(o => o.t);
      if (!near.length) continue;
      const hits = near.filter(t => freeGap(width, taken(at, dir, t.polys)) < width - 1e-6);
      if (!hits.length) continue;
      const gap = freeGap(width, hits.flatMap(t => taken(at, dir, t.polys)));
      if (gap < WALKWAY && (!worst || gap < worst.gap)) worst = { at, gap, hits };
    }
    if (!worst) continue;
    const { at, gap, hits } = worst, z = (level ?? ground(at[0], at[1])) + f.z;
    out.push(finding('walkway', 'medium', WALKWAY - gap, {
      ref: f.uid, place: f.src, floor: 'site', what: 'garden', ids: [f.uid, ...hits.map(t => t.id)], uids: hits.map(t => t.uid), interior: false,
      reason: `${f.name || f.uid} cannot be passed: ${hits.map(t => t.name).join(', ')} leave${hits.length > 1 ? '' : 's'} ${cm(gap)} free`,
      box: boxOf([rotatedRect(at, width, width, 0), ...hits.flatMap(t => t.polys)], z, z + 1.5),
    }));
  }
  return out;
}

/** Wholly outside the property outline. Without an outline there is nothing to be outside of. */
function plotFindings(house: House, things: Thing[]): Finding[] {
  const plot = house.site.parcel?.outline;
  if (!plot || plot.length < 3) return [];
  const meets = (p: P2) => inside(p, plot) || plot.some((a, i) => {
    const b = plot[(i + 1) % plot.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t) <= 0.1;
  });
  // a mailbox stands by the road, and a boat may lie in the water past the outline
  return things.filter(t => t.type !== 'mailbox' && !Object.hasOwn(BOATS, t.type) && !t.polys.some(q => q.some(meets)) && !meets(t.at)
    && !t.runs.some(run => along(run, 0.25).some(p => meets(p.at))))
    .map(t => finding('placement', 'medium', 0.5, {
      ref: t.id, place: t.src, floor: 'site', what: 'plot', ids: [t.id], uids: [t.uid], interior: false,
      reason: `${t.name} stands outside the property outline`, box: boxOf(t.polys, t.z0, t.z1), group: `placement:site:${t.type}`,
    }));
}

export function gardenFindings(house: House, opts: BodyOptions & { detail?: boolean } = {}): Finding[] {
  const grid = house.site.terrain ? solveTerrain(house.site) : null;
  const ground = (x: number, y: number) => (grid ? groundAt(grid, x, y) : house.site.grade);
  const floorZ = (id: string) => house.floors.find(f => f.id === id)?.z;
  const body = { models: house.models, ...opts };
  const things = [
    ...(house.site.outdoor ?? []).map(it => outdoorThing(standing(house, it), ground, body)),
    ...(house.site.features ?? []).map(f => featureThing(f, ground, floorZ)),
  ].filter((t): t is Thing => !!t);
  if (!things.length) return [];
  const built = buildingsOf(house);
  return [...buildingFindings(things, built, ruleLimit(house, 'in-wall')), ...pairFindings(things, ruleLimit(house, 'overlap')), ...doorFindings(house, things, built, opts.detail),
    ...gateFindings(house, things, ground, opts.detail), ...pathFindings(house, things, ground, floorZ), ...plotFindings(house, things)];
}
