// Guided measurement sessions (H3, #262, first slice), without the files: the editor runs this too (#588). measure.ts
// reads and writes the log on disk. A session is a sidecar next to the house file,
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
//
// Every target says which distance it is (#614, measure-spans.ts): between the faces a person can reach wherever that
// is well defined, else the centre line, with the reason. A new reading logs that distance as `span`; one without it is
// older and is still taken as the centre line (a wall) or the drawn outline (a room). A wall between faces gets its
// `length` confirmed only when the thickness of the walls it was measured to is confirmed too: the file's length is the
// centre line's, and rests on both. An entry on a thing the house gives no lasting name keeps its `place` (#616,
// measure-places.ts); where our own apply changes that place, the log says so (`moved`), and the old one still counts,
// so undo and redo lose nothing. A reading whose thing cannot be found again is a `Stray`: reported, never applied.
// `apply` moves whole lines of walls across themselves (#613, measure-solve.ts).
import { watchCeilings } from './ops/floor-height.ts';
import { stringify } from 'yaml';
import { displayUnits, lenRaw } from './display-units.ts';
import { parseReading, type ReadingUnit } from './readings.ts';
import { atKey, finder, placeOf, positional, roomName, type At, type Place, type StrayWhy } from './measure-places.ts';
import { ensureStableId, stableIdAt } from './stable-ids.ts';
import { HouseDocument } from './document.ts';
import { line, moveWall, moveWallEnd, OpError, setOpening, parseWallRef, parseOpeningRef } from './edit-ops.ts';
import { CertaintyError, certaintyCheck, certaintyGuard, findMarked, markOf, refusalText, type Mark } from './certainty.ts';
import { floorDefaults } from './normalize.ts';
import { isFallback, oneRect, openingSizes, roomBox, roomSpan, roomSpans, sideWalls, wallLines, wallSpans, type Span, type SpanKey, type WallL } from './measure-spans.ts';
import { solveAlong, type Tie } from './measure-solve.ts';
import { moveGroup } from './ops/group.ts';
import { certaintyCommand } from './ops/certainty.ts';

export type What = 'wall.length' | 'opening.width' | 'opening.sill' | 'opening.height' | 'room.width' | 'floor.ceiling';
export type Source = 'manual' | 'laser' | 'photo';
export const SOURCES: Source[] = ['manual', 'laser', 'photo'];
export type Status = 'open' | 'measured' | 'skipped';

export interface Target { id: string; what: What; floor: string; label: string; /** where it was, for a thing without a lasting name (#616) */ place?: Place }
export interface Measurement { target: string; what: What; value: number; unit: ReadingUnit; input: string; source: Source; photo?: string; taken_at: string; note?: string;
  /** which distance was measured (#614); missing in older entries: the centre line or the drawn outline */ span?: SpanKey;
  place?: Place }
export type Entry =
  | ({ k: 'target' } & Target)
  | ({ k: 'measure' } & Measurement)
  | ({ k: 'skip' } & Skipped)
  | { k: 'applied'; target: string; at: string; place?: Place }
  /** apply put the thing of the entry with this target, `what` and time (`of`) at another place (#616) */
  | { k: 'moved'; target: string; what: What; of: string; place: Place; at: string }
  /** takes back the readings logged for the target so far (#588); with `of` only the one of that time */
  | { k: 'drop'; target: string; what: What; of?: string; at: string };
export interface Skipped { target: string; what: What; at: string; note?: string; place?: Place }

export class MeasureError extends Error {}
// ---- the log ------------------------------------------------------------------------------------------

export interface Session { entries: Entry[]; targets: Target[]; measurements: Measurement[]; skipped: Skipped[]; /** later places of an entry, by entryKey */ moved: Map<string, Place[]>; dropped: number }
export const HEADER = '# home-studio measurement session (append-only log; one entry per line)\n';

export function parseLog(text: string): Session {
  const entries: Entry[] = []; let dropped = 0;
  for (const line of text.split('\n')) {
    const m = /^- (\{.*\})\s*$/.exec(line);
    if (!m) { if (line.trim() && !line.startsWith('#')) dropped++; continue; }
    try { const e = JSON.parse(m[1]); if (e && typeof e.k === 'string') entries.push(e as Entry); else dropped++; } catch { dropped++; }
  }
  const byId = new Map<string, Target>(); let measurements: Measurement[] = [], skipped: Skipped[] = [];
  const moved = new Map<string, Place[]>();
  for (const e of entries) {
    if (e.k === 'target') { const { k: _k, ...t } = e; byId.set(t.id + '|' + t.what, t as Target); }
    else if (e.k === 'measure') { measurements.push(e); skipped = skipped.filter((x) => !sameThing(x, e)); }
    else if (e.k === 'skip') skipped.push(e);
    else if (e.k === 'moved') { const k = entryKey(e.target, e.what, e.of); (moved.get(k) ?? moved.set(k, []).get(k)!).push(e.place); }
    else if (e.k === 'drop') measurements = measurements.filter((m) => m.target !== e.target || m.what !== e.what || (e.of !== undefined && m.taken_at !== e.of));
  }
  return { entries, targets: [...byId.values()], measurements, skipped, moved, dropped };
}
const entryKey = (target: string, what: string, time: string) => `${target}|${what}|${time}`;
const sameThing = (a: Skipped, b: Measurement) => a.what === b.what && (a.place && b.place ? JSON.stringify(a.place) === JSON.stringify(b.place) : a.target === b.target);
export const targetKey = (t: { id: string; what: string }) => `${t.id}|${t.what}`;
/** The log file's text with `add` after the valid lines of `text` (a torn last line is dropped). */
export function appendedLog(text: string, add: Entry[]): string {
  return HEADER + [...parseLog(text).entries, ...add].map((e) => `- ${JSON.stringify(e)}`).join('\n') + '\n';
}

// ---- targets and ranking ------------------------------------------------------------------------------

/** `model`: the house's value of `span`, the distance to measure; `spans`: every distance that would do. */
export interface Ranked extends Target { score: number; reason: string; model: number | null; status: Status; mark?: Mark; span: Span; spans: Span[]; at: At }
/** The target asked for as another of its distances. */
export function withSpan(t: Ranked, key: string | undefined): Ranked {
  const span = key === undefined ? undefined : t.spans.find((s) => s.key === key);
  return span ? { ...t, span, model: span.value } : t;
}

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
const near = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.02;
function onEdge(box: [number, number, number, number], a: P2, b: P2) {
  const t = 0.2, [x0, y0, x1, y1] = box;
  if (Math.abs(a[1] - b[1]) < 0.02) return (Math.abs(a[1] - y0) < t || Math.abs(a[1] - y1) < t) && Math.min(a[0], b[0]) < x1 - t && Math.max(a[0], b[0]) > x0 + t;
  if (Math.abs(a[0] - b[0]) < 0.02) return (Math.abs(a[0] - x0) < t || Math.abs(a[0] - x1) < t) && Math.min(a[1], b[1]) < y1 - t && Math.max(a[1], b[1]) > y0 + t;
  return false;
}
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
  const floors: any[] = Array.isArray(raw?.floors) ? raw.floors : [];
  const defaultHead = floors.map((f, fi) => ({ fi, n: 0 }));
  let defaultSill = 0, defaultHeadAll = 0;
  floors.forEach((f, fi) => (f.walls ?? []).forEach((w: any) => { if (isObj(w)) for (const o of w.openings ?? []) {
    if ((o.type ?? 'window') === 'window' && !Array.isArray(o.points)) { if (typeof o.sill !== 'number') defaultSill++; }
    if (!Array.isArray(o.points) && typeof o.head !== 'number' && !(o.door && typeof o.door.height === 'number')) { defaultHeadAll++; defaultHead[fi].n++; }
  } }));
  const add = (t: Omit<Ranked, 'status' | 'model' | 'span'>) => out.push({ ...t, span: t.spans[0]!, model: t.spans[0]!.value, status: 'open' });
  const plain = (key: SpanKey, value: number): Span[] => [{ key, value: r3(value), needs: [] }];
  floors.forEach((f, fi) => {
    const floor = String(f.id);
    const walls: any[] = f.walls ?? [];
    const lines = walls.map(line), faces = wallLines(raw, fi);
    const rooms: any[] = f.rooms ?? [];
    const boxes = rooms.map(roomBox);
    walls.forEach((w, wi) => {
      const [a, b] = lines[wi];
      const wid = (isObj(w) && stableIdAt(raw, ['floors', fi, 'walls', wi])) || `${floor}.walls[${wi}]`;
      const ends = (p: P2) => lines.filter((l, i) => i !== wi && (near(l[0], p) || near(l[1], p))).length;
      const ja = ends(a), jb = ends(b), n = isObj(w) && Array.isArray(w.openings) ? w.openings.length : 0;
      const bounded = boxes.filter((bx) => bx && onEdge(bx, a, b)).length;
      const loop = ja > 0 && jb > 0;
      const score = 1 + ja + jb + n + bounded + (loop ? 2 : 0);
      const parts = [ja + jb ? `${ja + jb} joined wall end(s) follow` : '', n ? `places ${n} opening(s)` : '', bounded ? `bounds ${bounded} room(s)` : '', loop ? 'closes a loop' : ''].filter(Boolean);
      add({ id: wid, what: 'wall.length', floor, label: `${wid} length`, score, reason: parts.join('; ') || 'a free-standing wall', spans: wallSpans(raw, fi, wi, faces), at: { fi, wi }, ...(positional(wid) ? { place: placeOf(raw, { fi, wi }) } : {}) });
      if (!isObj(w) || !Array.isArray(w.openings)) return;
      w.openings.forEach((o: any, j: number) => {
        const oid = (isObj(o) && o.id ? String(o.id) : `${wid}.openings[${j}]`);
        const where = { at: { fi, wi, j }, ...(positional(oid) ? { place: placeOf(raw, { fi, wi, j }) } : {}) };
        const size = openingSizes(raw, f, o);
        if (size.width !== null) add({ id: oid, what: 'opening.width', floor, label: `${oid} width`, score: 1 + (n - 1) - (typeof o.width === 'number' ? 1 : 0), reason: `${typeof o.width === 'number' ? 'given' : 'default'} width; ${n - 1} other opening(s) on the wall`, spans: plain('hole', size.width), ...where });
        if (size.sill !== null) {
          const given = typeof o.sill === 'number';
          add({ id: oid, what: 'opening.sill', floor, label: `${oid} sill`, score: 1 + (given ? -1 : defaultSill - 1), reason: given ? 'sill given in the file' : `uses the default sill, like ${defaultSill} opening(s)`, spans: plain('floor', size.sill), ...where });
        }
        if (size.height !== null) {
          const given = o.type === 'door' ? typeof o.door?.height === 'number' : typeof o.head === 'number';
          add({ id: oid, what: 'opening.height', floor, label: `${oid} height`, score: 1 + (given ? -1 : defaultHeadAll - 1), reason: given ? 'height given in the file' : `uses the default head, like ${defaultHeadAll} opening(s)`, spans: plain(o.type === 'door' ? 'leaf' : 'hole', size.height), ...where });
        }
      });
    });
    rooms.forEach((r, ri) => {
      const bx = boxes[ri]; if (!bx || !r.key) return;
      const edge = lines.filter(([a, b]) => onEdge(bx, a, b)).length;
      const id = roomName(raw, fi, String(r.key)), at = { fi, ri };
      add({ id, what: 'room.width', floor, label: `${id} width`, score: 1 + edge, reason: `${edge} wall(s) on its edges close the outline`, spans: roomSpans(raw, fi, r, faces), at, place: placeOf(raw, at) });
    });
    add({ id: floor, what: 'floor.ceiling', floor, label: `${floor} ceiling height`, score: 1 + rooms.length + defaultHead[fi].n - (typeof f.height === 'number' ? 1 : 0), reason: `${rooms.length} room(s) and ${defaultHead[fi].n} opening(s) with a default head depend on it`, spans: plain('floor', floorDefaults(raw, f).height), at: { fi }, place: placeOf(raw, { fi }) });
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
 *  first, then those with a distance a person can measure (between faces), then by score. Ties keep file order. */
export function rankTargets(raw: any, s: Session): Ranked[] {
  const order: Record<Mark, number> = { guessed: 0, unmarked: 1, confirmed: 2 };
  const found = findReadings(raw, s);
  const measured = new Set(found.groups.map((g) => placeKey(g))), skipped = new Set(found.skipped.map(placeKey));
  const statusOf = (t: Ranked): Status => (measured.has(placeKey(t)) ? 'measured' : skipped.has(placeKey(t)) ? 'skipped' : 'open');
  return buildTargets(raw)
    .map((t) => ({ ...t, status: statusOf(t), mark: markFor(raw, t) }))
    .filter((t) => t.mark !== 'confirmed')
    .sort((a, b) => order[a.mark] - order[b.mark] || Number(isFallback(a.span)) - Number(isFallback(b.span)));
}

// ---- what the entries are about, in the house as it is (#616) --------------------------------------------

/** A reading that cannot be applied because what it was taken on cannot be found, or told from others. */
export interface Stray { measurement: Measurement; why: StrayWhy }
interface Found {
  groups: { at: At; what: What; ms: Measurement[] }[];
  skipped: { at: At; what: What; entry: Skipped }[];
  strays: Stray[];
  /** older readings that name a wall or opening only by its place in the list */
  unsure: Measurement[];
}
const placeKey = (x: { at: At; what: string }) => `${atKey(x.at)}|${x.what}`;
const placesOf = (s: Session, e: { target: string; what: string; place?: Place }, time: string): Place[] =>
  (e.place ? [e.place, ...(s.moved.get(entryKey(e.target, e.what, time)) ?? [])] : []);
function findReadings(raw: any, s: Session): Found {
  const out: Found = { groups: [], skipped: [], strays: [], unsure: [] }, find = finder(raw), by = new Map<string, Found['groups'][number]>();
  for (const m of s.measurements) {
    const at = find(m.target, m.what, placesOf(s, m, m.taken_at));
    if (typeof at === 'string') { out.strays.push({ measurement: m, why: at }); continue; }
    if (!m.place && positional(m.target)) out.unsure.push(m);
    const k = placeKey({ at, what: m.what }), g = by.get(k);
    if (g) g.ms.push(m); else { const n = { at, what: m.what, ms: [m] }; by.set(k, n); out.groups.push(n); }
  }
  for (const e of s.skipped) { const at = find(e.target, e.what, placesOf(s, e, e.at)); if (typeof at !== 'string') out.skipped.push({ at, what: e.what, entry: e }); }
  return out;
}
/** The readings held back because their wall, opening, room or floor has changed, is gone or cannot be told apart. */
export const strayReadings = (raw: any, s: Session): Stray[] => (s.measurements.length ? findReadings(raw, s).strays : []);
/** Readings from older logs that cannot tell whether their wall still has the place they name; taken by it, as before. */
export const unsureReadings = (raw: any, s: Session): Measurement[] => (s.measurements.length ? findReadings(raw, s).unsure : []);
/** Each reading with the name its target has now; the strays are left out. */
export function namedReadings(raw: any, s: Session): { name: string; measurement: Measurement }[] {
  const names = new Map(buildTargets(raw).map((t) => [placeKey(t), t.id]));
  const at = new Map(findReadings(raw, s).groups.flatMap((g) => g.ms.map((m) => [m, names.get(placeKey(g))] as const)));
  return s.measurements.flatMap((m) => { const name = at.get(m); return name === undefined ? [] : [{ name, measurement: m }]; });
}
/** The same thing in a house edited since `was`: found again, or, when nothing was added or removed, at the same place in
 *  the lists. Undefined: gone. */
export function followTarget(raw: any, was: Ranked, sameLists: boolean): Ranked | undefined {
  const at = finder(raw)(was.id, was.what, was.place ? [was.place] : []);
  const k = typeof at !== 'string' ? placeKey({ at, what: was.what }) : sameLists ? placeKey(was) : undefined;
  return k === undefined ? undefined : buildTargets(raw).find((t) => placeKey(t) === k);
}

/** The next open target (highest score first) or null. */
export const nextTarget = (raw: any, s: Session): Ranked | null => rankTargets(raw, s).find((t) => t.status === 'open') ?? null;

// ---- recording ----------------------------------------------------------------------------------------

const WHY: Record<string, string> = {
  ambiguous: 'can be read in more than one way; write the unit', range: 'is not between 1 mm and 100 m', negative: 'is negative',
  'not-length': 'is not a length', 'error-code': "is a meter's error, not a reading", several: 'holds more than one value', empty: 'is empty', unreadable: 'is not a length (try 3.42, 342 cm or 11\' 2")',
};
export function parseValue(text: string): { value: number; unit: ReadingUnit; input: string } {
  const r = parseReading(text, displayUnits());
  if ('problem' in r) throw new MeasureError(`value: "${text.trim()}" ${WHY[r.problem]}`);
  return { value: r3(r.reading.value!), unit: r.reading.unit!, input: text.trim() };
}

export function resolveTarget(raw: any, s: Session, ref: string, what?: string): Target {
  const all = buildTargets(raw);
  const hits = all.filter((t) => t.id === ref && (!what || t.what === what));
  if (!hits.length) {
    const rooms = all.filter((t) => t.what === 'room.width' && t.id.endsWith(`/${ref}`));
    if (rooms.length) throw new MeasureError(`more than one floor has a room '${ref}': name it ${rooms.map((t) => t.id).join(' or ')}`);
    const byKind = all.filter((t) => t.id === ref);
    throw new MeasureError(byKind.length ? `'${ref}' has several quantities (${byKind.map((t) => t.what).join(', ')}); name one with ${ref}:<what>` : `no measurement target '${ref}' (see: measure <house> status)`);
  }
  if (hits.length > 1) throw new MeasureError(`'${ref}' has several quantities (${hits.map((t) => t.what).join(', ')}); name one with ${ref}:<what>`);
  return targetOf(hits[0]!);
}
/** The part of a ranked target the log keeps. */
export const targetOf = ({ id, what, floor, label, place }: Target): Target => ({ id, what, floor, label, ...(place ? { place } : {}) });
/** The distance a new reading of a target is, unless `key` names another of its distances. */
export function spanFor(raw: any, t: Target, key?: string): Span {
  const r = buildTargets(raw).find((x) => targetKey(x) === targetKey(t));
  if (!r) throw new MeasureError(`no measurement target '${t.id}'`);
  const s = key === undefined ? r.span : r.spans.find((x) => x.key === key);
  if (!s) throw new MeasureError(`${t.id}:${t.what} has no span '${key}' (it has: ${r.spans.map((x) => x.key).join(', ')})`);
  return s;
}

export function makeMeasurement(t: Target, text: string, o: { source?: Source; photo?: string; note?: string; now?: Date; span?: SpanKey } = {}): Entry {
  const v = parseValue(text);
  const source = o.source ?? 'manual';
  if (!SOURCES.includes(source)) throw new MeasureError(`source is ${SOURCES.join(', ')}`);
  return { k: 'measure', target: t.id, what: t.what, ...v, ...(o.span ? { span: o.span } : {}), source, ...(o.photo ? { photo: o.photo } : {}), taken_at: (o.now ?? new Date()).toISOString(), ...(t.place ? { place: t.place } : {}), ...(o.note ? { note: o.note } : {}) };
}

// ---- device adapter -----------------------------------------------------------------------------------

/** A laser distance meter. No real Bluetooth code here: an adapter for a real device implements this. */
export interface MeasureDevice { connect(): Promise<void>; read(): Promise<{ value: number; unit: ReadingUnit }> }

/** Replays a fixed list of readings: for tests and for trying the flow without a device. */
export class MockLaser implements MeasureDevice {
  connected = false;
  constructor(private readings: { value: number; unit: ReadingUnit }[]) {}
  async connect() { this.connected = true; }
  async read() {
    if (!this.connected) throw new MeasureError('laser: not connected');
    const r = this.readings.shift();
    if (!r) throw new MeasureError('laser: no reading available');
    return r;
  }
}

export async function recordFromDevice(dev: MeasureDevice, t: Target, o: { note?: string; photo?: string; now?: Date; span?: SpanKey } = {}): Promise<Entry> {
  await dev.connect();
  const r = await dev.read();
  return makeMeasurement(t, `${r.value}${r.unit === 'm' ? '' : r.unit}`, { ...o, source: 'laser' });
}

// ---- comparing with the model, and applying -----------------------------------------------------------

export type Verdict = 'confirms' | 'update' | 'conflict';
/** `model`: the house's value of the distance measured (`span`; undefined: an older entry). `lost`: the walls have changed so
 *  that the distance is no longer there to compare with. */
export interface Check { target: Ranked; measured: number; model: number | null; delta: number | null; verdict: Verdict; notes: string[]; measurement: Measurement; span?: Span; lost?: true }
/** Disagreement thresholds, metres: within AGREE the model is confirmed; beyond max(CONFLICT, 25 %) it is a conflict (wrong target or a typo) that needs --force. */
export const AGREE = 0.01, CONFLICT = 0.5;
export function verdictOf(model: number | null, measured: number): Verdict {
  if (model === null) return 'update';
  const ad = Math.abs(r3(measured - model));
  return ad <= AGREE ? 'confirms' : ad > Math.max(CONFLICT, 0.25 * (model || 0)) ? 'conflict' : 'update';
}

/** The house's value of the distance a reading names; without a span the older meaning. Null: not there any more. */
export function spanNow(raw: any, t: Ranked, key: SpanKey | undefined): Span | null {
  const fi = t.at.fi;
  if (t.what === 'wall.length') return key === undefined ? t.spans.find((s) => s.key === 'centre')! : t.spans.find((s) => s.key === key) ?? null;
  if (t.what !== 'room.width') return t.span;
  const r = raw.floors[fi].rooms[t.at.ri!], b = roomBox(r)!;
  if (key === undefined) { const x = b[2] - b[0] <= b[3] - b[1]; return { key: x ? 'outline-x' : 'outline-y', value: r3(x ? b[2] - b[0] : b[3] - b[1]), needs: [] }; }
  const axis = key.endsWith('y') ? 1 : 0;
  if (key.startsWith('outline')) return { key, value: r3(b[axis + 2]! - b[axis]!), needs: [] };
  const s = roomSpan(raw, fi, r, axis);
  return isFallback(s) ? null : s;
}
/** Readings of a wall's length or a room's width from before they said which distance they were (#614). */
export const olderReadings = (cs: Check[]): Check[] => cs.filter((c) => !c.measurement.span && (c.target.what === 'wall.length' || c.target.what === 'room.width'));

/** The latest measurement per target, compared with the model. Repeat readings that disagree are noted. */
export function checks(raw: any, s: Session): Check[] {
  return s.measurements.length ? compare(raw, findReadings(raw, s)) : [];
}
/** Compares readings already found, by where their things are in the file: plan's edits change names and places. */
function compare(raw: any, found: Found): Check[] {
  const ranked = new Map(buildTargets(raw).map((t) => [placeKey(t), t] as const));
  const out: Check[] = [];
  for (const g of found.groups) {
    const t = ranked.get(placeKey(g)), ms = g.ms; if (!t) continue;
    const m = ms[ms.length - 1];
    const notes: string[] = [];
    // two distances of one wall compare by how far each is from the model
    const off = ms.flatMap((x) => { const n = spanNow(raw, t, x.span); return n ? [x.value - n.value] : []; });
    const spread = off.length ? Math.max(...off) - Math.min(...off) : 0;
    if (off.length > 1 && spread > 0.02) notes.push(`${ms.length} readings disagree by ${r3(spread * 100)} cm; using the latest`);
    const span = spanNow(raw, t, m.span), target: Ranked = { ...t, status: 'measured', ...(span ? { span, model: span.value } : {}) };
    if (!span) { out.push({ target, measured: m.value, model: null, delta: null, verdict: 'conflict', notes: [...notes, LOST], measurement: m, lost: true }); continue; }
    out.push({ target, measured: m.value, model: span.value, delta: r3(m.value - span.value), verdict: verdictOf(span.value, m.value), notes, measurement: m, ...(m.span ? { span } : {}) });
  }
  return out;
}
const LOST = 'the walls have changed, so the distance measured is no longer there: measure again';

export interface MeasureOp { op: string; [k: string]: unknown }
/** The edit op (same shape the `edit` command takes) that makes an opening or a ceiling match a measurement. */
function opFor(raw: any, c: Check): MeasureOp {
  const t = c.target, v = c.measured;
  if (t.what === 'floor.ceiling') return { op: 'floor.set', floor: t.id, height: v };
  if (t.what === 'opening.width') return { op: 'opening.set', opening: t.id, width: v };
  const o = parseOpeningRef(raw, t.id), f = raw.floors[o.fi], ob = f.walls[o.wi].openings[o.j], size = openingSizes(raw, f, ob);
  // a height that is confirmed goes along with the sill; otherwise the head stays
  if (t.what === 'opening.sill') return { op: 'opening.set', opening: t.id, sill: v, ...(markFor(raw, { ...t, what: 'opening.height' }) === 'confirmed' ? { head: r3(v + size.height!) } : {}) };
  if (ob.type === 'door') return { op: 'opening.set', opening: t.id, door: { ...(isObj(ob.door) ? ob.door : {}), height: v } };
  return { op: 'opening.set', opening: t.id, head: r3((size.sill ?? 0) + v) };
}

export type HeldWhy = 'agrees' | 'far' | 'lost' | 'disagrees' | 'confirmed' | 'both-confirmed' | 'tied' | 'shape' | 'no-walls' | 'refused';
export interface Skip { check: Check; code: HeldWhy; /** in English */ why: string; /** the walls and rooms it cannot be true together with */ with?: string[] }
export interface Plan {
  ops: { op: MeasureOp; checks: Check[] }[];
  /** the readings the ops make true */
  settles: Check[];
  skipped: Skip[];
  confirm: { id: string; quantity: string; check: Check }[];
  /** lengths between faces that are not marked confirmed, and the walls whose thickness is not */
  unmarked: { check: Check; walls: string[] }[];
  /** what cannot be kept: `off`, measured things that would not get the length measured; `slanted`, walls that would turn */
  drift: { off: string[]; slanted: string[] };
  /** readings whose wall, opening, room or floor cannot be told (#616): held back */
  strays: Stray[];
  found: Found;
}

/** Which ends a wall or room reading lies between, for the solver; or why it cannot be applied. */
function tieOf(raw: any, c: Check, walls: WallL[]): Omit<Tie<Check>, 'item' | 'by' | 'agrees'> | { code: HeldWhy; why: string; with?: string[] } {
  const t = c.target;
  if (t.what === 'wall.length') {
    const wi = t.at.wi!, w = walls[wi]!;
    if (markFor(raw, t) === 'confirmed' && c.verdict !== 'confirms') return { code: 'confirmed', why: `${w.name} is confirmed at another length; unlock it to change it`, with: [w.name] };
    return { name: w.name, u: w.u, from: [{ wi, end: 0 }], to: [{ wi, end: 1 }] };
  }
  const room = raw.floors[t.at.fi].rooms[t.at.ri!];
  if (!oneRect(room)) return { code: 'shape', why: 'room width can only be applied to a room made of one rectangle' };
  const b = roomBox(room)!, axis: 0 | 1 = t.span.key.endsWith('y') ? 1 : 0, o = 1 - axis;
  const [lo, hi] = [b[axis]!, b[axis + 2]!].map((at) => sideWalls(walls, axis, at, b[o]!, b[o + 2]!)) as [WallL[], WallL[]];
  if (!lo.length || !hi.length) return { code: 'no-walls', why: 'the room is not bounded by walls on both sides of its width' };
  const sure = (l: WallL[]) => l.filter((w) => markFor(raw, { id: w.name, what: 'wall.length', floor: t.floor, label: '' }) === 'confirmed').map((w) => w.name);
  const cLo = sure(lo), cHi = sure(hi);
  if (cLo.length && cHi.length && c.verdict !== 'confirms') return { code: 'both-confirmed', why: `conflict: both bounding walls are confirmed (${[...cLo, ...cHi].join(', ')}); unlock one or re-measure the walls`, with: [...cLo, ...cHi] };
  const ends = (l: WallL[]) => l.flatMap((w) => [{ wi: w.wi, end: 0 as const }, { wi: w.wi, end: 1 as const }]);
  return { name: t.id, u: axis ? [0, 1] : [1, 0], from: ends(lo), to: ends(hi), ...(cHi.length ? { stay: 'to' as const } : {}) };
}

/**
 * What `apply` would do; nothing is written here. Readings far from the model are held back unless `force`;
 * those whose thing cannot be found again always. The ops are tried in order on a copy: walls first, a floor and a direction at a time, then openings and
 * ceilings. What an edit refuses (a window that no longer fits, a confirmed measurement that would change) is held back
 * with the reason, and the rest goes on.
 */
export function plan(raw: any, s: Session, o: { force?: boolean } = {}): Plan {
  const found = findReadings(raw, s);
  const p: Plan = { ops: [], settles: [], skipped: [], confirm: [], unmarked: [], drift: { off: [], slanted: [] }, strays: found.strays, found };
  const all = compare(raw, found), held = new Set<Check>();
  const hold = (check: Check, code: HeldWhy, why: string, by?: string[]) => { if (held.has(check)) return; held.add(check); p.skipped.push({ check, code, why, ...(by?.length ? { with: by } : {}) }); };
  for (const c of all) {
    if (c.lost) hold(c, 'lost', LOST);
    else if (c.verdict === 'conflict' && !o.force) hold(c, 'far', `conflicts with the model by ${lenRaw(c.delta as number)} (use --force if the model is wrong)`);
  }
  const live = () => all.filter((c) => !held.has(c));
  const change = live().some((c) => c.verdict !== 'confirms');
  let doc = change ? HouseDocument.parse(stringify(raw)) : null;
  const now = () => (doc ? doc.raw() : raw);
  /** Runs the ops on the copy; false and as it was when one is refused. */
  const attempt = (ops: MeasureOp[], cs: Check[]): boolean => {
    const before = doc!.toString();
    try {
      for (const op of ops) runOps(doc!, [op]);
      const r = certaintyCheck(raw, doc!.raw());
      if (r.violations.length) throw new OpError(refusalText(r));
      for (const op of ops) p.ops.push({ op, checks: cs });
      return true;
    } catch (e) {
      doc = HouseDocument.parse(before);
      for (const c of cs) if (c.verdict !== 'confirms') hold(c, 'refused', (e as Error).message);
      return false;
    }
  };

  const long = (c: Check) => c.target.what === 'wall.length' || c.target.what === 'room.width';
  (raw?.floors ?? []).forEach((f: any, fi: number) => {
    const mine = live().filter((c) => long(c) && c.target.floor === String(f.id));
    if (!mine.length) return;
    const ways: { u: P2; cs: Check[] }[] = [];
    const lines0 = wallLines(raw, fi);
    for (const c of mine) {
      const t = tieOf(raw, c, lines0);
      if ('code' in t) { if (c.verdict !== 'confirms') hold(c, t.code, t.why, t.with); continue; }
      const way = ways.find((w) => Math.abs(w.u[0] * t.u[1] - w.u[1] * t.u[0]) < 0.002);
      if (way) way.cs.push(c); else ways.push({ u: t.u[0] < -1e-9 || (Math.abs(t.u[0]) < 1e-9 && t.u[1] < 0) ? [-t.u[0], -t.u[1]] : t.u, cs: [c] });
    }
    // east-west, then north-south, then the slanted ones
    const rank = (u: P2) => (Math.abs(u[1]) < 1e-9 ? 0 : Math.abs(u[0]) < 1e-9 ? 1 : 2);
    for (const { u, cs } of ways.sort((a, b) => rank(a.u) - rank(b.u))) {
      // the walls as they are now: a direction done before may have moved these ends
      // named as in the file: a move may have given the copy's walls ids the file will not get
      const at = now(), walls = wallLines(at, fi).map((w, i) => ({ ...w, name: lines0[i]!.name })), fresh = new Map(doc ? compare(at, found).map((c) => [placeKey(c.target), c] as const) : []);
      const ties = cs.flatMap((c): Tie<Check>[] => {
        const t = tieOf(at, c, walls), x = fresh.get(placeKey(c.target)) ?? c;
        return 'code' in t || x.delta === null ? [] : [{ ...t, item: c, by: x.delta, agrees: Math.abs(x.delta) <= AGREE }];
      });
      const sure = (q: string) => new Set(walls.filter((w) => { try { return !!findMarked(at, w.name)?.confirmed.has(q); } catch { return false; } }).map((w) => w.wi));
      const { moves, held: no } = solveAlong(walls, u, ties, sure('length'), sure('position'), AGREE);
      for (const h of no) {
        const names = h.with.join(', ');
        hold(h.item, h.why, h.why === 'tied' ? 'its two ends cannot move apart: the walls there are joined' : `conflict: it cannot be true together with ${names}${h.why === 'confirmed' ? ' (confirmed)' : '; measure them again or take one back'}`, h.with);
      }
      for (const m of moves) attempt(m.ops, m.items);
    }
  });
  // a sill before the height over it
  const order = (c: Check) => (c.target.what === 'opening.height' ? 1 : 0);
  if (doc) for (const c of live().filter((c) => !long(c)).sort((a, b) => order(a) - order(b))) {
    const x = compare(now(), found).find((k) => placeKey(k.target) === placeKey(c.target));
    if (x && x.verdict !== 'confirms') attempt([opFor(now(), c)], [c]);
  }

  const end = new Map((p.ops.length ? compare(now(), found) : all).map((c) => [placeKey(c.target), c] as const));
  const agrees = (c: Check) => end.get(placeKey(c.target))?.verdict === 'confirms';
  p.settles = live().filter((c) => c.verdict !== 'confirms');
  for (const c of live()) if (c.verdict === 'confirms') p.skipped.push({ check: c, code: 'agrees', why: 'model already agrees' });
  p.drift = { off: live().filter((c) => !agrees(c)).map((c) => c.target.id), slanted: p.ops.length ? turned(raw, now()) : [] };
  // a person's reading (manual or laser, not a photo) settles the quantity: confirmed (#362), applied or already agreeing
  const marks = now();
  for (const c of live()) {
    const q = QUANTITY_OF[c.target.what];
    if (!q || c.measurement.source === 'photo' || !agrees(c) || markFor(raw, c.target) === 'confirmed') continue;
    const loose = (c.span?.needs ?? []).filter((w) => !findMarked(marks, w)?.confirmed.has('thickness'));
    if (loose.length) p.unmarked.push({ check: c, walls: loose }); else p.confirm.push({ id: c.target.id, quantity: q, check: c });
  }
  return p;
}
/** Walls that point another way than before (more than a few millimetres over their length). */
function turned(before: any, after: any): string[] {
  return (before.floors as any[] ?? []).flatMap((_f, fi) => {
    const b = wallLines(before, fi), a = wallLines(after, fi);
    return b.filter((w, i) => a[i] && Math.abs(w.u[0] * a[i]!.u[1] - w.u[1] * a[i]!.u[0]) * a[i]!.len > 0.004).map((w) => w.name);
  });
}
/** Runs the ops on the document (in memory; the caller saves), then marks `confirm` confirmed (#362). Throws OpError
 *  on the first op that fails, and when an op would change a quantity already confirmed (the guard of every edit). */
export function applyOps(doc: HouseDocument, ops: MeasureOp[], confirm: { id: string; quantity: string; check?: Check }[] = []) {
  const guard = certaintyGuard(doc);
  runOps(doc, ops);
  try { guard.finish(doc); } catch (e) { if (e instanceof CertaintyError) throw new OpError(e.message); throw e; }
  // a target's positional id still names it (the ops keep wall and opening order); group by element
  const by = new Map<string, string[]>();
  for (const c of confirm.filter((c) => !endsElsewhere(doc.raw(), c))) (by.get(c.id) ?? by.set(c.id, []).get(c.id)!).push(c.quantity);
  for (const [id, quantities] of by) certaintyCommand(doc, { op: 'confirm', id, quantities });
}
/** A measured wall that another wall's move left at another length is not marked: that would lock a wrong value. */
function endsElsewhere(raw: any, c: { quantity: string; check?: Check }): boolean {
  if (c.quantity !== 'length' || c.check?.target.what !== 'wall.length') return false;
  const t = buildTargets(raw).find((x) => placeKey(x) === placeKey(c.check!.target)), now = t && spanNow(raw, t, c.check.measurement.span);
  return !now || verdictOf(now.value, c.check.measured) !== 'confirms';
}
function runOps(doc: HouseDocument, ops: MeasureOp[]) {
  for (const o of ops) {
    const raw = doc.raw();
    if (o.op === 'wall.move-end') moveWallEnd(doc, parseWallRef(raw, o.wall as string), o.end as 'from' | 'to', o.at as P2);
    else if (o.op === 'wall.move') moveWall(doc, parseWallRef(raw, o.wall as string), o.by as P2);
    else if (o.op === 'group.move') moveGroup(doc, o.refs, o.by as P2);
    else if (o.op === 'opening.set') { const { op: _o, opening, ...f } = o; setOpening(doc, parseOpeningRef(raw, opening as string), f as any); }
    else if (o.op === 'floor.set') {
      const fi = (raw.floors as any[]).findIndex((f) => String(f.id) === o.floor);
      if (fi < 0) throw new OpError(`there is no floor '${o.floor}'`);
      const follow = watchCeilings(doc);   // #775
      doc.set(['floors', fi, 'height'], o.height);
      follow();
    } else throw new OpError(`unknown measure op ${o.op}`);
  }
}

/** Takes back every reading of a target, under each name it was logged by. */
export function dropEntries(raw: any, s: Session, t: Ranked, now = new Date()): Entry[] {
  return dropReadings(findReadings(raw, s).groups.find((g) => placeKey(g) === placeKey(t))?.ms ?? [], now);
}
/** Takes back these readings: by time where the name alone may be another thing's too. */
export function dropReadings(ms: Measurement[], now = new Date()): Entry[] {
  const out = new Map(ms.map((m): [string, Entry] => { const of = m.place || positional(m.target) ? m.taken_at : undefined; return [`${m.target}|${of}`, { k: 'drop', target: m.target, what: m.what, ...(of ? { of } : {}), at: now.toISOString() }]; }));
  return [...out.values()];
}

/** The log entries of an apply. `raw`: the house after it. What was applied; and for each entry that would no longer find
 *  its thing there, where the thing is now. */
export function appliedEntries(raw: any, p: Plan, s: Session, now = new Date()): Entry[] {
  const at = now.toISOString(), find = finder(raw), out: Entry[] = [];
  for (const { target: t } of p.settles) out.push({ k: 'applied', target: t.id, at, ...(t.place ? { place: placeOf(raw, t.at) } : {}) });
  const follow = (e: { target: string; what: What; place?: Place }, of: string, was: At) => {
    if (!e.place) return;
    const known = placesOf(s, e, of), got = find(e.target, e.what, known), place = placeOf(raw, was);
    // an id it has got since is kept too: it holds when the thing is moved by hand
    if (typeof got === 'string' || atKey(got) !== atKey(was) || (place.id && !known.some((x) => x.id === place.id))) out.push({ k: 'moved', target: e.target, what: e.what, of, place, at });
  };
  for (const g of p.found.groups) for (const m of g.ms) follow(m, m.taken_at, g.at);
  for (const x of p.found.skipped) follow(x.entry, x.entry.at, x.at);
  return out;
}
