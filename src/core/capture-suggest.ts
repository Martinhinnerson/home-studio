// H2 (#261) · Assisted reality capture, first slice: turn a registered capture (src/io/capture-import.ts) into suggestions against a house.
// Every suggestion names its source (file, element index) and confidence. A dimension is `needs_confirmation` when the scan's
// confidence is below the threshold or the value differs from the model by more than the tolerance; small differences within the
// tolerance are `tolerance` (confirmed by it). Adoption (a #260 alternative) is refused while any dimension still needs confirmation;
// a confirmation is `capture confirm` or a guided measurement (#262) of the same target. Pure: no files here.
import { basename } from 'node:path';
import { DEFAULTS, ITEM_TYPES_FALLBACK } from './capture-defaults.ts';
import { stableIdAt } from './stable-ids.ts';
import { findMarked } from './certainty.ts';
import type { Session } from './measure.ts';
import type { Capture, CapOpening, CapWall, P2, Src } from '../io/capture-import.ts';

export type DimWhat = 'wall.length' | 'opening.width' | 'opening.height' | 'opening.sill' | 'opening.offset' | 'object.size';
export interface Dim {
  id: string; what: DimWhat; value: number; model: number | null; delta: number | null;
  status: 'ok' | 'tolerance' | 'needs_confirmation'; reason?: string;
  /** the guided-measurement target that can confirm it (an element already in the house) */
  target?: { id: string; what: string };
  confirmed?: { by: 'user' | 'measurement'; value: number; at: string };
}
export interface Suggestion {
  id: string; kind: 'wall' | 'opening' | 'object'; action: 'update' | 'new' | 'match'; label: string;
  source: Src[]; confidence: number; data: Record<string, any>; dims: Dim[];
}
export interface CaptureSet {
  version: 1; file: string; created: string; threshold: number; tolerance: number; floor: string;
  alignment: Capture['alignment']; warnings: string[]; suggestions: Suggestion[];
}
export interface SuggestOptions { threshold?: number; tolerance?: number; floor?: string; now?: Date; snap?: number }

const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const lineOf = (w: any): [P2, P2] => Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] : [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angleDiff = (a: P2, b: P2, c: P2, d: P2) => {      // between two segments, 0..90 degrees (direction ignored)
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

/** Endpoints within `snap` m of each other become one point; then near-collinear overlapping or touching segments merge into one. */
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
      if (angleDiff(a.from, a.to, b.from, b.to) > 3) continue;
      const pa = along(a.from, a.to, b.from), pb = along(a.from, a.to, b.to);
      if (pa.d > snap || pb.d > snap) continue;
      const lo = Math.min(pa.t, pb.t), hi = Math.max(pa.t, pb.t);
      if (lo > pa.len + 0.1 || hi < -0.1) continue;                  // a gap wider than 10 cm: two walls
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
  toilet: 'toilet', sink: 'washbasin', washbasin: 'washbasin', bathtub: 'bathtub', tub: 'bathtub', shower: 'shower', washer: 'washer', 'washing machine': 'washer', stove: 'kitchen', oven: 'kitchen', kitchen: 'kitchen', radiator: 'radiator', plant: 'plant', piano: 'piano', rug: 'rug' };
export const objectType = (category: string): { type: string; mapped: boolean } => {
  const t = OBJECT_TYPES[category.toLowerCase()];
  return t && ITEM_TYPES_FALLBACK.includes(t) ? { type: t, mapped: true } : { type: 'box', mapped: false };
};

export function suggest(raw: any, cap: Capture, o: SuggestOptions = {}): CaptureSet {
  const threshold = o.threshold ?? 0.7, tol = o.tolerance ?? 0.05;
  const floors: any[] = Array.isArray(raw?.floors) ? raw.floors : [];
  const fi = o.floor ?? cap.floor ? floors.findIndex((f) => String(f.id) === (o.floor ?? cap.floor)) : Math.max(0, floors.findIndex((f) => (f.walls ?? []).length));
  if (fi < 0 || !floors[fi]) throw new Error(`there is no floor '${o.floor ?? cap.floor}' in the house`);
  const fl = floors[fi], floor = String(fl.id), d = { ...DEFAULTS, ...(raw.defaults ?? {}) } as typeof DEFAULTS;
  const out: Suggestion[] = [], warnings = [...cap.warnings];
  let n = 0; const nid = () => `c${++n}`;
  const needs = (c: number) => c < threshold;

  const mk = (id: string, what: DimWhat, value: number, model: number | null, conf: number, target?: Dim['target'], shift?: number): Dim => {
    const delta = model === null ? null : r3(value - model);
    const dim: Dim = { id, what, value: r3(value), model: model === null ? null : r3(model), delta, status: 'ok', ...(target ? { target } : {}) };
    const mag = model === null ? Infinity : Math.max(Math.abs(delta!), shift ?? 0);   // how far it is from the house
    if (mag > 0.005 && needs(conf)) { dim.status = 'needs_confirmation'; dim.reason = `confidence ${conf} is below ${threshold}`; }
    else if (mag > tol && mag !== Infinity) { dim.status = 'needs_confirmation'; dim.reason = `differs from the house by ${r3(mag)} m (more than ${tol} m)`; }
    else if (mag > 0.005 && mag !== Infinity) { dim.status = 'tolerance'; dim.reason = `differs from the house by ${r3(mag)} m, within ${tol} m`; }
    return dim;
  };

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
    if (angleDiff(s.from, s.to, h.a, h.b) > 5) return;
    const p = along(h.a, h.b, s.from), q = along(h.a, h.b, s.to);
    const mid = along(h.a, h.b, [(s.from[0] + s.to[0]) / 2, (s.from[1] + s.to[1]) / 2]);
    const lo = Math.max(0, Math.min(p.t, q.t)), hi = Math.min(p.len, Math.max(p.t, q.t));
    if (mid.d > 0.3 || hi - lo < 0.5 * Math.min(p.len, dist(s.from, s.to))) return;
    cands.push({ si, h, perp: mid.d });
  }));
  cands.sort((x, y) => x.perp - y.perp);
  const segHouse = new Map<number, (typeof house)[number]>(), used = new Set<number>();
  for (const c of cands) if (!segHouse.has(c.si) && !used.has(c.h.wi)) { segHouse.set(c.si, c.h); used.add(c.h.wi); }
  const wallOf = new Map<number, Suggestion>();
  let newId = 0; const existingIds = new Set<string>(floors.flatMap((f) => (f.walls ?? []).map((w: any) => isObj(w) ? w.id : null)).filter(Boolean));
  segs.forEach((s, si) => {
    const h = segHouse.get(si), id = nid();
    let from = s.from, to = s.to;
    if (h && dist(from, h.a) + dist(to, h.b) > dist(from, h.b) + dist(to, h.a)) [from, to] = [to, from];
    const length = dist(from, to);
    const sg: Suggestion = { id, kind: 'wall', action: 'new', label: '', source: s.src, confidence: s.confidence, data: { floor, from, to }, dims: [] };
    if (h) {
      const dev = Math.max(dist(from, h.a), dist(to, h.b));
      sg.action = dev > 0.005 ? 'update' : 'match';
      sg.label = `wall ${h.ref}`; Object.assign(sg.data, { ref: h.ref, houseFrom: h.a, houseTo: h.b });
      sg.dims.push(mk(`${id}.length`, 'wall.length', length, dist(h.a, h.b), s.confidence, { id: h.target, what: 'wall.length' }, dev));
    } else {
      let wid: string; do { wid = `scan-w${++newId}`; } while (existingIds.has(wid));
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
    const sg: Suggestion = { id, kind: 'opening', action: 'new', label: '', source: [op.src], confidence: conf, data: { floor, wall: w.data.ref ?? w.data.id, newWall: w.action === 'new', kind: kindName, centre: r3(t) }, dims: [] };
    const h = segHouse.get(si);
    let ex: { ref: string; target: string; width: number; sill: number; height: number; centre: number; door: any } | null = null;
    if (h) {
      const wall = fl.walls[h.wi];
      const pr = along(h.a, h.b, op.at); sg.data.centre = r3(pr.t);
      (isObj(wall) ? wall.openings ?? [] : []).forEach((e: any, j: number) => {
        if (!isObj(e) || Array.isArray(e.points) || e.type !== kindName) return;
        const width = typeof e.width === 'number' ? e.width : kindName === 'door' ? d.door_width : d.window_width;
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
    if (E && sg.dims.every((x) => x.delta === 0 || x.delta === null || Math.abs(x.delta) <= 0.005)) sg.action = 'match';
    out.push(sg);
  });

  // objects
  const items: any[] = (fl.furniture ?? []).filter((x: any) => isObj(x) && Array.isArray(x.at));
  cap.objects.forEach((ob) => {
    const { type, mapped } = objectType(ob.category), id = nid();
    const hit = items.find((x) => (x.type === type) && dist(x.at as P2, ob.at) < 0.5);
    const conf = ob.confidence;
    const sg: Suggestion = { id, kind: 'object', action: hit ? 'match' : 'new', label: `${hit ? '' : 'new '}${ob.category}${mapped ? '' : ' (no library type: a box)'}`, source: [ob.src], confidence: conf,
      data: { floor, type, name: ob.category, at: [r3(ob.at[0]), r3(ob.at[1])], rot: r3(ob.rot), size: ob.size[2] ? ob.size.map(r3) : ob.size.slice(0, 2).map(r3), category: ob.category }, dims: [] };
    if (!hit) sg.dims.push(mk(`${id}.size`, 'object.size', ob.size[0], null, conf));
    out.push(sg);
  });
  return { version: 1, file: cap.file, created: (o.now ?? new Date()).toISOString(), threshold, tolerance: tol, floor, alignment: cap.alignment, warnings, suggestions: out };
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
    if (s.action === 'new') return [{ op: 'wall.add', floor: D.floor, id: D.id, from, to, ...(D.thickness ? { thickness: D.thickness } : {}) }];
    if (dist(from, D.houseFrom) > 0.005) ops.push({ op: 'wall.move-end', wall: D.ref, end: 'from', at: from });
    if (dist(to, D.houseTo) > 0.005) ops.push({ op: 'wall.move-end', wall: D.ref, end: 'to', at: to });
    return ops;
  }
  if (s.kind === 'opening') {
    const W = dimOf(s, 'opening.width')!, H = dimOf(s, 'opening.height'), S = dimOf(s, 'opening.sill'), O = dimOf(s, 'opening.offset');
    const width = effective(W), height = H && effective(H), sill = S ? effective(S) : (D.modelSill ?? 0);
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
  const size = [...(D.size as number[])]; const Z = dimOf(s, 'object.size');
  if (Z) size[0] = effective(Z);
  return [{ op: 'item.add', floor: D.floor, type: D.type, name: D.name, at: D.at, rot: D.rot, size }];
}
/** The certainty marks (#362) a suggestion leaves on the house once adopted: dimensions a person confirmed (`capture confirm`
 *  or a #262 measurement) become `confirmed`; scan values taken on the scan's confidence or within the tolerance `guessed`.
 *  Only for walls (new ones by their new id, updated ones by their ref) and updated openings: a new opening or object has no
 *  id yet to mark. A quantity the house (`raw`) already confirms is never guessed. Matches give none. */
export function markOpsOf(s: Suggestion, raw?: any): Record<string, unknown>[] {
  if (s.action === 'match') return [];
  const id = s.kind === 'wall' ? (s.action === 'new' ? s.data.id : s.data.ref) : s.kind === 'opening' && s.action === 'update' ? s.data.existing : null;
  if (typeof id !== 'string' || !id) return [];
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

/** A measurement (#262) of the same target confirms a dimension, with the measured value. */
export function syncMeasurements(set: CaptureSet, session: Session, now = new Date()): Dim[] {
  const done: Dim[] = [];
  for (const d of set.suggestions.flatMap((s) => s.dims)) {
    if (d.status !== 'needs_confirmation' || d.confirmed || !d.target) continue;
    const m = [...session.measurements].reverse().find((x) => x.target === d.target!.id && x.what === d.target!.what);
    if (m) { d.confirmed = { by: 'measurement', value: r3(m.value), at: now.toISOString() }; done.push(d); }
  }
  return done;
}
