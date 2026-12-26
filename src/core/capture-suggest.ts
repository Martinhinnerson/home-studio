// H2 (#261) · Assisted reality capture, first slice: turn a registered capture (src/io/capture-import.ts) into suggestions against a house.
// Every suggestion names its source (file, element index) and confidence. A dimension is `needs_confirmation` when the scan's
// confidence is below the threshold or the value differs from the model by more than the tolerance; small differences within the
// tolerance are `tolerance` (confirmed by it). Adoption (a #260 alternative) is refused while any dimension still needs confirmation;
// a confirmation is `capture confirm` or a guided measurement (#262) of the same target. Pure: no files here.
import { basename } from 'node:path';
import { defaultOpeningWidth } from './normalize.ts';
import { DEFAULTS, ITEM_TYPES_FALLBACK } from './capture-defaults.ts';
import { stableIdAt } from './stable-ids.ts';
import { findMarked } from './certainty.ts';
import { namedReadings, type Session } from './measure-session.ts';
import type { Capture, CapOpening, CapWall, P2, Src } from '../io/capture-import.ts';
import { markOuter, type OuterMarks } from './outer-walls.ts';
import { centroid, inPoly, polyArea, roomName, wallLoops } from './capture-rooms.ts';
import { lenRaw, showArea, showLength } from './display-units.ts';

export type DimWhat = 'wall.length' | 'opening.width' | 'opening.height' | 'opening.sill' | 'opening.offset' | 'object.size' | 'floor.height';
export interface Dim {
  id: string; what: DimWhat; value: number; model: number | null; delta: number | null;
  status: 'ok' | 'tolerance' | 'needs_confirmation'; reason?: string;
  /** the guided-measurement target that can confirm it (an element already in the house) */
  target?: { id: string; what: string };
  confirmed?: { by: 'user' | 'measurement'; value: number; at: string };
}
export interface Suggestion {
  id: string; kind: 'wall' | 'opening' | 'object' | 'room' | 'floor'; action: 'update' | 'new' | 'match'; label: string;
  source: Src[]; confidence: number; data: Record<string, any>; dims: Dim[];
}
export interface CaptureSet {
  version: 1; file: string; created: string; threshold: number; tolerance: number; floor: string;
  alignment: Capture['alignment']; warnings: string[]; suggestions: Suggestion[];
  /** every floor the set touches (a multi-storey scan), the first one is `floor` */
  floors?: string[];
  /** what the house keeps over the scan: confirmed (marked) measurements, names people gave (#389) */
  kept?: string[];
  /** walls marked outer, and those that may be but are not (#678) */
  outside?: OuterMarks;
  /** a room scan: it sees walls from inside only */
  scanned?: boolean;
  /** the corners of the picture a plan was traced from, in the house's metres */
  view?: P2[];
  /** a later re-import of the same capture replaced this one (its alternative's name) */
  supersededBy?: string;
}
export interface SuggestOptions { threshold?: number; tolerance?: number; floor?: string; now?: Date; snap?: number;
  /** number suggestions from c<idStart+1> (one set over several floors) */ idStart?: number;
  /** the floor is new: suggest floor.add first (at z when the scan gives the storey's level) */ newFloor?: { id: string; name: string; z?: number };
  /** suggest rooms (closed wall loops) and the ceiling height (from wall heights); on for RoomPlan */ rooms?: boolean;
  /** a floor above this one exists or comes with the scan (stairs climb to it) */ above?: boolean;
  /** ids already given out (new walls, room keys) by earlier floors of the same set; added to */ taken?: Set<string>;
  /** the scan may show only a part of the house (the editor's review): a scanned wall that lies along house walls is those
   *  walls, and one of their ends moves only where the scan shows the same corner or goes past it */ part?: boolean;
  /** suggest changes to confirmed measurements too, named in `data.locked`, instead of keeping them back */ offerConfirmed?: boolean;
  /** the house floors the storeys go to, bottom up (ids); default: every floor by its height */ stack?: string[];
  /** names for new rooms, things and storeys, in the reader's language */ say?: (word: string, n?: number) => string }

const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const lineOf = (w: any): [P2, P2] => Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] : [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const angleBetween = (a: P2, b: P2, c: P2, d: P2) => {      // between two segments, 0..90 degrees (direction ignored)
  const x = Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.atan2(d[1] - c[1], d[0] - c[0]);
  const m = Math.abs(((x * 180 / Math.PI) % 180 + 180) % 180);
  return Math.min(m, 180 - m);
};
/** Position of p along a→b (metres from a) and its distance from the line. */
const along = (a: P2, b: P2, p: P2) => {
  const L = dist(a, b) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, dx = p[0] - a[0], dy = p[1] - a[1];
  return { t: dx * ux + dy * uy, d: Math.abs(-dx * uy + dy * ux), len: L, u: [ux, uy] as P2 };
};

// ---- walls: snap and merge ---------------------------------------------------------------------------

interface Seg { from: P2; to: P2; confidence: number; thickness?: number; height?: number; src: Src[] }

/** Endpoints within `snap` m of each other become one point; then near-collinear overlapping or touching segments merge into one, unless their thicknesses differ. */
export function tidyWalls(walls: CapWall[], snap = 0.05): Seg[] {
  const pts: P2[] = [];
  const sn = (p: P2): P2 => {
    const hit = pts.find((q) => dist(p, q) <= snap);
    if (hit) return hit;
    pts.push(p); return p;
  };
  let segs: Seg[] = walls.map((w) => ({ from: sn(w.from), to: sn(w.to), confidence: w.confidence, thickness: w.thickness, height: w.height, src: [w.src] }));
  for (let again = true; again;) {
    again = false;
    outer: for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i], b = segs[j];
      if (angleBetween(a.from, a.to, b.from, b.to) > 3) continue;
      const pa = along(a.from, a.to, b.from), pb = along(a.from, a.to, b.to);
      if (pa.d > snap || pb.d > snap) continue;
      const lo = Math.min(pa.t, pb.t), hi = Math.max(pa.t, pb.t);
      if (lo > pa.len + 0.1 || hi < -0.1) continue;                  // a gap wider than 10 cm: two walls
      // one that goes on much thicker or thinner is another wall: an outer wall that runs on inside (#678)
      if (a.thickness && b.thickness && Math.abs(a.thickness - b.thickness) > 0.05 && Math.min(pa.len, hi) - Math.max(0, lo) < 0.1) continue;
      const t0 = Math.min(0, lo), t1 = Math.max(pa.len, hi), u = pa.u;
      const m: Seg = { from: [a.from[0] + u[0] * t0, a.from[1] + u[1] * t0], to: [a.from[0] + u[0] * t1, a.from[1] + u[1] * t1], confidence: Math.min(a.confidence, b.confidence), thickness: a.thickness ?? b.thickness, height: a.height ?? b.height, src: [...a.src, ...b.src] };
      m.from = [r3(m.from[0]), r3(m.from[1])]; m.to = [r3(m.to[0]), r3(m.to[1])];
      segs = segs.filter((_, q) => q !== i && q !== j); segs.splice(i, 0, m);
      again = true; break outer;
    }
  }
  return segs;
}

// ---- the suggestions ---------------------------------------------------------------------------------

const OBJECT_TYPES: Record<string, string> = { couch: 'sofa', sofa: 'sofa', loveseat: 'sofa', armchair: 'armchair', chair: 'chair', stool: 'chair', table: 'table', 'dining table': 'table', 'coffee table': 'table', desk: 'desk',
  bed: 'bed', wardrobe: 'wardrobe', closet: 'closet', cabinet: 'sideboard', sideboard: 'sideboard', shelf: 'bookcase', bookcase: 'bookcase', tv: 'tv', television: 'tv', refrigerator: 'fridge', fridge: 'fridge',
  toilet: 'toilet', sink: 'washbasin', washbasin: 'washbasin', bathtub: 'bathtub', tub: 'bathtub', shower: 'shower', washer: 'washer', 'washing machine': 'washer', stove: 'kitchen', oven: 'kitchen', kitchen: 'kitchen', radiator: 'radiator', plant: 'plant', piano: 'piano', rug: 'rug',
  // Apple RoomPlan object categories (lowercased)
  storage: 'sideboard', dishwasher: 'kitchen', washerdryer: 'washer', fireplace: 'box', stairs: 'stair' };
export const objectType = (category: string): { type: string; mapped: boolean } => {
  const t = Object.hasOwn(OBJECT_TYPES, category.toLowerCase()) ? OBJECT_TYPES[category.toLowerCase()] : undefined;
  if (t === 'stair' || (t === 'box' && category.toLowerCase() === 'fireplace')) return { type: t, mapped: true };
  return t && ITEM_TYPES_FALLBACK.includes(t) ? { type: t, mapped: true } : { type: 'box', mapped: false };
};

export function suggest(raw: any, cap: Capture, o: SuggestOptions = {}): CaptureSet {
  const threshold = o.threshold ?? 0.7, tol = o.tolerance ?? 0.05;
  const floors: any[] = Array.isArray(raw?.floors) ? raw.floors : [];
  const fi = o.floor ?? cap.floor ? floors.findIndex((f) => String(f.id) === (o.floor ?? cap.floor)) : Math.max(0, floors.findIndex((f) => (f.walls ?? []).length));
  if (fi < 0 || !floors[fi]) throw new Error(`there is no floor '${o.floor ?? cap.floor}' in the house`);
  const fl = floors[fi], floor = String(fl.id), d = { ...DEFAULTS, ...(raw.defaults ?? {}) } as typeof DEFAULTS;
  const out: Suggestion[] = [], warnings = [...cap.warnings];
  let n = o.idStart ?? 0; const nid = () => `c${++n}`;
  const kept: string[] = [], say = o.say ?? ((w: string) => w);
  const held = (ref: string): Set<string> => { try { return findMarked(raw, ref)?.confirmed ?? new Set(); } catch { return new Set(); } };
  const needs = (c: number) => c < threshold;

  const mk = (id: string, what: DimWhat, value: number, model: number | null, conf: number, target?: Dim['target'], shift?: number): Dim => {
    const delta = model === null ? null : r3(value - model);
    const dim: Dim = { id, what, value: r3(value), model: model === null ? null : r3(model), delta, status: 'ok', ...(target ? { target } : {}) };
    const mag = model === null ? Infinity : Math.max(Math.abs(delta!), shift ?? 0);   // how far it is from the house
    if (mag > 0.005 && needs(conf)) { dim.status = 'needs_confirmation'; dim.reason = `confidence ${conf} is below ${threshold}`; }
    else if (mag > tol && mag !== Infinity) { dim.status = 'needs_confirmation'; dim.reason = `differs from the house by ${r3(mag)} m (more than ${lenRaw(tol)})`; }
    else if (mag > 0.005 && mag !== Infinity) { dim.status = 'tolerance'; dim.reason = `differs from the house by ${r3(mag)} m, within ${lenRaw(tol)}`; }
    return dim;
  };

  // the ceiling: the floor's height from the scan's wall heights (their median), and floor.add for a floor the house lacks
  let floorSg: Suggestion | null = null;
  if (o.rooms || o.newFloor) {
    const hs = cap.walls.map((w) => w.height).filter((h): h is number => typeof h === 'number' && h > 0).sort((a, b) => a - b);
    const cs = cap.walls.map((w) => w.confidence).sort((a, b) => a - b), conf = cs.length ? cs[cs.length >> 1] : 0.5;
    const id = nid(), model = typeof fl.height === 'number' ? fl.height : d.height;
    floorSg = { id, kind: 'floor', action: o.newFloor ? 'new' : 'match', label: o.newFloor ? `new floor ${floor}` : `floor ${floor} height`, source: [], confidence: conf, data: { floor, ...(o.newFloor ? { name: o.newFloor.name, ...(o.newFloor.z !== undefined ? { z: o.newFloor.z } : {}) } : {}) }, dims: [] };
    if (hs.length) {
      const h = hs.length % 2 ? hs[hs.length >> 1] : (hs[hs.length / 2 - 1] + hs[hs.length / 2]) / 2;
      floorSg.source = cap.walls.filter((w) => w.height).map((w) => w.src).slice(0, 1);
      const lock = !o.newFloor && held(floor).has('height') && Math.abs(h - model) > 0.0005;
      if (lock && o.offerConfirmed) floorSg.data.locked = ['height'];
      if (lock && !o.offerConfirmed) kept.push(`floor ${floor}: height ${lenRaw(model)} is confirmed in the house (the scan says ${r3(h)} m)`);
      else {
        const dim = mk(`${id}.height`, 'floor.height', h, o.newFloor ? null : model, conf, o.newFloor ? undefined : { id: floor, what: 'floor.height' });
        floorSg.dims.push(dim);
        if (!o.newFloor && Math.abs(h - model) > 0.005) floorSg.action = 'update';
      }
    }
    out.push(floorSg);
  }

  // walls
  const house = (fl.walls ?? []).map((w: any, wi: number) => {
    if (!(Array.isArray(w) || (isObj(w) && Array.isArray(w.from) && Array.isArray(w.to)))) return null;   // curved or odd walls are left alone
    const [a, b] = lineOf(w), sid = isObj(w) ? stableIdAt(raw, ['floors', fi, 'walls', wi]) : null;
    const ref = sid ?? `${floor}.walls[${wi}]`;
    return { wi, a, b, ref, target: ref };
  }).filter(Boolean) as { wi: number; a: P2; b: P2; ref: string; target: string }[];
  const segs = tidyWalls(cap.walls, o.snap ?? 0.05);
  // best matches first, each house wall once
  const cands: { si: number; h: typeof house[number]; perp: number }[] = [];
  segs.forEach((s, si) => house.forEach((h) => {
    if (angleBetween(s.from, s.to, h.a, h.b) > 5) return;
    const p = along(h.a, h.b, s.from), q = along(h.a, h.b, s.to);
    const mid = along(h.a, h.b, [(s.from[0] + s.to[0]) / 2, (s.from[1] + s.to[1]) / 2]);
    const lo = Math.max(0, Math.min(p.t, q.t)), hi = Math.min(p.len, Math.max(p.t, q.t));
    if (mid.d > 0.3 || hi - lo < 0.5 * Math.min(p.len, dist(s.from, s.to))) return;
    cands.push({ si, h, perp: mid.d });
  }));
  cands.sort((x, y) => x.perp - y.perp);
  const segHouse = new Map<number, (typeof house)[number]>(), used = new Set<number>();
  for (const c of cands) if (!segHouse.has(c.si) && !used.has(c.h.wi)) { segHouse.set(c.si, c.h); used.add(c.h.wi); }
  // a scan of one room sees a stretch of a long wall: it lies along the wall, or along several that follow each other
  const again = new Set<number>();                              // along a wall that another scanned wall stands for
  if (o.part) segs.forEach((s, si) => {
    const L = dist(s.from, s.to), on = house.map((h) => {
      const f = along(h.a, h.b, s.from), g = along(h.a, h.b, s.to), p = along(s.from, s.to, h.a).t, q = along(s.from, s.to, h.b).t;
      return { h, off: Math.max(f.d, g.d), turned: angleBetween(s.from, s.to, h.a, h.b), lo: Math.max(0, Math.min(p, q)), hi: Math.min(L, Math.max(p, q)) };
    }).filter((x) => x.turned <= 5 && x.off <= tol + 0.001 && x.hi - x.lo > 0.05).sort((x, y) => x.lo - y.lo);
    let bare = 0, at = 0;
    for (const x of on) { bare += Math.max(0, x.lo - at); at = Math.max(at, x.hi); }
    if (!on.length || bare + L - at > 2 * tol) return;
    const own = segHouse.get(si);
    if (own && on.some((x) => x.h === own)) { if (on.length > 1) again.add(si); return; }
    segHouse.set(si, on.reduce((x, y) => (y.hi - y.lo > x.hi - x.lo ? y : x)).h);
    again.add(si);
  });
  /** Where the ends of a house wall go: with the scan where it shows the same corner or runs past the end, else only sideways. */
  const partEnds = (si: number, h: (typeof house)[number], from: P2, to: P2): [P2, P2] => {
    if (again.has(si)) return [h.a, h.b];
    const L = dist(h.a, h.b) || 1, u: P2 = [(h.b[0] - h.a[0]) / L, (h.b[1] - h.a[1]) / L];
    return ([[from, h.a, -1], [to, h.b, 1]] as [P2, P2, number][]).map(([p, end, way]) => {
      const d: P2 = [p[0] - end[0], p[1] - end[1]], past = (d[0] * u[0] + d[1] * u[1]) * way, side = -d[0] * u[1] + d[1] * u[0];
      const corner = segs.some((s, k) => { const o2 = segHouse.get(k); return k !== si && !!o2 && o2 !== h && angleBetween(s.from, s.to, from, to) > 20
        && (dist(s.from, p) < 0.05 || dist(s.to, p) < 0.05) && (dist(o2.a, end) < 0.05 || dist(o2.b, end) < 0.05); });
      return corner || past > tol ? p : Math.abs(side) > tol ? [r3(end[0] - u[1] * side), r3(end[1] + u[0] * side)] as P2 : end;
    }) as [P2, P2];
  };
  const wallOf = new Map<number, Suggestion>();
  let newId = 0; const existingIds = o.taken ?? new Set<string>();
  for (const f of floors) for (const w of f.walls ?? []) if (isObj(w) && w.id) existingIds.add(String(w.id));
  segs.forEach((s, si) => {
    const h = segHouse.get(si), id = nid();
    let from = s.from, to = s.to;
    if (h && dist(from, h.a) + dist(to, h.b) > dist(from, h.b) + dist(to, h.a)) [from, to] = [to, from];
    if (h && o.part) [from, to] = partEnds(si, h, from, to);
    const length = dist(from, to);
    const sg: Suggestion = { id, kind: 'wall', action: 'new', label: '', source: s.src, confidence: s.confidence, data: { floor, from, to }, dims: [] };
    if (h) {
      const dev = Math.max(dist(from, h.a), dist(to, h.b));
      sg.action = dev > 0.005 ? 'update' : 'match';
      const lock = [...held(h.ref)].filter((q) => ['length', 'position', 'angle'].includes(q));
      if (sg.action === 'update' && lock.length && o.offerConfirmed) sg.data.locked = lock;
      else if (sg.action === 'update' && lock.length) {
        kept.push(`wall ${h.ref}: ${lock.join(', ')} confirmed in the house; the scan's ${r3(dev)} m move is not taken`);
        sg.action = 'match'; sg.data.kept = lock; from = h.a; to = h.b;
      }
      sg.label = `wall ${h.ref}`; Object.assign(sg.data, { ref: h.ref, houseFrom: h.a, houseTo: h.b });
      sg.dims.push(mk(`${id}.length`, 'wall.length', length, dist(h.a, h.b), s.confidence, { id: h.target, what: 'wall.length' }, dev));
    } else {
      let wid: string; do { wid = `scan-w${++newId}`; } while (existingIds.has(wid));
      existingIds.add(wid);
      sg.label = `new wall ${wid}`; Object.assign(sg.data, { id: wid, ...(s.thickness ? { thickness: r3(s.thickness) } : {}) });
      sg.dims.push(mk(`${id}.length`, 'wall.length', length, null, s.confidence));
    }
    out.push(sg); wallOf.set(si, sg);
  });

  // openings
  const placed = new Map<string, number>();   // per wall: count, for ids
  cap.openings.forEach((op: CapOpening) => {
    let best: { si: number; t: number; d: number } | null = null;
    segs.forEach((s, si) => { const p = along(s.from, s.to, op.at); if (p.t >= -0.05 && p.t <= p.len + 0.05 && (!best || p.d < best.d)) best = { si, t: p.t, d: p.d }; });
    if (!best || (best as any).d > 0.2) { warnings.push(`${op.src.file} opening ${op.src.index}: no wall under it, left out`); return; }
    const { si, t } = best as { si: number; t: number; d: number };
    const w = wallOf.get(si)!, id = nid(), kindName = op.type;
    const conf = Math.min(op.confidence, 1);
    const sg: Suggestion = { id, kind: 'opening', action: 'new', label: '', source: [op.src], confidence: conf, data: { floor, wall: w.data.ref ?? w.data.id, newWall: w.action === 'new', kind: kindName, centre: r3(t), at: [r3(op.at[0]), r3(op.at[1])] }, dims: [] };
    // with a part scanned, the wall right under it: the scanned wall may lie along several
    const under = !o.part ? [] : house.filter((x) => angleBetween(x.a, x.b, segs[si].from, segs[si].to) <= 5).map((x) => ({ x, p: along(x.a, x.b, op.at) })).filter(({ p }) => p.d <= 0.3 && p.t >= 0 && p.t <= p.len).sort((x, y) => x.p.d - y.p.d);
    const h = under[0]?.x ?? segHouse.get(si);
    if (o.part && h) Object.assign(sg.data, { wall: h.ref, newWall: false });
    let ex: { ref: string; target: string; width: number; sill: number; height: number; centre: number; door: any } | null = null;
    if (h) {
      const wall = fl.walls[h.wi];
      const pr = along(h.a, h.b, op.at); sg.data.centre = r3(pr.t);
      (isObj(wall) ? wall.openings ?? [] : []).forEach((e: any, j: number) => {
        if (!isObj(e) || Array.isArray(e.points) || e.type !== kindName) return;
        const width = typeof e.width === 'number' ? e.width : defaultOpeningWidth(raw, fl, kindName);
        const centre = (+e.offset || 0) + width / 2;
        if (Math.abs(centre - pr.t) > 0.3 || (ex && Math.abs(ex.centre - pr.t) <= Math.abs(centre - pr.t))) return;
        const sill = kindName === 'door' ? 0 : typeof e.sill === 'number' ? e.sill : d.sill;
        const height = kindName === 'door' ? (typeof e.door?.height === 'number' ? e.door.height : d.door_height) : (typeof e.head === 'number' ? e.head : d.head) - sill;
        const tid = typeof e.id === 'string' && e.id ? e.id : `${h.ref}.openings[${j}]`;
        ex = { ref: tid, target: tid, width, sill, height, centre, door: e.door };
      });
    }
    const E = ex as null | { ref: string; target: string; width: number; sill: number; height: number; centre: number; door: any };
    const tg = (what: string) => E ? { id: E.target, what } : undefined;
    if (E) { sg.action = 'update'; sg.data.existing = E.ref; sg.data.existingDoor = E.door ?? null; sg.data.modelSill = E.sill; sg.label = `${kindName} ${E.ref}`; }
    else { const k = (placed.get(String(sg.data.wall)) ?? 0) + 1; placed.set(String(sg.data.wall), k); sg.label = `new ${kindName} on ${sg.data.wall}`; }
    sg.dims.push(mk(`${id}.width`, 'opening.width', op.width, E ? E.width : null, conf, tg('opening.width')));
    if (op.height !== undefined) sg.dims.push(mk(`${id}.height`, 'opening.height', op.height, E ? E.height : null, conf, tg('opening.height')));
    if (op.sill !== undefined && kindName !== 'door') sg.dims.push(mk(`${id}.sill`, 'opening.sill', op.sill, E ? E.sill : null, conf, tg('opening.sill')));
    if (E) sg.dims.push(mk(`${id}.offset`, 'opening.offset', sg.data.centre, E.centre, 1));
    if (E && o.offerConfirmed) {
      const lock = held(E.ref), hit = sg.dims.filter((x) => lock.has(x.what.split('.')[1]) && Math.abs(x.delta ?? 0) > 0.005).map((x) => x.what.split('.')[1]);
      if (hit.length) sg.data.locked = hit;
    }
    if (E && sg.dims.every((x) => x.delta === 0 || x.delta === null || Math.abs(x.delta) <= 0.005)) sg.action = 'match';
    out.push(sg);
  });

  // objects
  const items: any[] = (fl.furniture ?? []).filter((x: any) => isObj(x) && Array.isArray(x.at));
  cap.objects.forEach((ob) => {
    const { type, mapped } = objectType(ob.category), id = nid();
    const stairs: any[] = type === 'stair' ? (fl.stairs ?? []).filter((x: any) => isObj(x) && Array.isArray(x.rect)) : [];
    const hit = type === 'stair' ? stairs.find((x) => dist([(x.rect[0] + x.rect[2]) / 2, (x.rect[1] + x.rect[3]) / 2], ob.at) < 0.5) : items.find((x) => (x.type === type) && dist(x.at as P2, ob.at) < 0.5);
    const conf = ob.confidence;
    const sg: Suggestion = { id, kind: 'object', action: hit ? 'match' : 'new', label: `${hit ? '' : 'new '}${ob.category}${mapped ? '' : ' (no library type: a box)'}`, source: [ob.src], confidence: conf,
      data: { floor, type, name: say(ob.category), at: [r3(ob.at[0]), r3(ob.at[1])], rot: r3(ob.rot), size: ob.size[2] ? ob.size.map(r3) : ob.size.slice(0, 2).map(r3), category: ob.category,
        ...(type === 'stair' ? { up: 'eswn'[((Math.round((ob.up ?? ob.rot) / 90) % 4) + 4) % 4], ...(o.above ? {} : { rise: r3(ob.size[2]) }) } : {}) }, dims: [] };
    if (!hit) sg.dims.push(mk(`${id}.size`, 'object.size', ob.size[0], null, conf));
    out.push(sg);
  });
  // rooms: closed loops of the tidied walls, named from RoomPlan sections or their objects; a house room under one keeps its name
  if (o.rooms) {
    const houseRooms = (fl.rooms ?? []).filter(isObj).map((r: any) => ({ r, polys: roomPolys(r) })).filter((x: any) => x.polys.length);
    const names = new Set<string>([...(fl.rooms ?? []).filter(isObj).map((r: any) => String(r.name ?? ''))]);
    const keys = existingIds;
    for (const f of floors) for (const r of (f.rooms ?? []).filter(isObj)) keys.add(String(r.key ?? r.id ?? ''));
    const used = new Set<any>();
    for (const poly of wallLoops(segs)) {
      const id = nid(), c = centroid(poly), area = r3(polyArea(poly));
      const { name: want, from: named } = roomName(poly, cap.sections ?? [], cap.objects);
      const hit = houseRooms.find((x: any) => !used.has(x.r) && x.polys.some((p: P2[]) => inPoly(c, p)));
      const sg: Suggestion = { id, kind: 'room', action: 'new', label: '', source: [], confidence: Math.min(...segs.filter((s) => poly.some((p) => dist(p, s.from) < 0.05 || dist(p, s.to) < 0.05)).map((s) => s.confidence), 1),
        data: { floor, points: poly, area, name: want, named }, dims: [] };
      if (hit) {
        used.add(hit.r);
        const key = String(hit.r.key ?? hit.r.id), had = String(hit.r.name ?? key);
        const hp = hit.polys.length === 1 ? hit.polys[0] : null, harea = hit.polys.reduce((s: number, p: P2[]) => s + Math.abs(polyArea(p)), 0);
        // a scan sees the walls' faces, a room may be drawn to their middle: with a part scanned, a strip along the walls is no difference
        const round = poly.reduce((n, p, i) => n + dist(p, poly[(i + 1) % poly.length]), 0);
        const same = o.part ? Math.abs(harea - area) <= round * 0.2 : Math.abs(harea - area) <= tol * 2 && (!hp || (hp.length === poly.length && poly.every((p) => hp.some((q: P2) => dist(p, q) <= tol))));
        Object.assign(sg.data, { ref: key, name: had, houseArea: r3(harea) });
        sg.label = `room ${key} (${had})`;
        if (had !== want && named !== 'default') kept.push(`room ${key}: keeps its name '${had}' (the scan suggests '${want}')`);
        if (!same) {
          const lock = [...held(key)].filter((q) => q === 'size' || q === 'area');
          if (lock.length && o.offerConfirmed) { sg.data.locked = lock; sg.action = 'update'; }
          else if (lock.length) kept.push(`room ${key}: ${lock.join(', ')} confirmed in the house; its outline is kept`);
          else sg.action = 'update';
        } else sg.action = 'match';
      } else {
        const own = say(want); let name = own; for (let k = 2; names.has(name); k++) name = `${own} ${k}`;
        names.add(name);
        const slug = (name === own ? want : name.replace(own, want)).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'room';
        let key = slug; for (let k = 2; keys.has(key); k++) key = `${slug}_${k}`;
        keys.add(key);
        Object.assign(sg.data, { key, name });
        sg.label = `new room ${name}`;
      }
      out.push(sg);
    }
  }
  if (floorSg && floorSg.action === 'match' && !floorSg.dims.length && !o.newFloor) out.splice(out.indexOf(floorSg), 1);
  const set: CaptureSet = { version: 1, file: cap.file, created: (o.now ?? new Date()).toISOString(), threshold, tolerance: tol, floor, alignment: cap.alignment, warnings, suggestions: out, ...(kept.length ? { kept } : {}), ...(cap.format === 'room-scan' || cap.format === 'roomplan' ? { scanned: true } : {}) };
  if (cap.format !== 'plan-image') markOuter(raw, set);           // a traced picture marks its own, once it has chosen its walls
  return set;
}

/** A house room's outline(s): its points, or each of its rects. */
function roomPolys(r: any): P2[][] {
  if (Array.isArray(r.points) && r.points.length >= 3) return [r.points.map((p: any) => [+p[0], +p[1]] as P2)];
  const rects = Array.isArray(r.rects) ? r.rects : Array.isArray(r.rect) ? [r.rect] : [];
  return rects.filter((q: any) => Array.isArray(q) && q.length === 4).map(([x0, y0, x1, y1]: number[]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]);
}

/** A capture over one or more storeys (RoomPlan `story`): each storey goes to a house floor, from `o.floor` (or the lowest) up
 *  the stack; a storey above the top floor becomes a new floor (floor.add). One set, numbered c1.. across them. */
export function suggestAll(raw: any, cap: Capture, o: SuggestOptions = {}): CaptureSet {
  const rooms = o.rooms ?? cap.format === 'roomplan';
  const stories = [...new Set([...cap.walls, ...cap.openings, ...cap.objects].map((x) => x.story ?? 0))].sort((a, b) => a - b);
  if (stories.length <= 1 && !rooms) return suggest(raw, cap, o);
  const floors: any[] = Array.isArray(raw?.floors) ? raw.floors : [];
  const stack = floors.map((f, i) => ({ f, i })).sort((a, b) => (+a.f.z || 0) - (+b.f.z || 0) || a.i - b.i).map((x) => x.f).filter((f) => !o.stack || o.stack.includes(String(f.id)));
  const want = o.floor ?? cap.floor;
  let base = want ? stack.findIndex((f) => String(f.id) === want) : 0;
  if (want && base < 0) throw new Error(`there is no floor '${want}' in the house`);
  if (stories.length === 1 && !want) base = Math.max(0, stack.findIndex((f) => (f.walls ?? []).length));
  let doc = raw, set: CaptureSet | null = null, prev: { story: number; z: number; height: number } | null = null;
  const ids = new Set(floors.map((f) => String(f.id))), taken = new Set<string>();
  stories.forEach((story, k) => {
    const part: Capture = { ...cap, walls: cap.walls.filter((w) => (w.story ?? 0) === story), openings: [], objects: cap.objects.filter((x) => (x.story ?? 0) === story),
      sections: (cap.sections ?? []).filter((x) => (x.story ?? 0) === story), warnings: k ? [] : cap.warnings };
    // openings keep their wall index into this storey's walls
    const map = new Map<number, number>(); cap.walls.forEach((w, i) => { if ((w.story ?? 0) === story) map.set(i, map.size); });
    part.openings = cap.openings.filter((x) => (x.story ?? 0) === story && map.has(x.wall)).map((x) => ({ ...x, wall: map.get(x.wall)! }));
    let fl = stack[base + k], newFloor: SuggestOptions['newFloor'];
    if (!fl) {
      let id = `scan-f${story}`; for (let q = 2; ids.has(id); q++) id = `scan-f${story}-${q}`;
      // the scan's storey levels give the pitch from the storey below (wall height plus the slab); without them floor.add stacks it
      const lv = cap.levels, pitch = prev && lv && lv[story] !== undefined && lv[prev.story] !== undefined ? lv[story] - lv[prev.story] : undefined;
      const z = prev && pitch !== undefined && pitch >= prev.height - 0.005 ? r3(prev.z + pitch) : undefined;
      if (prev && pitch !== undefined && z === undefined) set?.warnings.push(`storey ${story} is ${r3(pitch)} m above storey ${prev.story}, less than its wall height: stacked on top instead`);
      ids.add(id); newFloor = { id, name: o.say?.('storey', base + k + 1) ?? `Storey ${story + 1}`, ...(z !== undefined ? { z } : {}) };
      fl = { id, walls: [], rooms: [], furniture: [] };
      doc = { ...doc, floors: [...(doc.floors ?? []), fl] };
    }
    const s = suggest(doc, part, { ...o, floor: String(fl.id), idStart: set ? Math.max(0, ...set.suggestions.map((x) => +x.id.slice(1))) : o.idStart, newFloor, rooms, taken, above: k < stories.length - 1 || !!stack[base + k + 1] });
    const fs = s.suggestions.find((x) => x.kind === 'floor'), hd = fs?.dims.find((x) => x.what === 'floor.height');
    const fz = newFloor ? (newFloor.z ?? (prev ? prev.z + prev.height : 0)) : (+fl.z || 0);
    prev = { story, z: fz, height: hd ? effective(hd) : typeof fl.height === 'number' ? fl.height : (raw.defaults?.height ?? DEFAULTS.height) };
    if (!set) set = { ...s, floors: [s.floor] };
    else { set.suggestions.push(...s.suggestions); set.warnings.push(...s.warnings); set.floors!.push(s.floor); if (s.kept) set.kept = [...(set.kept ?? []), ...s.kept];
      if (s.outside) { const o = set.outside; set.outside = o ? { marked: o.marked + s.outside.marked, unmarked: [...o.unmarked, ...s.outside.unmarked], courts: [...o.courts, ...s.outside.courts] } : s.outside; } }
  });
  return set!;
}

// ---- values, ops ---------------------------------------------------------------------------------------

export const effective = (d: Dim) => d.confirmed?.value ?? d.value;
const dimOf = (s: Suggestion, w: DimWhat) => s.dims.find((d) => d.what === w);

/** The edit ops (the `edit` JSON shape) a suggestion stands for, with confirmed values in place. Matches give none. */
export function opsOf(s: Suggestion): Record<string, unknown>[] {
  if (s.action === 'match') return [];
  const D = s.data, ops: Record<string, unknown>[] = [];
  if (s.kind === 'wall') {
    const L = dimOf(s, 'wall.length')!, from = D.from as P2;
    let to = D.to as P2;
    if (L.confirmed && Math.abs(L.confirmed.value - L.value) > 0.0005) { const len = dist(from, to) || 1; to = [r3(from[0] + (to[0] - from[0]) / len * L.confirmed.value), r3(from[1] + (to[1] - from[1]) / len * L.confirmed.value)]; }
    if (s.action === 'new') return [{ op: 'wall.add', floor: D.floor, id: D.id, from, to, ...(D.thickness || (D.outer && D.usual) ? { thickness: D.thickness || D.usual } : {}), ...(D.outer ? { outer: true } : {}) }];
    if (dist(from, D.houseFrom) > 0.005) ops.push({ op: 'wall.move-end', wall: D.ref, end: 'from', at: from });
    if (dist(to, D.houseTo) > 0.005) ops.push({ op: 'wall.move-end', wall: D.ref, end: 'to', at: to });
    return ops;
  }
  if (s.kind === 'opening') {
    const W = dimOf(s, 'opening.width')!, H = dimOf(s, 'opening.height'), S = dimOf(s, 'opening.sill'), O = dimOf(s, 'opening.offset');
    const width = effective(W), height = H && effective(H), sill = S ? effective(S) : (D.modelSill ?? 0);
    // read off a picture (#612): the heights are the house's own, and the swing is said only where an arc showed it
    if (D.traced) return [{ op: 'opening.add', wall: D.wall, kind: D.kind, centre: D.centre, width, as: `traced-${s.id}`, ...(D.kind === 'door' && D.swing ? { door: { ...D.swing } } : {}), ...(D.kind === 'door' && D.style ? { style: D.style } : {}) }];
    if (s.action === 'new') {
      const op: Record<string, unknown> = { op: 'opening.add', wall: D.wall, kind: D.kind, centre: D.centre, width };
      if (D.kind === 'window') { if (S) op.sill = sill; if (height !== undefined) op.head = r3(sill + height); }
      if (D.kind === 'door' && height !== undefined) op.door = { height };
      return [op];
    }
    const set: Record<string, unknown> = {};
    if (W.delta === null || Math.abs(width - W.model!) > 0.005) { set.width = width; set.anchor = 'centre'; }
    if (S && Math.abs(sill - S.model!) > 0.005) set.sill = sill;
    if (H && Math.abs(height! - H.model!) > 0.005) {
      if (D.kind === 'door') set.door = { ...(D.existingDoor ?? {}), height };
      else if (D.kind === 'window') set.head = r3(sill + height!);
    } else if (D.kind === 'window' && set.sill !== undefined && H) set.head = r3(sill + height!);   // keep the height when the sill moves
    if (Object.keys(set).length) ops.push({ op: 'opening.set', opening: D.existing, ...set });
    if (O && Math.abs(effective(O) - O.model!) > 0.005) ops.push({ op: 'opening.move', opening: D.existing, centre: effective(O) });
    return ops;
  }
  if (s.kind === 'floor') {
    const H = dimOf(s, 'floor.height'), h = H ? effective(H) : undefined;
    if (s.action === 'new') return [{ op: 'floor.add', id: D.floor, name: D.name, ...(D.z !== undefined ? { z: D.z } : {}), ...(h !== undefined ? { height: h } : {}) }];
    return h !== undefined && H!.model !== null && Math.abs(h - H!.model) > 0.005 ? [{ op: 'floor.set', floor: D.floor, height: h }] : [];
  }
  if (s.kind === 'room') {
    if (s.action === 'new') return [{ op: 'room.add', floor: D.floor, key: D.key, name: D.name, points: D.points }];
    return [{ op: 'room.reshape', floor: D.floor, room: D.ref, points: D.points }];
  }
  const size = [...(D.size as number[])]; const Z = dimOf(s, 'object.size');
  if (Z) size[0] = effective(Z);
  if (D.type === 'stair') {
    const [w, d] = size, a = (D.rot as number) * Math.PI / 180, hx = (Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * d) / 2, hy = (Math.abs(Math.sin(a)) * w + Math.abs(Math.cos(a)) * d) / 2;
    const [x, y] = D.at as P2;
    return [{ op: 'stair.add', floor: D.floor, rect: [r3(x - hx), r3(y - hy), r3(x + hx), r3(y + hy)], up: D.up, ...(D.rise ? { rise: D.rise } : {}) }];
  }
  return [{ op: 'item.add', floor: D.floor, type: D.type, name: D.name, at: D.at, rot: D.rot, size }];
}
/** The certainty marks (#362) a suggestion leaves on the house once adopted: dimensions a person confirmed (`capture confirm`
 *  or a #262 measurement) become `confirmed`; scan values taken on the scan's confidence or within the tolerance `guessed`.
 *  Only for walls (new ones by their new id, updated ones by their ref) and updated openings: a new opening or object has no
 *  id yet to mark. A quantity the house (`raw`) already confirms is never guessed. Matches give none. */
export function markOpsOf(s: Suggestion, raw?: any): Record<string, unknown>[] {
  if (s.action === 'match') return [];
  const id = s.kind === 'wall' ? (s.action === 'new' ? s.data.id : s.data.ref) : s.kind !== 'opening' ? null : s.action === 'update' ? s.data.existing : s.data.traced ? `@traced-${s.id}` : null;
  if (typeof id !== 'string' || !id) return [];
  if (s.data.traced) {        // read off a picture (#590): all of it an estimate, but for a length somebody measured
    const done = s.dims.filter((d) => d.confirmed).map((d) => d.what.split('.')[1]);
    const about = { provenance: 'estimated', source: basename(s.source[0].file), date: new Date().toISOString().slice(0, 10) };
    return [{ op: 'guess', id, quantities: (s.kind === 'opening' ? ['width', 'offset'] : ['length', 'thickness', 'position', 'angle']).filter((q) => !done.includes(q)), ...about },
      ...(done.length ? [{ op: 'confirm', id, quantities: done }] : [])];
  }
  let held = new Set<string>();
  if (raw) { try { held = findMarked(raw, id)?.confirmed ?? held; } catch { /* not there yet */ } }
  const confirmed: string[] = [], guessed: string[] = [], pending: string[] = [];
  for (const d of s.dims) {
    const q = d.what.split('.')[1];
    if (d.confirmed) confirmed.push(q);
    else if (held.has(q)) continue;
    else if (d.status !== 'needs_confirmation') guessed.push(q);
    else pending.push(q);
  }
  // what the scan or plan gave is marked `imported` (#317), with the file as its source
  const file = s.source[0]?.file;
  const imported = { provenance: 'imported', ...(file ? { source: basename(file) } : {}), date: new Date().toISOString().slice(0, 10) };
  return [
    ...(confirmed.length ? [{ op: 'confirm', id, quantities: confirmed }] : []),
    ...(guessed.length ? [{ op: 'guess', id, quantities: guessed, ...imported }] : []),
    ...(pending.length ? [{ op: 'unmark', id, quantities: pending, ...imported }] : []),
    // an outer wall's thickness that the capture did not give (#678): written, so that it is a guess and not the scan's
    ...(s.kind === 'wall' && s.action === 'new' && s.data.outer && s.data.usual ? [{ op: 'guess', id, quantities: ['thickness'], provenance: 'estimated', date: imported.date }] : []),
  ];
}
export const allOps = (set: CaptureSet, raw?: any) => set.suggestions.flatMap((s) => [...opsOf(s), ...markOpsOf(s, raw)]);

// ---- confirmation ----------------------------------------------------------------------------------------

export const pending = (set: CaptureSet): Dim[] => set.suggestions.flatMap((s) => s.dims).filter((d) => d.status === 'needs_confirmation' && !d.confirmed);

/** Confirm a suggestion (all its pending dimensions) or one dimension (`c3.width`), optionally with a corrected value (metres). Returns the dimensions confirmed. */
export function confirm(set: CaptureSet, id: string, value?: number, by: 'user' | 'measurement' = 'user', now = new Date()): Dim[] {
  const s = set.suggestions.find((x) => x.id === id), dim = set.suggestions.flatMap((x) => x.dims).find((x) => x.id === id);
  if (!s && !dim) throw new Error(`no suggestion or dimension '${id}'. See capture list`);
  const dims = dim ? [dim] : s!.dims.filter((x) => x.status === 'needs_confirmation' && !x.confirmed);
  if (!dims.length) throw new Error(`'${id}' has nothing to confirm`);
  if (value !== undefined) {
    if (!(value > 0) || !Number.isFinite(value)) throw new Error('the confirmed value must be a positive number of metres');
    if (dims.length > 1) throw new Error(`'${id}' has ${dims.length} dimensions to confirm (${dims.map((x) => x.id).join(', ')}): give one of them with the value`);
  }
  for (const x of dims) x.confirmed = { by, value: r3(value ?? x.value), at: now.toISOString() };
  return dims;
}

/** A measurement (#262) of the same target confirms a dimension, with the measured value. A wall's length here is its
 *  centre line's: a reading between faces (#614) is another distance and confirms nothing. With the house (`raw`), readings
 *  whose wall cannot be told confirm nothing either (#616). */
export function syncMeasurements(set: CaptureSet, session: Session, now = new Date(), raw?: any): Dim[] {
  const done: Dim[] = [];
  const readings = (raw ? namedReadings(raw, session) : session.measurements.map((m) => ({ name: m.target, measurement: m }))).reverse();
  for (const d of set.suggestions.flatMap((s) => s.dims)) {
    if (d.status !== 'needs_confirmation' || d.confirmed || !d.target) continue;
    const m = readings.find(({ name, measurement: x }) => name === d.target!.id && x.what === d.target!.what && (x.what !== 'wall.length' || !x.span || x.span === 'centre'))?.measurement;
    if (m) { d.confirmed = { by: 'measurement', value: r3(m.value), at: now.toISOString() }; done.push(d); }
  }
  return done;
}

// ---- re-import over an earlier capture (#389) -----------------------------------------------------------

export interface CaptureChange { id: string; kind: Suggestion['kind']; label: string; change: 'new' | 'gone' | 'changed'; detail: string; was?: string }
const mid = (s: Suggestion): P2 | null => {
  const D = s.data;
  if (s.kind === 'wall') return [(D.from[0] + D.to[0]) / 2, (D.from[1] + D.to[1]) / 2];
  if (s.kind === 'room') return centroid(D.points);
  if (Array.isArray(D.at)) return D.at as P2;
  return null;
};
/** How far apart two suggestions of the same kind are (Infinity: not the same element). */
function gap(a: Suggestion, b: Suggestion): number {
  if (a.kind !== b.kind || a.data.floor !== b.data.floor) return Infinity;
  if (a.kind === 'floor') return 0;
  if (a.kind === 'wall') {
    if (angleBetween(a.data.from, a.data.to, b.data.from, b.data.to) > 10) return Infinity;
    const p = along(a.data.from, a.data.to, mid(b)!);
    return p.d <= 0.6 && p.t > -0.3 && p.t < p.len + 0.3 ? p.d + Math.abs(dist(a.data.from, a.data.to) - dist(b.data.from, b.data.to)) / 10 : Infinity;
  }
  if (a.kind === 'room' && a.data.ref && a.data.ref === b.data.ref) return 0;
  if (a.kind === 'opening' && a.data.kind !== b.data.kind) return Infinity;
  if (a.kind === 'object' && a.data.type !== b.data.type) return Infinity;
  const p = mid(a), q = mid(b);
  if (!p || !q) return Infinity;
  const d = dist(p, q);
  return d <= (a.kind === 'room' ? 1.5 : 0.75) ? d : Infinity;
}
/** Compare a new capture set with an earlier one of the same place: what moved, changed, appeared or went. A person's
 *  confirmation in the earlier set carries over to the same dimension when the scan's value stayed within the tolerance. */
export function diffSets(old: CaptureSet, nu: CaptureSet): { changes: CaptureChange[]; carried: string[] } {
  const pairs: [number, number, number][] = [];
  nu.suggestions.forEach((s, i) => old.suggestions.forEach((t, k) => { const g = gap(s, t); if (g < Infinity) pairs.push([g, i, k]); }));
  pairs.sort((a, b) => a[0] - b[0]);
  const of = new Map<number, number>(), took = new Set<number>();
  for (const [, i, k] of pairs) if (!of.has(i) && !took.has(k)) { of.set(i, k); took.add(k); }
  const changes: CaptureChange[] = [], carried: string[] = [], tol = nu.tolerance;
  nu.suggestions.forEach((s, i) => {
    const k = of.get(i);
    if (k === undefined) { changes.push({ id: s.id, kind: s.kind, label: s.label, change: 'new', detail: 'not in the earlier capture' }); return; }
    const t = old.suggestions[k], bits: string[] = [];
    if (s.kind === 'wall') {
      const m = Math.max(Math.min(dist(s.data.from, t.data.from), dist(s.data.from, t.data.to)), Math.min(dist(s.data.to, t.data.to), dist(s.data.to, t.data.from)));
      if (m > 0.005) bits.push(`an end moved ${showLength(m)}`);
    }
    if (s.kind === 'object' || s.kind === 'opening') { const m = dist(mid(s)!, mid(t)!); if (m > 0.005) bits.push(`moved ${showLength(m)}`); }
    if (s.kind === 'room') {
      if (Math.abs(s.data.area - t.data.area) > 0.01) bits.push(`area ${showArea(t.data.area)} → ${showArea(s.data.area)}`);
      if (s.data.name !== t.data.name && !s.data.ref) bits.push(`name '${t.data.name}' → '${s.data.name}'`);
    }
    for (const d of s.dims) {
      const e = t.dims.find((x) => x.what === d.what);
      if (!e) continue;
      if (Math.abs(d.value - e.value) > 0.005) bits.push(`${d.what.split('.')[1]} ${showLength(e.value)} → ${showLength(d.value)}`);
      if (e.confirmed && !d.confirmed && Math.abs(d.value - e.value) <= tol) { d.confirmed = { ...e.confirmed }; carried.push(`${d.id} (was ${e.id}) ${e.confirmed.by} ${showLength(e.confirmed.value)}`); }
    }
    if (bits.length) changes.push({ id: s.id, kind: s.kind, label: s.label, change: 'changed', detail: bits.join(', '), was: t.id });
  });
  old.suggestions.forEach((t, k) => { if (!took.has(k)) changes.push({ id: t.id, kind: t.kind, label: t.label, change: 'gone', detail: 'in the earlier capture, not in this one' }); });
  return { changes, carried };
}
