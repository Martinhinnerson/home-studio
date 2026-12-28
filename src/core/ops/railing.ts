// Railings of their own as commands (#762): railing.add, railing.set, railing.delete, railing.split, railing.join,
// railing.point and railing.free. A railing is a line feature in site.features (`type: railing`), drawn and edited
// like a fence; `level` holds it at a floor, `on` stands it on a deck or terrace. railing.free turns the railing a deck,
// terrace or balcony has as a property into railings of their own at the same place and height, so the owner can drag
// their points; the attached form is taken off in the same step. A railing is named as a feature is (its uid, its
// name, "site.features[i]" or an alias); railing.free's `from` is a deck's or terrace's feature name or a balcony
// ("upper.balconies[0]").
import type { HouseDocument } from '../document.ts';
import { HouseError } from '../normalize.ts';
import type { House, P2, SiteFeature } from '../spec.ts';
import { OpError, floorIndex } from '../edit-ops.ts';
import { railingDefaults, RAILING_STYLES } from '../site-features.ts';
import { toSite } from '../frame.ts';
import { railingRuns } from '../../geom/site-features.ts';
import { stairNamed } from '../normalize.ts';
import { fractionOn, stairRailStops } from '../../geom/stair-railing.ts';
import { railLine } from '../../geom/stairwell.ts';
import { addFeature, deleteFeature, featureIndex, setFeature, FEATURE_FIELDS, type GardenCommand, type GardenTarget } from './garden.ts';

type Aliases = Map<string, { kind: string } & Record<string, any>>;
type Len = (v: unknown, field: string, signed?: boolean) => number;

/** The keys a railing takes (railing.add; railing.set all but id). */
export const RAILING_FIELDS = ['name', 'id', 'points', 'closed', 'height', 'style', 'material', 'spacing', 'handrail', 'on', 'level', 'z', 'radius', 'width', 'stair', 'side', 'from', 'to'];
const STYLE_LIST = RAILING_STYLES.join('|');

export const RAILING_COMMANDS = [
  { op: 'railing.add', fields: [...RAILING_FIELDS, 'as'], summary: `add a railing of its own (site.features, type railing, #762): points (its line, at least 2 [x, y]), closed, height (1.0), style (${STYLE_LIST}; default bars; rail: posts and a handrail), material (by style: steel, glass, timber, fence), spacing (the most between posts: 2.0, panel 1.8, rail 1.5), handrail (true: a round rail on top), on (the deck or terrace it stands on: its base is that top, plus z), level (a floor id: from that floor's level, plus z), z. Or on a stair (#764): stair (its id or "ground.stairs[0]"), side (left|right, as you walk up), from and to (where it starts and ends along that side, fractions 0 to 1): no points; it follows the flight and its landings, height (0.9) over the treads. Alias names it`, example: '{"op":"railing.add","points":[[2,1],[6,1],[6,4]],"style":"glass","on":"Deck","as":"r"}' },
  { op: 'railing.set', fields: ['railing', ...RAILING_FIELDS.filter((k) => k !== 'id')], summary: 'change a railing (its uid, name, "site.features[i]" or an alias): any key of railing.add; null removes a key (back to the default)', example: '{"op":"railing.set","railing":"Deck railing","style":"bars","height":1.1}' },
  { op: 'railing.delete', fields: ['railing'], summary: 'delete a railing', example: '{"op":"railing.delete","railing":"Deck railing"}' },
  { op: 'railing.split', fields: ['railing', 'point', 'at', 'as'], summary: 'split a railing in two at one of its points (point: its index, not an end) or at a place on it (at: [x, y], put on its line): the first part keeps its id, the second is a new railing with the same keys (alias: the new one). A closed railing opens there instead', example: '{"op":"railing.split","railing":"Deck railing","point":2}' },
  { op: 'railing.cut', fields: ['railing', 'segment', 'as'], summary: 'take one segment (from point k to k + 1) out of a railing: an open railing becomes two (or shorter, at an end; its only segment deletes it), a closed one opens there', example: '{"op":"railing.cut","railing":"Deck railing","segment":1}' },
  { op: 'railing.join', fields: ['railing', 'with'], summary: 'join two open railings whose ends meet (within 2 cm) into the first; the second is deleted. Both ends meeting closes it', example: '{"op":"railing.join","railing":"Deck railing","with":"Deck railing 2"}' },
  { op: 'railing.point', fields: ['railing', 'point', 'to', 'remove', 'after', 'at'], summary: 'move a railing\'s point (point: index, to: [x, y]), remove one (point, remove: true; at least 2 stay) or add one (after: index, at: [x, y])', example: '{"op":"railing.point","railing":"Deck railing","point":0,"to":[2,0.5]}' },
  { op: 'railing.free', fields: ['from', 'split', 'as'], summary: 'make the railing a deck, terrace, balcony, stair or void has as a property editable (#762, #764): railings of their own at the same place, height, style and material (a deck\'s stand on it, `on`; a balcony\'s and a void\'s are held at its floor; a stair\'s follow its flight, `stair` and `side`, one per side, keeping a railing component), and the property is taken off (a stair\'s railing goes to none, a void\'s guard to false), in one step. from is the deck\'s or terrace\'s feature (uid, name or "site.features[i]"), a balcony ("upper.balconies[0]"), a stair (its id or "ground.stairs[0]") or a void ("upper.voids[0]"); "all": every deck, terrace, balcony and stair that has a railing. split: true gives a deck or terrace one railing per side (corner to corner), so each can have a style of its own. Alias: the first new railing', example: '{"op":"railing.free","from":"Deck"}' },
];
export const RAILING_OPS = RAILING_COMMANDS.map((c) => c.op);

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
const featuresOf = (doc: HouseDocument): any[] => (Array.isArray(doc.raw()?.site?.features) ? doc.raw().site.features : []);
function read(doc: HouseDocument, field?: string): House {
  try { return doc.house(); } catch (e) { if (e instanceof HouseError || e instanceof Error) return fail(e.message, field); throw e; }
}

/** The railing a command names (refuses another kind of feature). */
function railingIndex(doc: HouseDocument, v: unknown, aliases: Aliases, field = 'railing'): number {
  const i = featureIndex(doc, v, aliases as any, field);
  const e = featuresOf(doc)[i];
  if (e?.type !== 'railing') fail(`${String(v)} is a ${e?.type ?? 'feature'}, not a railing${e?.railing ? ` (railing.free {from: ${JSON.stringify(v)}} makes its railing one of its own)` : ''}`, field);
  return i;
}

const pt = (v: unknown, field: string, len: Len): P2 => {
  if (!Array.isArray(v) || v.length !== 2) return fail(`${field} is [x, y] in metres`, field);
  return [r3(len(v[0], field, true)), r3(len(v[1], field, true))];
};

/** The closest place on the line to p: the segment it lies on (from point k) and the foot. */
function footOn(pts: P2[], closed: boolean, p: P2): { k: number; foot: P2; d: number } {
  let best = { k: 0, foot: pts[0]!, d: Infinity };
  const n = closed ? pts.length : pts.length - 1;
  for (let k = 0; k < n; k++) {
    const a = pts[k]!, b = pts[(k + 1) % pts.length]!, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    const foot: P2 = [r3(a[0] + dx * t), r3(a[1] + dy * t)], d = Math.hypot(foot[0] - p[0], foot[1] - p[1]);
    if (d < best.d) best = { k, foot, d };
  }
  return best;
}

/** A railing on a stair (#764): the stair's whole railing line on its side, in site coordinates (from..to are
 *  fractions of it). */
function stairLine(h: House, f: SiteFeature): P2[] {
  const hit = stairNamed(h.floors, f.stair!);
  if (!hit) return fail(`${f.uid} follows a stair '${f.stair}' that is not there`, 'railing');
  return stairRailStops(hit.st, hit.fl.height, f.side ?? 'right').map((q) => toSite(hit.fl.frame, q));
}
const MIN_PART = 0.01;
/** Where p falls on a bound railing's stair line (a fraction), within its from..to (or why not). */
function along(h: House, f: SiteFeature, p: P2, field: string): number {
  const on = fractionOn(stairLine(h, f), p);
  if (on.d > 0.5) fail(`${field} is ${r3(on.d)} m from the stair's railing line: give a place on it`, field);
  return Math.round(on.t * 10000) / 10000;
}

/** A new railing entry after `i` with these keys, a unique id when the old one had one. */
function insertAfter(doc: HouseDocument, i: number, entry: Record<string, unknown>): number {
  doc.insert(['site', 'features'], i + 1, entry);
  return i + 1;
}

function uniqueId(doc: HouseDocument, base: string): string {
  const taken = new Set(featuresOf(doc).map((e) => (isObj(e) ? e.id : undefined)).filter(Boolean));
  for (let k = 2; ; k++) if (!taken.has(`${base}-${k}`)) return `${base}-${k}`;
}

/** Two railings on the same stair from one: from..t and t..to (#764). */
function splitBound(doc: HouseDocument, i: number, t: number, op: string, field: string) {
  const h = read(doc), f = h.site.features![i], raw = featuresOf(doc)[i];
  if (t <= f.from! + MIN_PART || t >= f.to! - MIN_PART) fail(`that is at an end of the railing: split it between its ends`, field);
  const entry: Record<string, unknown> = { ...JSON.parse(JSON.stringify(raw)), from: t };
  if (entry.id !== undefined) entry.id = uniqueId(doc, String(entry.id));
  doc.set(['site', 'features', i, 'to'], t);
  const j = insertAfter(doc, i, entry);
  const g = read(doc, field).site.features!;
  return { change: { op, id: g[i].uid, src: g[i].src, new: g[j].uid, new_src: g[j].src }, target: { kind: 'feature', i: j } as GardenTarget };
}

function split(doc: HouseDocument, i: number, c: GardenCommand, len: Len) {
  const h = read(doc), f = h.site.features![i], raw = featuresOf(doc)[i];
  if (f.stair) {
    if (c.at !== undefined) return splitBound(doc, i, along(h, f, pt(c.at, 'at', len), 'at'), 'railing.split', 'at');
    const k = c.point;
    if (typeof k !== 'number' || !Number.isInteger(k) || k <= 0 || k >= f.points.length - 1) return fail(`give point (1 to ${f.points.length - 2}, not an end) or at ([x, y] on the railing)`, 'point');
    return splitBound(doc, i, along(h, f, f.points[k]!, 'point'), 'railing.split', 'point');
  }
  let pts = f.points.map((p) => [p[0], p[1]] as P2), k: number;
  if (c.at !== undefined) {
    const p = pt(c.at, 'at', len), on = footOn(pts, f.closed, p);
    if (on.d > 0.5) fail(`at is ${r3(on.d)} m from the railing: give a place on it`, 'at');
    const same = pts.findIndex((q) => Math.hypot(q[0] - on.foot[0], q[1] - on.foot[1]) < 1e-3);
    if (same >= 0) k = same;
    else { pts.splice(on.k + 1, 0, on.foot); k = on.k + 1; }
  } else {
    if (typeof c.point !== 'number' || !Number.isInteger(c.point)) return fail('give point (the index of a point to split at) or at ([x, y] on the railing)', 'point');
    k = c.point;
    if (k < 0 || k >= pts.length) fail(`point is 0 to ${pts.length - 1}`, 'point');
  }
  if (f.closed) {
    // a closed railing opens at that point: it starts and ends there
    const open = [...pts.slice(k), ...pts.slice(0, k), pts[k]!];
    doc.set(['site', 'features', i, 'points'], open);
    if (raw.closed !== undefined) doc.remove(['site', 'features', i, 'closed']);
    const g = read(doc, 'point').site.features![i];
    return { change: { op: 'railing.split', id: g.uid, src: g.src, opened: true, points: g.points.length }, target: { kind: 'feature', i } as GardenTarget };
  }
  if (k <= 0 || k >= pts.length - 1) fail(`point ${k} is an end of the railing: split at a point between its ends (1 to ${pts.length - 2})`, 'point');
  const first = pts.slice(0, k + 1), second = pts.slice(k);
  const entry: Record<string, unknown> = { ...JSON.parse(JSON.stringify(raw)), points: second };
  if (entry.id !== undefined) entry.id = uniqueId(doc, String(entry.id));
  doc.set(['site', 'features', i, 'points'], first);
  const j = insertAfter(doc, i, entry);
  const g = read(doc, 'point').site.features!;
  return { change: { op: 'railing.split', id: g[i].uid, src: g[i].src, new: g[j].uid, new_src: g[j].src }, target: { kind: 'feature', i: j } as GardenTarget };
}

function cut(doc: HouseDocument, i: number, c: GardenCommand) {
  const h = read(doc), f = h.site.features![i], raw = featuresOf(doc)[i], pts = f.points.map((p) => [p[0], p[1]] as P2);
  const n = f.closed ? pts.length : pts.length - 1, k = c.segment;
  if (typeof k !== 'number' || !Number.isInteger(k) || k < 0 || k >= n) return fail(`segment is 0 to ${n - 1} (from point k to k + 1)`, 'segment');
  const path = ['site', 'features', i];
  if (f.stair) {
    // on a stair (#764): the stretch between the segment's points goes; what is left on either side stays
    const a = k === 0 ? f.from! : along(h, f, pts[k]!, 'segment'), b = k + 1 === pts.length - 1 ? f.to! : along(h, f, pts[k + 1]!, 'segment');
    const first = a - f.from! >= MIN_PART, second = f.to! - b >= MIN_PART;
    if (!first && !second) return { change: { ...deleteFeature(doc, i), op: 'railing.cut', deleted: true }, removed: i };
    if (first && second) {
      const entry: Record<string, unknown> = { ...JSON.parse(JSON.stringify(raw)), from: b };
      if (entry.id !== undefined) entry.id = uniqueId(doc, String(entry.id));
      doc.set([...path, 'to'], a);
      const j = insertAfter(doc, i, entry);
      const g = read(doc, 'segment').site.features!;
      return { change: { op: 'railing.cut', id: g[i].uid, src: g[i].src, new: g[j].uid, new_src: g[j].src }, target: { kind: 'feature', i: j } as GardenTarget };
    }
    if (first) doc.set([...path, 'to'], a); else doc.set([...path, 'from'], b);
    const g = read(doc, 'segment').site.features![i];
    return { change: { op: 'railing.cut', id: g.uid, src: g.src, points: g.points.length }, target: { kind: 'feature', i } as GardenTarget };
  }
  if (f.closed) {
    doc.set([...path, 'points'], [...pts.slice(k + 1), ...pts.slice(0, k + 1)]);
    if (raw.closed !== undefined) doc.remove([...path, 'closed']);
    const g = read(doc, 'segment').site.features![i];
    return { change: { op: 'railing.cut', id: g.uid, src: g.src, opened: true }, target: { kind: 'feature', i } as GardenTarget };
  }
  const first = pts.slice(0, k + 1), second = pts.slice(k + 1);
  if (first.length < 2 && second.length < 2) return { change: { ...deleteFeature(doc, i), op: 'railing.cut', deleted: true }, removed: i };
  if (first.length < 2 || second.length < 2) {
    doc.set([...path, 'points'], first.length < 2 ? second : first);
    const g = read(doc, 'segment').site.features![i];
    return { change: { op: 'railing.cut', id: g.uid, src: g.src, points: g.points.length }, target: { kind: 'feature', i } as GardenTarget };
  }
  const entry: Record<string, unknown> = { ...JSON.parse(JSON.stringify(raw)), points: second };
  if (entry.id !== undefined) entry.id = uniqueId(doc, String(entry.id));
  doc.set([...path, 'points'], first);
  const j = insertAfter(doc, i, entry);
  const g = read(doc, 'segment').site.features!;
  return { change: { op: 'railing.cut', id: g[i].uid, src: g[i].src, new: g[j].uid, new_src: g[j].src }, target: { kind: 'feature', i: j } as GardenTarget };
}

function join(doc: HouseDocument, i: number, j: number) {
  if (i === j) fail('a railing cannot be joined to itself', 'with');
  const h = read(doc), a = h.site.features![i], b = h.site.features![j];
  if (a.stair || b.stair) {
    // on a stair (#764): two stretches of the same side that meet become one
    const same = a.stair && b.stair && stairNamed(h.floors, a.stair)?.st === stairNamed(h.floors, b.stair)?.st && a.side === b.side;
    if (!same) fail('a railing on a stair joins only another on the same side of the same stair', 'with');
    const gap = Math.min(Math.abs(a.to! - b.from!), Math.abs(b.to! - a.from!));
    if (gap > 0.005) fail('their ends do not meet: move an end of one onto the other\'s (railing.point)', 'with');
    const from = Math.min(a.from!, b.from!), to = Math.max(a.to!, b.to!);
    const path = ['site', 'features', i], raw = featuresOf(doc)[i];
    if (from > 0) doc.set([...path, 'from'], from); else if (raw.from !== undefined) doc.remove([...path, 'from']);
    if (to < 1) doc.set([...path, 'to'], to); else if (raw.to !== undefined) doc.remove([...path, 'to']);
    doc.remove(['site', 'features', j]);
    const k = j < i ? i - 1 : i;
    const g = read(doc, 'with').site.features![k];
    return { change: { op: 'railing.join', id: g.uid, src: g.src, joined: b.uid, points: g.points.length }, target: { kind: 'feature', i: k } as GardenTarget, removed: j };
  }
  if (a.closed || b.closed) fail('a closed railing has no ends to join', a.closed ? 'railing' : 'with');
  const A = a.points.map((p) => [p[0], p[1]] as P2), B = b.points.map((p) => [p[0], p[1]] as P2);
  const near = (p: P2, q: P2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.02;
  let pts: P2[] | null = null;
  if (near(A.at(-1)!, B[0]!)) pts = [...A, ...B.slice(1)];
  else if (near(A.at(-1)!, B.at(-1)!)) pts = [...A, ...[...B].reverse().slice(1)];
  else if (near(A[0]!, B.at(-1)!)) pts = [...B, ...A.slice(1)];
  else if (near(A[0]!, B[0]!)) pts = [...[...B].reverse(), ...A.slice(1)];
  if (!pts) {
    const gap = Math.min(...[A[0]!, A.at(-1)!].flatMap((p) => [B[0]!, B.at(-1)!].map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))));
    return fail(`their ends are ${r3(gap)} m apart: move an end onto the other's first (railing.point)`, 'with');
  }
  let closed = false;
  if (pts.length > 3 && near(pts[0]!, pts.at(-1)!)) { pts = pts.slice(0, -1); closed = true; }
  doc.set(['site', 'features', i, 'points'], pts);
  if (closed) doc.set(['site', 'features', i, 'closed'], true);
  doc.remove(['site', 'features', j]);
  const k = j < i ? i - 1 : i;
  const g = read(doc, 'with').site.features![k];
  return { change: { op: 'railing.join', id: g.uid, src: g.src, joined: b.uid, points: g.points.length, ...(closed ? { closed } : {}) }, target: { kind: 'feature', i: k } as GardenTarget, removed: j };
}

function point(doc: HouseDocument, i: number, c: GardenCommand, len: Len) {
  const h = read(doc), f = h.site.features![i], pts = f.points.map((p) => [p[0], p[1]] as P2);
  if (f.stair) {
    // on a stair (#764): its ends move along the flight (from, to); the points between are the stair's
    const last = pts.length - 1;
    if (c.after !== undefined || c.remove === true || (c.point !== 0 && c.point !== last)) fail(`a railing on a stair follows its flight: move its ends (point 0 or ${last}) along it`, 'point');
    if (c.to === undefined) fail('give to ([x, y]: the end moves to the nearest place on the stair\'s railing line)', 'to');
    const t = along(h, f, pt(c.to, 'to', len), 'to'), key = c.point === 0 ? 'from' : 'to';
    if (key === 'from' ? t > f.to! - MIN_PART : t < f.from! + MIN_PART) fail('an end cannot pass the other', 'to');
    const path = ['site', 'features', i, key];
    if (t === (key === 'from' ? 0 : 1)) { if (featuresOf(doc)[i][key] !== undefined) doc.remove(path); } else doc.set(path, t);
    const g = read(doc, 'to').site.features![i];
    return { change: { op: 'railing.point', id: g.uid, src: g.src, points: g.points.length, [key]: t }, target: { kind: 'feature', i } as GardenTarget };
  }
  const idx = (v: unknown, field: string, max: number): number => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > max) return fail(`${field} is a point's index, 0 to ${max}`, field);
    return v;
  };
  if (c.after !== undefined) {
    const k = idx(c.after, 'after', pts.length - 1);
    pts.splice(k + 1, 0, pt(c.at, 'at', len));
  } else {
    const k = idx(c.point, 'point', pts.length - 1);
    if (c.remove === true) {
      if (pts.length <= (f.closed ? 3 : 2)) fail(`a railing keeps at least ${f.closed ? 3 : 2} points`, 'remove');
      pts.splice(k, 1);
    } else if (c.to !== undefined) pts[k] = pt(c.to, 'to', len);
    else fail('give to ([x, y]: move the point there) or remove: true', 'to');
  }
  doc.set(['site', 'features', i, 'points'], pts);
  const g = read(doc, 'point').site.features![i];
  return { change: { op: 'railing.point', id: g.uid, src: g.src, points: g.points.length }, target: { kind: 'feature', i } as GardenTarget };
}

/** The look of an attached railing as a railing's own keys: style always, height and material when not the default. */
function lookOf(r: { style: string; height: number; material: string }): Record<string, unknown> {
  const out: Record<string, unknown> = { style: r.style };
  if (Math.abs(r.height - 1) > 1e-9) out.height = r3(r.height);
  if (r.material !== railingDefaults(r.style).material) out.material = r.material;
  if (r.style === 'rail') out.spacing = 2;     // the fence builder's spacing, as the attached railing had it
  return out;
}

/** The runs a balcony's railing stands on: its rect's three free sides as one line, in site coordinates. */
function balconyRun(rect: number[], against: string): P2[] {
  const [x0, y0, x1, y1] = rect as [number, number, number, number];
  // the corners counter-clockwise, starting after the edge on the wall
  const ring: Record<string, P2[]> = { s: [[x1, y0], [x1, y1], [x0, y1], [x0, y0]], e: [[x1, y1], [x0, y1], [x0, y0], [x1, y0]], n: [[x0, y1], [x0, y0], [x1, y0], [x1, y1]], w: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] };
  return ring[against] ?? ring.s!;
}

const BALCONY = /^([^.\s]+)\.balconies\[(\d+)\]$/;
const VOID = /^([^.\s]+)\.voids\[(\d+)\]$/;
const PLACE = /^([^.\s]+)\.stairs\[(\d+)\]$/;

/** A name no feature has yet: `base`, else `base 2`, `base 3` ... */
function freeName(doc: HouseDocument, base: string): string {
  const taken = new Set(featuresOf(doc).map((e) => (isObj(e) ? e.name : undefined)));
  if (!taken.has(base)) return base;
  for (let k = 2; ; k++) if (!taken.has(`${base} ${k}`)) return `${base} ${k}`;
}

/** railing.free on a stair (#764): one railing per side it has, bound to the flight (`stair`, `side`), with the
 *  stair's railing material (or its railing component, kept); the stair gets an id when it has none, and its own
 *  railing goes to none. */
function freeStair(doc: HouseDocument, h: House, fi: number, k: number, add: (e: Record<string, unknown>) => void): string {
  const raw = doc.raw(), e = raw.floors[fi].stairs[k], st = h.floors[fi]!.stairs[k]!;
  if (!st.railing || st.railing === 'none') return fail(`${st.src} has no railing to make editable`, 'from');
  // the railing mapping that gives it, when one does: the stair's own, or its stair component's
  const comp = isObj(e.component) ? null : typeof e.component === 'string' ? raw.components?.[e.component] : null;
  const mapping = isObj(e.railing) ? e.railing : e.railing === undefined && isObj(comp?.railing) ? comp.railing : null;
  const fromComp = e.railing === undefined && comp?.railing !== undefined;
  let id: string = typeof e.id === 'string' && e.id ? e.id : '';
  if (!id) {
    const taken = new Set(raw.floors.flatMap((f: any) => (Array.isArray(f?.stairs) ? f.stairs : []).map((x: any) => x?.id)).filter(Boolean));
    for (let n = 1; ; n++) if (!taken.has(`stair-${n}`)) { id = `stair-${n}`; break; }
    doc.set(['floors', fi, 'stairs', k, 'id'], id);
  }
  const look: Record<string, unknown> = {};
  if (mapping && typeof mapping.component === 'string') {
    look.component = mapping.component;
    for (const [key, v] of Object.entries(mapping)) if (key !== 'component' && key !== 'side' && v !== null && v !== undefined) look[key] = v;
    if (e.railing_material !== undefined) look.material = e.railing_material;
  } else {
    look.style = 'rail';
    const m = st.railing_material ?? 'steel';
    if (m !== 'steel') look.material = m;
  }
  const sides = st.railing === 'both' ? (['left', 'right'] as const) : [st.railing];
  for (const side of sides) add({ name: freeName(doc, `Stair railing${sides.length > 1 ? ` ${side}` : ''}`), stair: id, side, ...look });
  const path = ['floors', fi, 'stairs', k];
  if (fromComp) doc.set([...path, 'railing'], 'none'); else if (e.railing !== undefined) doc.remove([...path, 'railing']);
  if (e.railing_material !== undefined) doc.remove([...path, 'railing_material']);
  if (fromComp && comp?.railing_material !== undefined) doc.set([...path, 'railing_material'], null);
  return st.src;
}

/** railing.free on a void (#764): its guard as railings of their own held at its floor, flat, in the void
 *  balustrade's look (posts at most 1.1 m apart and a handrail: style rail); the guard goes to false. */
function freeVoid(doc: HouseDocument, h: House, fi: number, k: number, add: (e: Record<string, unknown>) => void): string {
  const fl = h.floors[fi]!, v = fl.voids?.[k], raw = doc.raw().floors[fi].voids?.[k];
  if (!v || !isObj(raw)) return fail(`there is no void ${fl.id}.voids[${k}]`, 'from');
  const w = fl.wells?.find((x) => x.src === v.src);
  if (!w?.rail.length) return fail(`${v.src} has no guard to make editable`, 'from');
  // the balustrade's pieces, chained where their ends meet
  const segs = w.rail.map((piece) => railLine(piece, w.rects));
  const runs: P2[][] = [];
  const near = (p: P2, q: P2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-3;
  for (const [x0, y0, x1, y1] of segs) {
    const a: P2 = [x0, y0], b: P2 = [x1, y1];
    const r = runs.find((run) => near(run.at(-1)!, a) || near(run.at(-1)!, b) || near(run[0]!, a) || near(run[0]!, b));
    if (!r) { runs.push([a, b]); continue; }
    if (near(r.at(-1)!, a)) r.push(b); else if (near(r.at(-1)!, b)) r.push(a); else if (near(r[0]!, b)) r.unshift(a); else r.unshift(b);
  }
  const guard = isObj(raw.guard) ? raw.guard : null;
  const look: Record<string, unknown> = { style: 'rail', spacing: 1.1, height: r3(w.height) };
  if (guard && typeof guard.component === 'string') look.component = guard.component;
  else if (w.material && w.material !== 'steel') look.material = w.material;
  runs.forEach((run, n) => {
    const loop = run.length > 3 && near(run[0]!, run.at(-1)!);
    const pts = (loop ? run.slice(0, -1) : run).map((p) => toSite(fl.frame, p)).map((p) => [r3(p[0]), r3(p[1])]);
    add({ name: freeName(doc, `${v.name || 'Void'} railing${runs.length > 1 ? ` ${n + 1}` : ''}`), points: pts, ...(loop ? { closed: true } : {}), ...look, level: fl.id });
  });
  doc.set(['floors', fi, 'voids', k, 'guard'], false);
  return v.src;
}

/** railing.free: the attached railing of a deck, terrace or balcony as railings of their own. */
function free(doc: HouseDocument, c: GardenCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: GardenTarget } {
  const h = read(doc);
  if (c.from === 'all') {
    // every deck, terrace and balcony with a railing as a property (a rebuild batch that does not know their ids)
    const froms = [...(h.site.features ?? []).filter((f) => (f.type === 'deck' || f.type === 'terrace') && f.railing).map((f) => f.uid),
      ...h.floors.flatMap((fl) => (fl.balconies ?? []).filter((b) => b.railing).map((b) => b.src)),
      ...h.floors.flatMap((fl) => fl.stairs.filter((st) => st.railing && st.railing !== 'none').map((st) => st.src))];
    if (!froms.length) fail('no deck, terrace, balcony or stair has a railing to make editable', 'from');
    const done = froms.map((from) => free(doc, { ...c, from }, aliases, len));
    return { change: { op: 'railing.free', from: froms, railings: done.flatMap((d) => d.change.railings as string[]) }, target: done[0]!.target };
  }
  const made: { i: number; uid: string }[] = [];
  const add = (entry: Record<string, unknown>) => {
    const { component, ...keys } = entry;
    const r = addFeature(doc, { op: 'railing.add', type: 'railing', ...keys } as GardenCommand, len);
    // a railing component the railing came with stays its own (#764)
    if (typeof component === 'string') doc.set(['site', 'features', r.target.i, 'component'], component);
    made.push({ i: r.target.i, uid: String((r.change as Record<string, unknown>).id) });
  };
  // a stair (its id or place) or a void (#764)
  const stairHit = typeof c.from === 'string' ? stairNamed(h.floors, c.from) : null;
  const voidHit = typeof c.from === 'string' ? VOID.exec(c.from) : null;
  if (stairHit || voidHit || (typeof c.from === 'string' && PLACE.test(c.from))) {
    let src: string;
    if (stairHit) {
      const fi = h.floors.indexOf(stairHit.fl);
      src = freeStair(doc, h, fi, stairHit.fl.stairs.indexOf(stairHit.st), add);
    } else if (voidHit) src = freeVoid(doc, h, floorIndex(doc.raw(), voidHit[1]!), Number(voidHit[2]), add);
    else return fail(`there is no stair ${String(c.from)}`, 'from');
    read(doc, 'from');
    return { change: { op: 'railing.free', from: src, railings: made.map((x) => x.uid) }, target: made[0] && ({ kind: 'feature', i: made[0].i } as GardenTarget) };
  }
  const m = typeof c.from === 'string' ? BALCONY.exec(c.from) : null;
  if (m || (typeof c.from === 'string' && c.from.startsWith('@') && aliases.get(c.from)?.kind === 'balcony')) {
    const raw = doc.raw();
    const t = m ? { fi: floorIndex(raw, m[1]!), k: Number(m[2]) } : (aliases.get(String(c.from)) as unknown as { fi: number; k: number });
    const fl = h.floors[t.fi]!, b = fl.balconies?.[t.k];
    if (!b) return fail(`there is no balcony ${String(c.from)}`, 'from');
    if (!b.railing) fail(`${b.src} has no railing to make editable`, 'from');
    const look = b.railing === true ? { style: 'glass', height: 1, material: 'glass' } : b.railing;
    const pts = balconyRun(b.rect, b.against).map((p) => toSite(fl.frame, p)).map((p) => [r3(p[0]), r3(p[1])]);
    add({ name: `${b.name || 'Balcony'} railing`, points: pts, ...lookOf(look as any), level: fl.id, z: -0.02 });
    doc.set(['floors', t.fi, 'balconies', t.k, 'railing'], false);
    read(doc, 'from');
    return { change: { op: 'railing.free', from: b.src, railings: made.map((x) => x.uid) }, target: made[0] && ({ kind: 'feature', i: made[0].i } as GardenTarget) };
  }
  const i = featureIndex(doc, c.from, aliases as any, 'from');
  const f: SiteFeature = h.site.features![i]!;
  if (f.type !== 'deck' && f.type !== 'terrace') fail(`${f.uid} is a ${f.type}: railing.free takes a deck, a terrace, a balcony ("upper.balconies[0]"), a stair ("ground.stairs[0]" or its id) or a void ("upper.voids[0]")`, 'from');
  if (!f.railing) fail(`${f.uid} has no railing to make editable`, 'from');
  if (c.split !== undefined && typeof c.split !== 'boolean') fail('split must be true or false', 'split');
  // split (#847): each run cut at the deck's corners, so every side is a railing by itself
  const runs = c.split ? railingRuns(h, f).flatMap((run) => run.slice(1).map((q, k) => [run[k]!, q])) : railingRuns(h, f);
  // the deck keeps its uid from now on, so the railings' `on` stays right when it is renamed
  const raw = featuresOf(doc)[i];
  if (raw.id === undefined || raw.id === null || raw.id === '') doc.set(['site', 'features', i, 'id'], f.uid);
  const look = lookOf(f.railing!);
  runs.forEach((run, k) => {
    const loop = run.length > 3 && Math.hypot(run[0]![0] - run.at(-1)![0], run[0]![1] - run.at(-1)![1]) < 1e-6;
    const pts = (loop ? run.slice(0, -1) : run).map((p) => [r3(p[0]), r3(p[1])]);
    add({ name: `${f.name} railing${runs.length > 1 ? ` ${k + 1}` : ''}`, points: pts, ...(loop ? { closed: true } : {}), ...look, on: f.uid });
  });
  doc.remove(['site', 'features', i, 'railing']);
  read(doc, 'from');
  return { change: { op: 'railing.free', from: f.uid, railings: made.map((x) => x.uid) }, target: made[0] && ({ kind: 'feature', i: made[0].i } as GardenTarget) };
}

/** Run one railing command: the change to report, the target for an alias, and the index of a railing it removed. */
export function railingCommand(doc: HouseDocument, c: GardenCommand, aliases: Aliases, len: Len): { change: Record<string, unknown>; target?: GardenTarget; removed?: number } {
  const keys = (fields: string[]) => Object.fromEntries(Object.entries(c).filter(([k]) => fields.includes(k)));
  switch (c.op) {
    case 'railing.add': {
      if (c.style !== undefined && c.style !== null && !(RAILING_STYLES as readonly string[]).includes(String(c.style))) fail(`style is one of ${RAILING_STYLES.join(', ')}`, 'style');
      const r = addFeature(doc, { op: 'feature.add', type: 'railing', ...keys(RAILING_FIELDS) } as GardenCommand, len);
      return { change: { ...r.change, op: 'railing.add' }, target: r.target };
    }
    case 'railing.set': {
      const i = railingIndex(doc, c.railing, aliases);
      const r = setFeature(doc, i, { op: 'feature.set', ...keys(RAILING_FIELDS.filter((k) => k !== 'id' && FEATURE_FIELDS.includes(k))) } as GardenCommand, len);
      return { change: { ...r.change, op: 'railing.set' }, target: r.target };
    }
    case 'railing.delete': {
      const i = railingIndex(doc, c.railing, aliases);
      return { change: { ...deleteFeature(doc, i), op: 'railing.delete' }, removed: i };
    }
    case 'railing.split': return split(doc, railingIndex(doc, c.railing, aliases), c, len);
    case 'railing.cut': return cut(doc, railingIndex(doc, c.railing, aliases), c);
    case 'railing.join': return join(doc, railingIndex(doc, c.railing, aliases), railingIndex(doc, c.with, aliases, 'with'));
    case 'railing.point': return point(doc, railingIndex(doc, c.railing, aliases), c, len);
    case 'railing.free': return free(doc, c, aliases, len);
  }
  return fail(`unknown railing op ${c.op}`);
}
