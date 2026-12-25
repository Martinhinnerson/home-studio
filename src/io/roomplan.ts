// #389 · Apple RoomPlan export: a CapturedRoom or CapturedStructure encoded as JSON (Swift Codable), read into a `Capture`.
// Written from the public structure (no third-party code): surfaces (`walls`, `doors`, `windows`, `openings`) and `objects`
// each have `dimensions` [x, y, z] in metres and a 4x4 `transform` (16 numbers, column-major; translation at 12..14), a
// `category` ({"wall": {}} / {"door": {"isOpen": false}} / {"sofa": {}}, or a plain string), a `confidence` ({"high": {}} or
// "high"), an `identifier`, a `parentIdentifier` (the wall a door or window sits in) and a `story` (iOS 17). A structure has
// `rooms` (each a CapturedRoom with its own `story`) and may repeat the merged elements at the top level; `sections` carry room
// labels (`livingRoom`, `bedroom`, ...) at a `center`. RoomPlan is y-up; the plan is (x, -z), so a turn about y is a plan turn.
// Walls are squared (within `square` degrees of the dominant direction or perpendicular to it) and corners joined (ends within
// `join` m of the other wall's line meet at the intersection). Pure: text in, Capture out.
import type { CapObject, CapOpening, CapWall, Capture, P2 } from './capture-import.ts';
import { CaptureError } from './capture-import.ts';

export interface RoomPlanOptions { file?: string; square?: number; join?: number }

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const bad = (what: string, why: string): never => { throw new CaptureError(`${what}: ${why}`); };
const CONF: Record<string, number> = { high: 0.9, medium: 0.6, low: 0.3 };

/** A RoomPlan export? (a CapturedRoom or CapturedStructure JSON object) */
export function isRoomPlan(j: unknown): boolean {
  if (!isObj(j) || j.format !== undefined) return false;
  const surf = (a: unknown) => Array.isArray(a) && a.some((w) => isObj(w) && Array.isArray(w.dimensions) && Array.isArray(w.transform));
  return surf(j.walls) || (Array.isArray(j.rooms) && j.rooms.some((r: any) => isObj(r) && surf(r.walls)));
}

/** `{"sofa": {}}`, `{"door": {"isOpen": true}}` or `"sofa"` → `sofa` */
const keyOf = (v: unknown, what: string): string => {
  if (typeof v === 'string' && v) return v;
  if (isObj(v) && Object.keys(v).length === 1) return Object.keys(v)[0];
  return bad(what, `is not a RoomPlan category or confidence (${JSON.stringify(v)})`);
};
const confOf = (v: unknown, what: string, warnings: string[]): number => {
  if (v === undefined || v === null) { warnings.push(`${what}: no confidence, assumed medium`); return CONF.medium; }
  if (typeof v === 'number') { if (v < 0 || v > 1) bad(what + '.confidence', 'must be between 0 and 1'); return v; }
  const k = keyOf(v, what + '.confidence');
  if (!Object.hasOwn(CONF, k)) bad(what + '.confidence', `is high, medium or low, not ${k}`);
  return CONF[k];
};
/** Column-major 4x4 (flat 16, or 4 columns of 4) → plan centre, height of the centre, and the plan direction of local x. */
function pose(t: unknown, what: string): { c: P2; y: number; ux: P2; uz: P2 } {
  const m = Array.isArray(t) && t.length === 4 && t.every((c) => Array.isArray(c) && c.length === 4) ? (t as number[][]).flat() : t;
  if (!Array.isArray(m) || m.length !== 16 || !m.every((v) => typeof v === 'number' && Number.isFinite(v))) bad(what + '.transform', 'must be 16 numbers (a column-major 4x4)');
  const a = m as number[];
  const L = Math.hypot(a[0], a[2]) || 1, Lz = Math.hypot(a[8], a[10]) || 1;
  return { c: [a[12], -a[14]], y: a[13], ux: [a[0] / L, -a[2] / L], uz: [a[8] / Lz, -a[10] / Lz] };
}
const dims = (d: unknown, what: string): [number, number, number] => {
  if (!Array.isArray(d) || d.length !== 3 || !d.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) bad(what + '.dimensions', 'must be [x, y, z], metres, not negative');
  return d as [number, number, number];
};

interface Raw { kind: 'wall' | 'door' | 'window' | 'opening' | 'object' | 'section'; e: any; story: number; index: number }

/** Every element once, per list: the structure's merged list when it has one, else each room's (with the room's story). */
function collect(j: any): Raw[] {
  const out: Raw[] = [], seen = new Set<string>();
  const kindOf = { walls: 'wall', doors: 'door', windows: 'window', openings: 'opening', objects: 'object', sections: 'section' } as const;
  const top = Number.isInteger(j.story) ? j.story : 0;
  const rooms: any[] = Array.isArray(j.rooms) ? j.rooms : [];
  if (rooms.some((r) => !isObj(r))) bad('rooms', 'must be a list of rooms');
  for (const l of Object.keys(kindOf) as (keyof typeof kindOf)[]) {
    const srcs = Array.isArray(j[l]) && j[l].length ? [{ list: j[l], story: top }] : rooms.map((r) => ({ list: Array.isArray(r[l]) ? r[l] : [], story: Number.isInteger(r.story) ? r.story : top }));
    let index = 0;
    for (const { list, story } of srcs) for (const e of list) {
      if (!isObj(e)) bad(l, 'must be a list of objects');
      const id = typeof e.identifier === 'string' ? e.identifier : null;
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      out.push({ kind: kindOf[l], e, story: Number.isInteger(e.story) ? e.story : story, index: index++ });
    }
  }
  return out;
}

export function parseRoomPlan(text: string, o: RoomPlanOptions = {}): Capture {
  const file = o.file ?? 'scan';
  let j: any;
  try { j = JSON.parse(text); } catch (e) { return bad(file, `is not valid JSON (${(e as Error).message})`); }
  if (!isRoomPlan(j)) bad(file, 'is not a RoomPlan export (needs walls with dimensions and transform)');
  const warnings: string[] = [], raws = collect(j);
  const walls: CapWall[] = [], wallIds = new Map<string, number>(), base = new Map<number, number>();
  for (const r of raws.filter((x) => x.kind === 'wall')) {
    const n = `walls[${r.index}]`, [L, H, T] = dims(r.e.dimensions, n), p = pose(r.e.transform, n);
    if (L < 0.05) { warnings.push(`${n}: shorter than 5 cm, left out`); continue; }
    if (r.e.curve) warnings.push(`${n}: curved; taken as straight from end to end`);
    const from: P2 = [p.c[0] - p.ux[0] * L / 2, p.c[1] - p.ux[1] * L / 2], to: P2 = [p.c[0] + p.ux[0] * L / 2, p.c[1] + p.ux[1] * L / 2];
    const bottom = p.y - H / 2;
    base.set(r.story, Math.min(base.get(r.story) ?? Infinity, bottom));
    if (typeof r.e.identifier === 'string') wallIds.set(r.e.identifier, walls.length);
    walls.push({ from, to, ...(H > 0 ? { height: r4(H) } : {}), ...(T > 0.02 ? { thickness: r4(T) } : {}), confidence: confOf(r.e.confidence, n, warnings), story: r.story, src: { file, kind: 'wall', index: r.index } });
  }
  if (!walls.length) bad(file, 'has no walls');
  squareAndJoin(walls, o.square ?? 3, o.join ?? 0.2);
  for (const w of walls) { w.from = [r4(w.from[0]), r4(w.from[1])]; w.to = [r4(w.to[0]), r4(w.to[1])]; }

  const openings: CapOpening[] = [];
  for (const r of raws.filter((x) => x.kind === 'door' || x.kind === 'window' || x.kind === 'opening')) {
    const n = `${r.kind}s[${r.index}]`, [W, H] = dims(r.e.dimensions, n), p = pose(r.e.transform, n);
    let wi = typeof r.e.parentIdentifier === 'string' ? wallIds.get(r.e.parentIdentifier) : undefined;
    if (wi === undefined) {                                  // no parent: the nearest wall on its story
      let best = Infinity;
      walls.forEach((w, k) => { if (w.story !== r.story) return; const d = segDist(w.from, w.to, p.c); if (d < best) { best = d; wi = k; } });
      if (wi === undefined || best > 0.3) { warnings.push(`${n}: no wall under it, left out`); continue; }
    }
    const w = walls[wi], at = project(w.from, w.to, p.c);    // onto the (squared) wall
    const floor = base.get(r.story) ?? 0, bottom = p.y - H / 2 - floor;
    const type = r.kind === 'opening' ? 'open' : r.kind as 'door' | 'window';
    openings.push({ type, wall: wi, at, width: r4(W), ...(H > 0 ? { height: r4(H) } : {}), ...(type === 'window' ? { sill: r4(Math.max(0, bottom)) } : {}), confidence: confOf(r.e.confidence, n, warnings), story: r.story, src: { file, kind: 'opening', index: openings.length } });
  }
  const objects: CapObject[] = [];
  for (const r of raws.filter((x) => x.kind === 'object')) {
    const n = `objects[${r.index}]`, [W, H, D] = dims(r.e.dimensions, n), p = pose(r.e.transform, n);
    const category = keyOf(r.e.category, n + '.category');
    const rot = r4(Math.atan2(p.ux[1], p.ux[0]) * 180 / Math.PI);
    const ob: CapObject = { category: category.toLowerCase(), at: [r4(p.c[0]), r4(p.c[1])], size: [r4(W), r4(D), r4(H)], rot, confidence: confOf(r.e.confidence, n, warnings), story: r.story, src: { file, kind: 'object', index: r.index } };
    if (category === 'stairs') ob.up = Math.atan2(-p.uz[1], -p.uz[0]) * 180 / Math.PI;   // RoomPlan stairs face -z, the way up
    objects.push(ob);
  }
  const sections = raws.filter((x) => x.kind === 'section').flatMap((r) => {
    const c = r.e.center;
    if (!Array.isArray(c) || c.length < 3 || typeof r.e.label !== 'string' && !isObj(r.e.label)) return [];
    return [{ label: keyOf(r.e.label, `sections[${r.index}].label`), at: [r4(+c[0]), r4(-c[2])] as P2, story: r.story }];
  });
  const levels = Object.fromEntries([...base].map(([k, v]) => [k, r4(v)]));
  return { file, format: 'roomplan', walls, openings, objects, sections, levels, warnings, alignment: { rotate: 0, translate: [0, 0], scale: 1 } };
}

// ---- geometry ----------------------------------------------------------------------------------------

const project = (a: P2, b: P2, p: P2): P2 => {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
  const t = Math.max(0, Math.min(L, (p[0] - a[0]) * ux + (p[1] - a[1]) * uy));
  return [r4(a[0] + ux * t), r4(a[1] + uy * t)];
};
const segDist = (a: P2, b: P2, p: P2) => { const q = project(a, b, p); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
function intersect(a: P2, b: P2, c: P2, d: P2): P2 | null {
  const r: P2 = [b[0] - a[0], b[1] - a[1]], s: P2 = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  return [a[0] + r[0] * t, a[1] + r[1] * t];
}

/** Per story: turn walls within `tol` degrees of the dominant direction (or square to it) onto it, about their middles; then
 *  meet ends that lie within `join` m of each other (non-parallel walls) at the intersection of their lines. In place. */
export function squareAndJoin(walls: CapWall[], tol = 3, join = 0.2): void {
  for (const story of new Set(walls.map((w) => w.story ?? 0))) {
    const ws = walls.filter((w) => (w.story ?? 0) === story);
    // the dominant direction, mod 90 degrees, length-weighted (on the 4x angle circle)
    let sx = 0, sy = 0;
    for (const w of ws) { const a = Math.atan2(w.to[1] - w.from[1], w.to[0] - w.from[0]), L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]); sx += L * Math.cos(4 * a); sy += L * Math.sin(4 * a); }
    let dom = Math.atan2(sy, sx) / 4;
    const axis = Math.round(dom / (Math.PI / 2)) * Math.PI / 2;
    if (Math.abs(dom - axis) * 180 / Math.PI <= tol) dom = axis;     // already square to the plan's axes: keep them
    for (const w of ws) {
      const a = Math.atan2(w.to[1] - w.from[1], w.to[0] - w.from[0]), q = Math.round((a - dom) / (Math.PI / 2));
      const target = dom + q * Math.PI / 2;
      if (Math.abs(a - target) * 180 / Math.PI > tol || Math.abs(a - target) < 1e-9) continue;
      const m: P2 = [(w.from[0] + w.to[0]) / 2, (w.from[1] + w.to[1]) / 2], h = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]) / 2;
      w.from = [m[0] - Math.cos(target) * h, m[1] - Math.sin(target) * h]; w.to = [m[0] + Math.cos(target) * h, m[1] + Math.sin(target) * h];
    }
    // corners
    for (let i = 0; i < ws.length; i++) for (let k = i + 1; k < ws.length; k++) {
      const A = ws[i], B = ws[k];
      const ang = Math.abs(Math.atan2(A.to[1] - A.from[1], A.to[0] - A.from[0]) - Math.atan2(B.to[1] - B.from[1], B.to[0] - B.from[0])) % Math.PI;
      if (Math.min(ang, Math.PI - ang) < 20 * Math.PI / 180) continue;
      const x = intersect(A.from, A.to, B.from, B.to);
      if (!x) continue;
      for (const ea of ['from', 'to'] as const) for (const eb of ['from', 'to'] as const) {
        if (Math.hypot(A[ea][0] - x[0], A[ea][1] - x[1]) <= join && Math.hypot(B[eb][0] - x[0], B[eb][1] - x[1]) <= join) { A[ea] = [x[0], x[1]]; B[eb] = [x[0], x[1]]; }
      }
    }
  }
}
