// The property line (#384): parcel.set, parcel.corner.add/set/delete, parcel.side.set and parcel.delete edit
// `site.parcel` (outline, setbacks, count_eaves). Side i runs from corner i to corner i+1, numbered from 0 as in
// the file. Every op goes through the usual batch, so confirmed quantities are guarded (certainty.ts) and
// YAML comments stay. No distance is assumed: a new line has no setback.
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { distPointSeg, outlineProblem } from '../../geom/setbacks.ts';
import type { P2, Parcel } from '../spec.ts';

export type ParcelCommand = { op: 'parcel.set' | 'parcel.corner.add' | 'parcel.corner.set' | 'parcel.corner.delete' | 'parcel.side.set' | 'parcel.delete'; [field: string]: unknown };
type Len = (v: unknown, field: string) => number;

/** For COMMANDS in src/app/commands.ts (edit --help). */
export const PARCEL_COMMANDS = [
  { op: 'parcel.set', fields: ['outline', 'setback', 'count_eaves'], summary: 'draw or change the property line (site.parcel): outline [[x, y], ...], setback (distance buildings keep from every side that has none of its own; 0 or null: none, the local rules decide), count_eaves (roof overhang counts as building)', example: '{"op":"parcel.set","outline":[[0,0],[30,0],[30,20],[0,20]]}' },
  { op: 'parcel.corner.add', fields: ['side', 'at'], summary: 'add a corner on a side of the property line (side i runs from corner i to i+1); both halves keep its setback', example: '{"op":"parcel.corner.add","side":0,"at":[15,0]}' },
  { op: 'parcel.corner.set', fields: ['corner', 'at'], summary: 'move a corner of the property line', example: '{"op":"parcel.corner.set","corner":1,"at":[31,0]}' },
  { op: 'parcel.corner.delete', fields: ['corner'], summary: 'remove a corner (at least 3 stay); the two sides become one with the larger of their setbacks', example: '{"op":"parcel.corner.delete","corner":1}' },
  { op: 'parcel.side.set', fields: ['side', 'length', 'setback'], summary: 'a side of the property line: length (moves its end corner along the side), setback of its own (null: the common one)', example: '{"op":"parcel.side.set","side":2,"length":25.4,"setback":6}' },
  { op: 'parcel.delete', fields: [], summary: 'remove the property line and its setbacks', example: '{"op":"parcel.delete"}' },
];

const AT = ['site', 'parcel'];
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
type Setbacks = Parcel['setbacks'];

function point(v: unknown, len: Len, field: string): P2 {
  if (!Array.isArray(v) || v.length !== 2) throw new OpError(`${field} is [x, y]`, field);
  return [r3(len(v[0], field)), r3(len(v[1], field))];
}
function distance(v: unknown, len: Len, field: string): number {
  const d = len(v, field);
  if (!(d >= 0)) throw new OpError(`${field} is 0 or more`, field);
  return r3(d);
}
function check(outline: P2[], field: string) {
  const why = outlineProblem(outline);
  if (why) throw new OpError(`the property line ${why}`, field);
  // a corner on a side it does not end: the line doubles back on itself
  const n = outline.length;
  if (outline.some((p, i) => outline.some((a, j) => j !== i && j !== (i - 1 + n) % n && distPointSeg(p, a, outline[(j + 1) % n]!) < 1e-3)))
    throw new OpError('the property line touches itself', field);
}

/** The line as it is, read through the file's own rules. */
function current(doc: HouseDocument): Parcel {
  const parcel = doc.house().site.parcel;
  if (!parcel) throw new OpError('the house has no property line yet; draw one with parcel.set and an outline', 'op');
  return parcel;
}

function index(v: unknown, n: number, field: string): number {
  if (!Number.isInteger(v) || (v as number) < 0 || (v as number) >= n) throw new OpError(`${field} is a number from 0 to ${n - 1}`, field);
  return v as number;
}

/** Writes the setbacks the short way, changing only what differs so comments stay. */
function writeSetbacks(doc: HouseDocument, next: Setbacks) {
  const at = [...AT, 'setbacks'], raw: any = doc.get(at);
  const edges = Object.fromEntries(Object.entries(next.edges).sort((a, b) => Number(a[0]) - Number(b[0])));
  const has = Object.keys(edges).length > 0;
  if (!next.default && !has && !next.count_eaves) { if (raw !== undefined) doc.remove(at); return; }
  if (!has && !next.count_eaves && (raw === undefined || raw === null || typeof raw !== 'object')) return doc.set(at, next.default);
  const whole = { ...(next.default ? { default: next.default } : {}), ...(has ? { edges } : {}), ...(next.count_eaves ? { count_eaves: true } : {}) };
  if (raw === undefined || raw === null || typeof raw !== 'object') return doc.set(at, whole);
  for (const k of ['default', 'edges', 'count_eaves'] as const) {
    const value = (whole as Record<string, unknown>)[k];
    if (value === undefined) { if (raw[k] !== undefined) doc.remove([...at, k]); }
    else if (JSON.stringify(raw[k]) !== JSON.stringify(value)) doc.set([...at, k], value);
  }
}

/** A changed corner count makes the stored copy of an imported outline meaningless. */
function forgetImport(doc: HouseDocument) {
  if ((doc.get(AT) as any)?.imported !== undefined) doc.remove([...AT, 'imported']);
}

export function parcelCommand(doc: HouseDocument, c: ParcelCommand, len: Len) {
  if (c.op === 'parcel.set') {
    const had = doc.house().site.parcel;
    if (c.outline === undefined && c.setback === undefined && c.count_eaves === undefined) throw new OpError('give outline, setback or count_eaves', 'outline');
    if (!had && c.outline === undefined) throw new OpError('the house has no property line yet; give an outline', 'outline');
    if (c.count_eaves !== undefined && typeof c.count_eaves !== 'boolean') throw new OpError('count_eaves is true or false', 'count_eaves');
    const setbacks: Setbacks = { default: had?.setbacks.default ?? 0, edges: { ...had?.setbacks.edges }, ...(had?.setbacks.count_eaves ? { count_eaves: true } : {}) };
    if (c.outline !== undefined) {
      if (!Array.isArray(c.outline)) throw new OpError('outline is a list of [x, y] corners', 'outline');
      const outline = c.outline.map((p) => point(p, len, 'outline'));
      check(outline, 'outline');
      if (had && had.outline.length !== outline.length) { setbacks.edges = {}; forgetImport(doc); }
      doc.set([...AT, 'outline'], outline);
    }
    if (c.setback !== undefined) setbacks.default = c.setback === null ? 0 : distance(c.setback, len, 'setback');
    if (c.count_eaves !== undefined) setbacks.count_eaves = c.count_eaves as boolean;
    writeSetbacks(doc, setbacks);
    return { corners: doc.house().site.parcel!.outline.length, added: !had };
  }
  if (c.op === 'parcel.delete') {
    current(doc);
    doc.remove(AT);
    return { removed: true };
  }
  const parcel = current(doc), outline = parcel.outline.map((p) => [p[0], p[1]] as P2), n = outline.length;
  const setbacks: Setbacks = { ...parcel.setbacks, edges: { ...parcel.setbacks.edges } };
  if (c.op === 'parcel.corner.set') {
    const i = index(c.corner, n, 'corner');
    outline[i] = point(c.at, len, 'at');
    check(outline, 'at');
    doc.set([...AT, 'outline', i], outline[i]);
    return { corner: i };
  }
  if (c.op === 'parcel.corner.add') {
    const side = index(c.side, n, 'side'), at = point(c.at, len, 'at');
    outline.splice(side + 1, 0, at);
    check(outline, 'at');
    const edges: Record<number, number> = {};
    for (const [k, v] of Object.entries(setbacks.edges)) {
      const i = Number(k);
      edges[i > side ? i + 1 : i] = v;
      if (i === side) edges[i + 1] = v;
    }
    forgetImport(doc);
    doc.insert([...AT, 'outline'], side + 1, at);
    writeSetbacks(doc, { ...setbacks, edges });
    return { corner: side + 1, corners: n + 1 };
  }
  if (c.op === 'parcel.corner.delete') {
    const i = index(c.corner, n, 'corner');
    if (n <= 3) throw new OpError('a property line keeps at least 3 corners; remove it with parcel.delete', 'corner');
    outline.splice(i, 1);
    check(outline, 'corner');
    const before = (i - 1 + n) % n, moved = (k: number) => (k < i ? k : k - 1);
    const edges: Record<number, number> = {};
    for (const [k, v] of Object.entries(setbacks.edges)) if (Number(k) !== i && Number(k) !== before) edges[moved(Number(k))] = v;
    const merged = Math.max(setbacks.edges[before] ?? setbacks.default, setbacks.edges[i] ?? setbacks.default);
    if (merged !== setbacks.default) edges[moved(before)] = merged;
    forgetImport(doc);
    doc.remove([...AT, 'outline', i]);
    writeSetbacks(doc, { ...setbacks, edges });
    return { removed: i, corners: n - 1 };
  }
  const side = index(c.side, n, 'side');
  if (c.length === undefined && c.setback === undefined) throw new OpError('give length or setback', 'length');
  if (c.length !== undefined) {
    const want = len(c.length, 'length');
    if (!(want > 0)) throw new OpError('length is more than 0', 'length');
    const a = outline[side]!, end = (side + 1) % n, b = outline[end]!, was = Math.hypot(b[0] - a[0], b[1] - a[1]);
    outline[end] = [r3(a[0] + ((b[0] - a[0]) / was) * want), r3(a[1] + ((b[1] - a[1]) / was) * want)];
    check(outline, 'length');
    doc.set([...AT, 'outline', end], outline[end]);
  }
  if (c.setback !== undefined) {
    if (c.setback === null) delete setbacks.edges[side];
    else setbacks.edges[side] = distance(c.setback, len, 'setback');
    writeSetbacks(doc, setbacks);
  }
  return { side };
}
