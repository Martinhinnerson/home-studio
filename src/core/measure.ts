// Guided measurement sessions (H3, #262, first slice). A session is a sidecar next to the house file,
// `<house>.measure.yaml`: an append-only log, one flow-mapping list item per line. The house file never holds
// it. Every append rewrites the file through a temp file and a rename, and loading skips a line that is
// cut off (a crash mid-write), so a session resumes offline from whatever reached the disk.
//
// Every wall length, opening width/sill/height, room width and floor ceiling height is a *candidate*; one is
// *unresolved* until a measurement is logged for it. Candidates are ranked by how many derived quantities a
// measurement would settle (see rankTargets). Certainty marks (#362) come first: a quantity the file marks
// `confirmed` is left out of the ranking (a person measured it already), `guessed` ones come before unmarked
// ones. `apply` marks what a manual or laser reading settled `confirmed` (also when the model already agreed);
// a photo-only reading changes no mark.
import { lenRaw } from './display-units.ts';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseLength, type Unit } from './units.ts';
import { ensureStableId, fingerprint, stableIdAt } from './stable-ids.ts';
import type { HouseDocument } from './document.ts';
import { DEFAULTS, defaultOpeningWidth } from './normalize.ts';
import { moveWall, moveWallEnd, OpError, setOpening, parseWallRef, parseOpeningRef } from './edit-ops.ts';
import { CertaintyError, certaintyGuard, findMarked, markOf, type Mark } from './certainty.ts';
import { certaintyCommand } from './ops/certainty.ts';
import { openProject } from '../io/project.ts';

export type What = 'wall.length' | 'opening.width' | 'opening.sill' | 'opening.height' | 'room.width' | 'floor.ceiling';
export type Source = 'manual' | 'laser' | 'photo';
export const SOURCES: Source[] = ['manual', 'laser', 'photo'];
export type Status = 'open' | 'measured' | 'skipped';

export interface Target { id: string; what: What; floor: string; label: string; fp?: string }
export interface Measurement { target: string; what: What; value: number; unit: Unit | 'm'; input: string; source: Source; photo?: string; taken_at: string; note?: string }
export type Entry =
  | ({ k: 'target' } & Target)
  | ({ k: 'measure' } & Measurement)
  | { k: 'skip'; target: string; what: What; at: string; note?: string }
  | { k: 'applied'; target: string; at: string; fp?: string };

export class MeasureError extends Error {}
/** `<house>.measure.yaml` beside a loose house; private/measure.yaml in a project folder (#398). */
export const sidecarPath = (house: string) => openProject(house).paths.measure;

// ---- the log ------------------------------------------------------------------------------------------

export interface Session { entries: Entry[]; targets: Target[]; measurements: Measurement[]; skipped: Set<string>; dropped: number }
export const HEADER = '# home-studio measurement session (append-only log; one entry per line)\n';

export function parseLog(text: string): Session {
  const entries: Entry[] = []; let dropped = 0;
  for (const line of text.split('\n')) {
    const m = /^- (\{.*\})\s*$/.exec(line);
    if (!m) { if (line.trim() && !line.startsWith('#')) dropped++; continue; }
    try { const e = JSON.parse(m[1]); if (e && typeof e.k === 'string') entries.push(e as Entry); else dropped++; } catch { dropped++; }
  }
  const byId = new Map<string, Target>(); const measurements: Measurement[] = []; const skipped = new Set<string>();
  for (const e of entries) {
    if (e.k === 'target') { const { k: _k, ...t } = e; byId.set(t.id + '|' + t.what, t as Target); }
    else if (e.k === 'measure') { measurements.push(e); skipped.delete(targetKey({ id: e.target, what: e.what })); }
    else if (e.k === 'skip') skipped.add(targetKey({ id: e.target, what: e.what }));
  }
  return { entries, targets: [...byId.values()], measurements, skipped, dropped };
}
export const targetKey = (t: { id: string; what: string }) => `${t.id}|${t.what}`;

export function loadSession(house: string): Session {
  const p = sidecarPath(house);
  return parseLog(existsSync(p) ? readFileSync(p, 'utf8') : '');
}

/** Appends entries atomically: the valid lines already on disk (a torn last line is dropped) plus the new ones, written to a temp file and renamed. */
export function appendEntries(house: string, add: Entry[]): Session {
  const p = sidecarPath(house);
  const cur = parseLog(existsSync(p) ? readFileSync(p, 'utf8') : '');
  const lines = [...cur.entries, ...add].map((e) => `- ${JSON.stringify(e)}`);
  const tmp = `${p}.${process.pid}.tmp`;
  mkdirSync(dirname(p), { recursive: true });   // a project folder's private/ may not exist yet
  writeFileSync(tmp, HEADER + lines.join('\n') + '\n');
  renameSync(tmp, p);
  return parseLog(HEADER + lines.join('\n'));
}

// ---- targets and ranking ------------------------------------------------------------------------------

export interface Ranked extends Target { score: number; reason: string; model: number | null; status: Status; mark?: Mark }

/** The certainty quantity (#362) a target measures; null for a room's width (rooms carry no marks). */
export const QUANTITY_OF: Record<What, string | null> = { 'wall.length': 'length', 'opening.width': 'width', 'opening.sill': 'sill', 'opening.height': 'height', 'room.width': null, 'floor.ceiling': 'height' };
function markFor(raw: any, t: Target): Mark {
  const q = QUANTITY_OF[t.what];
  if (!q) return 'unmarked';
  try { const el = findMarked(raw, t.id); return el ? markOf(el, q) : 'unmarked'; } catch { return 'unmarked'; }
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
type P2 = [number, number];
function line(w: any): [P2, P2] {
  return Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] : [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
}
const near = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.02;
function roomBox(r: any): [number, number, number, number] | null {
  const pts: P2[] = Array.isArray(r?.rects) ? r.rects.flatMap((q: number[]) => [[q[0], q[1]], [q[2], q[3]]]) : Array.isArray(r?.points) ? r.points : [];
  if (!pts.length) return null;
  const xs = pts.map((p) => +p[0]), ys = pts.map((p) => +p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function onEdge(box: [number, number, number, number], a: P2, b: P2) {
  const t = 0.2, [x0, y0, x1, y1] = box;
  if (Math.abs(a[1] - b[1]) < 0.02) return (Math.abs(a[1] - y0) < t || Math.abs(a[1] - y1) < t) && Math.min(a[0], b[0]) < x1 - t && Math.max(a[0], b[0]) > x0 + t;
  if (Math.abs(a[0] - b[0]) < 0.02) return (Math.abs(a[0] - x0) < t || Math.abs(a[0] - x1) < t) && Math.min(a[1], b[1]) < y1 - t && Math.max(a[1], b[1]) > y0 + t;
  return false;
}
const openingWidth = (raw: any, floor: any, o: any): number | null => {
  if (Array.isArray(o.points)) return null;
  return typeof o.width === 'number' ? o.width : defaultOpeningWidth(raw, floor, o.type ?? 'window');
};

/**
 * Candidate targets of the house with a score = how many derived quantities the one measurement settles:
 *  wall.length     1 + walls sharing its two corners (their ends follow) + its openings (placed from `from`)
 *                  + rooms it bounds + 2 when both ends are joined (a closed loop: the length closes the loop)
 *  opening.width   1 + other openings on the same wall (spacing and clearance between them)
 *  opening.sill    1 + openings in the house that still use the default (one reading checks the shared default)
 *  opening.height  likewise for the head/door height default
 *  room.width      1 + walls on the room's edges (they close its outline)
 *  floor.ceiling   1 + rooms on the floor + openings on it using the default head
 * A value already given explicitly in the file (not a default) scores one less: it was likely taken from a drawing.
 * Ties fall back to file order. Every score comes with a reason text.
 */
export function buildTargets(raw: any): Ranked[] {
  const out: Ranked[] = [];
  const d = { ...DEFAULTS, ...(raw?.defaults ?? {}) } as any;
  const floors: any[] = Array.isArray(raw?.floors) ? raw.floors : [];
  const defaultHead = floors.map((f, fi) => ({ fi, n: 0 }));
  let defaultSill = 0, defaultHeadAll = 0;
  floors.forEach((f, fi) => (f.walls ?? []).forEach((w: any) => { if (isObj(w)) for (const o of w.openings ?? []) {
    if (o.type !== 'door' && !Array.isArray(o.points)) { if (typeof o.sill !== 'number') defaultSill++; }
    if (!Array.isArray(o.points) && typeof o.head !== 'number' && !(o.door && typeof o.door.height === 'number')) { defaultHeadAll++; defaultHead[fi].n++; }
  } }));
  const add = (t: Omit<Ranked, 'status'>) => out.push({ ...t, status: 'open' });
  floors.forEach((f, fi) => {
    const floor = String(f.id);
    const walls: any[] = f.walls ?? [];
    const lines = walls.map(line);
    const rooms: any[] = f.rooms ?? [];
    const boxes = rooms.map(roomBox);
    walls.forEach((w, wi) => {
      const [a, b] = lines[wi];
      const wid = (isObj(w) && stableIdAt(raw, ['floors', fi, 'walls', wi])) || `${floor}.walls[${wi}]`;
      const positional = wid.includes('.walls[');
      const ends = (p: P2) => lines.filter((l, i) => i !== wi && (near(l[0], p) || near(l[1], p))).length;
      const ja = ends(a), jb = ends(b), n = isObj(w) && Array.isArray(w.openings) ? w.openings.length : 0;
      const bounded = boxes.filter((bx) => bx && onEdge(bx, a, b)).length;
      const loop = ja > 0 && jb > 0;
      const score = 1 + ja + jb + n + bounded + (loop ? 2 : 0);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const parts = [ja + jb ? `${ja + jb} joined wall end(s) follow` : '', n ? `places ${n} opening(s)` : '', bounded ? `bounds ${bounded} room(s)` : '', loop ? 'closes a loop' : ''].filter(Boolean);
      add({ id: wid, what: 'wall.length', floor, label: `${wid} length`, score, reason: parts.join('; ') || 'a free-standing wall', model: r3(len), ...(positional ? { fp: fingerprint(w) } : {}) });
      if (!isObj(w) || !Array.isArray(w.openings)) return;
      w.openings.forEach((o: any, j: number) => {
        const oid = (isObj(o) && o.id ? String(o.id) : `${wid}.openings[${j}]`);
        const opos = !(isObj(o) && o.id);
        const fp = opos ? { fp: fingerprint(o) } : {};
        const ow = openingWidth(raw, f, o);
        if (ow !== null) add({ id: oid, what: 'opening.width', floor, label: `${oid} width`, score: 1 + (n - 1) - (typeof o.width === 'number' ? 1 : 0), reason: `${typeof o.width === 'number' ? 'given' : 'default'} width; ${n - 1} other opening(s) on the wall`, model: r3(ow), ...fp });
        if (o.type !== 'door' && !Array.isArray(o.points)) {
          const given = typeof o.sill === 'number';
          add({ id: oid, what: 'opening.sill', floor, label: `${oid} sill`, score: 1 + (given ? -1 : defaultSill - 1), reason: given ? 'sill given in the file' : `uses the default sill, like ${defaultSill} opening(s)`, model: r3(given ? o.sill : d.sill), ...fp });
        }
        if (!Array.isArray(o.points)) {
          const given = o.type === 'door' ? typeof o.door?.height === 'number' : typeof o.head === 'number';
          const sill = o.type === 'door' ? 0 : typeof o.sill === 'number' ? o.sill : d.sill;
          const head = o.type === 'door' ? (typeof o.door?.height === 'number' ? o.door.height : d.door_height) : typeof o.head === 'number' ? o.head - sill : d.head - sill;
          add({ id: oid, what: 'opening.height', floor, label: `${oid} height`, score: 1 + (given ? -1 : defaultHeadAll - 1), reason: given ? 'height given in the file' : `uses the default head, like ${defaultHeadAll} opening(s)`, model: r3(head), ...fp });
        }
      });
    });
    rooms.forEach((r, ri) => {
      const bx = boxes[ri]; if (!bx || !r.key) return;
      const edge = lines.filter(([a, b]) => onEdge(bx, a, b)).length;
      const id = String(r.key);
      add({ id, what: 'room.width', floor, label: `${id} width`, score: 1 + edge, reason: `${edge} wall(s) on its edges close the outline`, model: r3(Math.min(bx[2] - bx[0], bx[3] - bx[1])) });
    });
    const height = typeof f.height === 'number' ? f.height : d.height;
    add({ id: floor, what: 'floor.ceiling', floor, label: `${floor} ceiling height`, score: 1 + rooms.length + defaultHead[fi].n - (typeof f.height === 'number' ? 1 : 0), reason: `${rooms.length} room(s) and ${defaultHead[fi].n} opening(s) with a default head depend on it`, model: r3(height) });
  });
  return out.sort((x, y) => y.score - x.score);
}

/** Gives every wall and opening without a durable id one (a short-form wall becomes {from, to, id}), so a session's
 *  targets name ids and survive walls inserted or removed later. Rooms are named by their key already. Returns how
 *  many entries were stamped; the caller writes the document (one write, one undo step). Changes no quantity. */
export function stampTargetIds(doc: HouseDocument): number {
  let n = 0;
  const floors: any[] = Array.isArray(doc.raw()?.floors) ? doc.raw().floors : [];
  floors.forEach((f, fi) => {
    const walls: any[] = Array.isArray(f?.walls) ? f.walls : [];
    walls.forEach((_w, wi) => {
      const path = ['floors', fi, 'walls', wi];
      if (!stableIdAt(doc.raw(), path) && ensureStableId(doc, 'wall', path, true)) n++;
      const ops: any[] = Array.isArray(doc.raw().floors[fi].walls[wi]?.openings) ? doc.raw().floors[fi].walls[wi].openings : [];
      ops.forEach((_o, j) => { const op = [...path, 'openings', j]; if (!stableIdAt(doc.raw(), op) && ensureStableId(doc, 'opening', op, true)) n++; });
    });
  });
  return n;
}

/** Targets in rank order with their status from the session: confirmed quantities left out (#362), guessed ones
 *  first, then by score. The sort is stable: ties keep file order. */
export function rankTargets(raw: any, s: Session): Ranked[] {
  const order: Record<Mark, number> = { guessed: 0, unmarked: 1, confirmed: 2 };
  return buildTargets(raw)
    .map((t) => ({ ...t, status: statusFor(s, t), mark: markFor(raw, t) }))
    .filter((t) => t.mark !== 'confirmed')
    .sort((a, b) => order[a.mark] - order[b.mark]);
}
function statusFor(s: Session, t: Target): Status {
  if (s.measurements.some((m) => m.target === t.id && m.what === t.what)) return 'measured';
  return s.skipped.has(targetKey(t)) ? 'skipped' : 'open';
}

/** The next open target (highest score first) or null. */
export const nextTarget = (raw: any, s: Session): Ranked | null => rankTargets(raw, s).find((t) => t.status === 'open') ?? null;

// ---- recording ----------------------------------------------------------------------------------------

export function parseValue(text: string): { value: number; unit: Unit | 'm'; input: string } {
  const r = parseLength(text, { min: 0.001, max: 100, ambiguousAbove: 50 });
  if (!r.ok) throw new MeasureError(`value: ${(r as any).message ?? 'not a length'}`);
  return { value: r3(r.metres), unit: r.unit ?? 'm', input: text.trim() };
}

export function resolveTarget(raw: any, s: Session, ref: string, what?: string): Target {
  const all = buildTargets(raw);
  const hits = all.filter((t) => t.id === ref && (!what || t.what === what));
  if (!hits.length) {
    const byKind = all.filter((t) => t.id === ref);
    throw new MeasureError(byKind.length ? `'${ref}' has several quantities (${byKind.map((t) => t.what).join(', ')}); name one with ${ref}:<what>` : `no measurement target '${ref}' (see: measure <house> status)`);
  }
  if (hits.length > 1) throw new MeasureError(`'${ref}' has several quantities (${hits.map((t) => t.what).join(', ')}); name one with ${ref}:<what>`);
  const { score: _s, reason: _r, model: _m, status: _st, ...t } = hits[0];
  return t;
}

export function makeMeasurement(t: Target, text: string, o: { source?: Source; photo?: string; note?: string; now?: Date } = {}): Entry {
  const v = parseValue(text);
  const source = o.source ?? 'manual';
  if (!SOURCES.includes(source)) throw new MeasureError(`source is ${SOURCES.join(', ')}`);
  return { k: 'measure', target: t.id, what: t.what, ...v, source, ...(o.photo ? { photo: o.photo } : {}), taken_at: (o.now ?? new Date()).toISOString(), ...(o.note ? { note: o.note } : {}) };
}

// ---- device adapter -----------------------------------------------------------------------------------

/** A laser distance meter. No real Bluetooth code here: an adapter for a real device implements this. */
export interface MeasureDevice { connect(): Promise<void>; read(): Promise<{ value: number; unit: Unit | 'm' }> }

/** Replays a fixed list of readings: for tests and for trying the flow without a device. */
export class MockLaser implements MeasureDevice {
  connected = false;
  constructor(private readings: { value: number; unit: Unit | 'm' }[]) {}
  async connect() { this.connected = true; }
  async read() {
    if (!this.connected) throw new MeasureError('laser: not connected');
    const r = this.readings.shift();
    if (!r) throw new MeasureError('laser: no reading available');
    return r;
  }
}

export async function recordFromDevice(dev: MeasureDevice, t: Target, o: { note?: string; photo?: string; now?: Date } = {}): Promise<Entry> {
  await dev.connect();
  const r = await dev.read();
  return makeMeasurement(t, `${r.value}${r.unit === 'm' ? '' : r.unit}`, { ...o, source: 'laser' });
}

// ---- comparing with the model, and applying -----------------------------------------------------------

export type Verdict = 'confirms' | 'update' | 'conflict';
export interface Check { target: Ranked; measured: number; model: number | null; delta: number | null; verdict: Verdict; notes: string[]; measurement: Measurement }
/** Disagreement thresholds, metres: within AGREE the model is confirmed; beyond max(CONFLICT, 25 %) it is a conflict (wrong target or a typo) that needs --force. */
export const AGREE = 0.01, CONFLICT = 0.5;

/** The latest measurement per target, compared with the model. Repeat readings that disagree are noted. */
export function checks(raw: any, s: Session): Check[] {
  const ranked = new Map(buildTargets(raw).map((t) => [targetKey(t), t] as const));
  const out: Check[] = [];
  const by = new Map<string, Measurement[]>();
  for (const m of s.measurements) { const k = targetKey({ id: m.target, what: m.what }); (by.get(k) ?? by.set(k, []).get(k)!).push(m); }
  for (const [k, ms] of by) {
    const t = ranked.get(k); if (!t) continue;
    const m = ms[ms.length - 1];
    const notes: string[] = [];
    const spread = Math.max(...ms.map((x) => x.value)) - Math.min(...ms.map((x) => x.value));
    if (ms.length > 1 && spread > 0.02) notes.push(`${ms.length} readings disagree by ${r3(spread * 100)} cm; using the latest`);
    const delta = t.model === null ? null : r3(m.value - t.model);
    let verdict: Verdict = 'update';
    if (delta !== null) {
      const ad = Math.abs(delta);
      verdict = ad <= AGREE ? 'confirms' : ad > Math.max(CONFLICT, 0.25 * (t.model || 0)) ? 'conflict' : 'update';
    }
    out.push({ target: { ...t, status: 'measured' }, measured: m.value, model: t.model, delta, verdict, notes, measurement: m });
  }
  return out;
}

export interface MeasureOp { op: string; [k: string]: unknown }
/** The edit op (same shape the `edit` command takes) that makes the model match a measurement; null when none is needed or possible. */
export function opFor(raw: any, c: Check): MeasureOp | null {
  if (c.verdict === 'confirms') return null;
  const t = c.target, v = c.measured;
  switch (t.what) {
    case 'wall.length': {
      const w = parseWallRef(raw, t.id), [a, b] = line(raw.floors[w.fi].walls[w.wi]);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 1e-6) return null;
      return { op: 'wall.move-end', wall: t.id, end: 'to', at: [r3(a[0] + (b[0] - a[0]) / len * v), r3(a[1] + (b[1] - a[1]) / len * v)] };
    }
    case 'opening.width': return { op: 'opening.set', opening: t.id, width: v };
    case 'opening.sill': return { op: 'opening.set', opening: t.id, sill: v };
    case 'opening.height': {
      const o = parseOpeningRef(raw, t.id), ob = raw.floors[o.fi].walls[o.wi].openings[o.j];
      if (ob.type === 'door') return { op: 'opening.set', opening: t.id, door: { ...(isObj(ob.door) ? ob.door : {}), height: v } };
      const sill = typeof ob.sill === 'number' ? ob.sill : ({ ...DEFAULTS, ...(raw.defaults ?? {}) } as any).sill;
      return { op: 'opening.set', opening: t.id, head: r3(sill + v) };
    }
    case 'floor.ceiling': return { op: 'floor.set', floor: t.id, height: v };
    default: return null;
  }
}

/**
 * A room's width (its shorter side) as wall moves. The two walls bounding the shorter axis are the candidates: a side whose
 * walls are not confirmed (#362, wall length) moves; the far (max) side is preferred, and when only the near side is free it
 * moves the other way. Both sides confirmed: a conflict is reported and nothing moves. Only a one-rectangle room is handled.
 * Joined walls follow (as for any wall move); the certainty guard still refuses when that would change a confirmed length.
 */
export function roomWidthOps(raw: any, c: Check): { ops: MeasureOp[] } | { why: string } {
  const t = c.target, f = (raw.floors as any[]).find((x) => String(x.id) === t.floor);
  const room = (f?.rooms ?? []).find((r: any) => String(r.key) === t.id);
  if (!room || !Array.isArray(room.rects) || room.rects.length !== 1) return { why: 'room width can only be applied to a room made of one rectangle' };
  const bx = roomBox(room)!, [x0, y0, x1, y1] = bx;
  const alongX = x1 - x0 <= y1 - y0;
  const delta = r3(c.measured - (alongX ? x1 - x0 : y1 - y0));
  if (Math.abs(delta) < 1e-6) return { why: 'no edit needed' };
  const walls: any[] = f.walls ?? [];
  const side = (at: number) => walls.map((w, wi) => ({ w, wi, l: line(w) })).filter(({ l: [a, b] }) =>
    alongX ? Math.abs(a[0] - at) < 0.02 && Math.abs(b[0] - at) < 0.02 && Math.min(a[1], b[1]) < y1 - 0.2 && Math.max(a[1], b[1]) > y0 + 0.2
           : Math.abs(a[1] - at) < 0.02 && Math.abs(b[1] - at) < 0.02 && Math.min(a[0], b[0]) < x1 - 0.2 && Math.max(a[0], b[0]) > x0 + 0.2);
  const lo = side(alongX ? x0 : y0), hi = side(alongX ? x1 : y1);
  if (!lo.length || !hi.length) return { why: 'the room is not bounded by walls on both sides of its width' };
  const id = (fi: number, e: { w: any; wi: number }) => (isObj(e.w) && stableIdAt(raw, ['floors', fi, 'walls', e.wi])) || `${t.floor}.walls[${e.wi}]`;
  const fi = (raw.floors as any[]).indexOf(f);
  const confirmed = (list: typeof lo) => list.filter((e) => markFor(raw, { id: id(fi, e), what: 'wall.length', floor: t.floor, label: '' }) === 'confirmed').map((e) => id(fi, e));
  const cLo = confirmed(lo), cHi = confirmed(hi);
  if (cLo.length && cHi.length) return { why: `conflict: both bounding walls are confirmed (${[...cLo, ...cHi].join(', ')}); unlock one or re-measure the walls` };
  const [free, sign] = cHi.length ? [lo, -1] : [hi, 1];
  const by: [number, number] = alongX ? [sign * delta, 0] : [0, sign * delta];
  return { ops: free.map((e) => ({ op: 'wall.move', wall: id(fi, e), by })) };
}

export interface Plan { ops: { op: MeasureOp; check: Check }[]; skipped: { check: Check; why: string }[]; confirm: { id: string; quantity: string; check: Check }[] }
/** What `apply` would do. Conflicts and stale targets are held back unless `force`; nothing is written here. */
export function plan(raw: any, s: Session, o: { force?: boolean } = {}): Plan {
  const p: Plan = { ops: [], skipped: [], confirm: [] };
  const applied = new Map<string, string | undefined>();
  for (const e of s.entries) if (e.k === 'applied') applied.set(e.target, e.fp);
  for (const c of checks(raw, s)) {
    if (c.verdict === 'confirms') { p.skipped.push({ check: c, why: 'model already agrees' }); continue; }
    if (c.verdict === 'conflict' && !o.force) { p.skipped.push({ check: c, why: `conflicts with the model by ${lenRaw(c.delta as number)} (use --force if the model is wrong)` }); continue; }
    if (c.target.fp && c.target.fp !== currentFp(raw, c.target) && applied.get(c.target.id) !== currentFp(raw, c.target)) { p.skipped.push({ check: c, why: 'the house changed since the session started (stale target)' }); continue; }
    let op: MeasureOp | null = null;
    if (c.target.what === 'room.width') {
      const r = roomWidthOps(raw, c);
      if ('why' in r) p.skipped.push({ check: c, why: r.why }); else for (const o of r.ops) p.ops.push({ op: o, check: c });
      continue;
    }
    try { op = opFor(raw, c); } catch (e) { p.skipped.push({ check: c, why: (e as Error).message }); continue; }
    if (op) p.ops.push({ op, check: c }); else p.skipped.push({ check: c, why: c.notes.find((n) => n.startsWith('advisory')) ?? 'no edit needed' });
  }
  // a person's reading (manual or laser, not a photo) settles the quantity: confirmed (#362), applied or already agreeing
  const settled = new Set(p.ops.map((x) => x.check));
  for (const c of checks(raw, s)) {
    const q = QUANTITY_OF[c.target.what];
    if (!q || c.measurement.source === 'photo' || !(settled.has(c) || c.verdict === 'confirms')) continue;
    if (c.verdict === 'confirms' && markFor(raw, c.target) === 'confirmed') continue;
    p.confirm.push({ id: c.target.id, quantity: q, check: c });
  }
  return p;
}
function currentFp(raw: any, t: Target): string | undefined {
  try {
    if (t.what === 'wall.length') { const w = parseWallRef(raw, t.id); return fingerprint(raw.floors[w.fi].walls[w.wi]); }
    if (t.what.startsWith('opening.')) { const o = parseOpeningRef(raw, t.id); return fingerprint(raw.floors[o.fi].walls[o.wi].openings[o.j]); }
  } catch { return undefined; }
  return undefined;
}

/** Runs the ops on the document (in memory; the caller saves), then marks `confirm` confirmed (#362). Throws OpError
 *  on the first op that fails, and when an op would change a quantity already confirmed (the guard of every edit). */
export function applyOps(doc: HouseDocument, ops: MeasureOp[], confirm: { id: string; quantity: string }[] = []) {
  const guard = certaintyGuard(doc);
  runOps(doc, ops);
  try { guard.finish(doc); } catch (e) { if (e instanceof CertaintyError) throw new OpError(e.message); throw e; }
  // a target's positional id still names it (the ops keep wall and opening order); group by element
  const by = new Map<string, string[]>();
  for (const c of confirm) (by.get(c.id) ?? by.set(c.id, []).get(c.id)!).push(c.quantity);
  for (const [id, quantities] of by) certaintyCommand(doc, { op: 'confirm', id, quantities });
}
function runOps(doc: HouseDocument, ops: MeasureOp[]) {
  for (const o of ops) {
    const raw = doc.raw();
    if (o.op === 'wall.move-end') moveWallEnd(doc, parseWallRef(raw, o.wall as string), 'to', o.at as P2);
    else if (o.op === 'wall.move') moveWall(doc, parseWallRef(raw, o.wall as string), o.by as P2);
    else if (o.op === 'opening.set') { const { op: _o, opening, ...f } = o; setOpening(doc, parseOpeningRef(raw, opening as string), f as any); }
    else if (o.op === 'floor.set') {
      const fi = (raw.floors as any[]).findIndex((f) => String(f.id) === o.floor);
      if (fi < 0) throw new OpError(`there is no floor '${o.floor}'`);
      doc.set(['floors', fi, 'height'], o.height);
    } else throw new OpError(`unknown measure op ${o.op}`);
  }
}

/** The fingerprints of the applied targets after the edit, for the log. */
export const appliedEntries = (raw: any, p: Plan, now = new Date()): Entry[] =>
  p.ops.map(({ check }) => ({ k: 'applied' as const, target: check.target.id, at: now.toISOString(), ...(currentFp(raw, check.target) ? { fp: currentFp(raw, check.target) } : {}) }));
