// #504 · A Live Home 3D project (.lhzd) read into a Home Studio house. The file is a zip with `project.xml`, whose elements
// say what they are in `class`: a Site with `products` (a Building, Terrain, TerrainPathway, plants ...) and
// `auxiliaryProducts` (IsoGeoPath, the ground's height lines); a Building's BuildingStorey products; a storey's Wall,
// Opening, RoomSlab and Roof products. Metres, z up; each thing has `<place location="x,y,z" direction="quaternion" scale>`
// in its parent. Read here (worked out from the format, no third-party code):
//   Wall       control0 and control2 (its centre line's ends; control1 is off the line on a curved wall), thickness, and
//              `<openings count _0 _1 ...>` with its openings' GUIDs
//   Opening    materialContour in (along the wall, height), its openingFillings a Door or Window, or none
//   RoomSlab   materialContour, the room's outline
//   Roof       customContour and RoofSide products: `<roofAttributes _0="kind,value">`, kind 0 a slope (value = 1 / tan of
//              its pitch), 1 a gable; roofBaseOri (the way its lower edge runs) and roofBaseLen
// What the format only holds as 3D models (furniture, stairs, plants) is left out and said so. Pure: bytes in, house text and
// report out. The file is untrusted: limits on the zip and the XML, every number checked, names cleaned.
import { parse } from 'yaml';
import { flowString } from '../core/document.ts';
import { normalize, slug } from '../core/normalize.ts';
import { selfCrossing } from '../geom/opening-shapes.ts';
import { ArchiveError, unpackOne, type ArchiveLimits } from './archive.ts';
import { readXml, XmlError, xmlText, type XmlNode } from './xml-read.ts';

type P2 = [number, number];

export const LIVEHOME_FILE = /\.lhzd$/i;
export const LIVEHOME_LIMITS = { maxBytes: 512 << 20, maxXmlBytes: 64 << 20, zip: { maxEntries: 20_000, maxFileBytes: 512 << 20, maxTotalBytes: 2 ** 31, maxRatio: 1100 } satisfies ArchiveLimits };
const MAX_PRODUCTS = 50_000, MAX_WALLS = 2000, MAX_ROOMS = 1000, MAX_LINES = 300, MAX_COORD = 1e5, MAX_SIZE = 500, MAX_POINTS = 2000;

// --- what is said about it --------------------------------------------------------------------------
/** Every line of the report, for one and for several. The editor shows them in its own language (src/app/livehome-open.ts). */
export const LIVEHOME_TEXT = {
  floors: ['{n} floor', '{n} floors'],
  walls: ['{n} wall', '{n} walls'],
  doors: ['{n} door', '{n} doors'],
  windows: ['{n} window', '{n} windows'],
  passages: ['{n} open passage', '{n} open passages'],
  rooms: ['{n} room', '{n} rooms'],
  roofs: ['{n} roof', '{n} roofs'],
  paths: ['{n} path', '{n} paths'],
  levels: ['{n} contour line', '{n} contour lines'],
  spots: ['{n} spot height', '{n} spot heights'],

  turned: ['The drawing was turned {deg}° so that its walls run straight on the plan.', 'The drawing was turned {deg}° so that its walls run straight on the plan.'],
  squared: ['{n} wall was slightly crooked and was straightened.', '{n} walls were slightly crooked and were straightened.'],
  curved: ['{n} curved wall was made straight.', '{n} curved walls were made straight.'],
  joined: ['{n} wall lay on top of another and was joined with it.', '{n} walls lay on top of others and were joined with them.'],
  wallHeights: ['Every wall reaches the ceiling, even one that was lower in the drawing.', 'Every wall reaches the ceiling, even one that was lower in the drawing.'],
  noThickness: ['{n} wall had no usable thickness and got the usual one.', '{n} walls had no usable thickness and got the usual one.'],
  noHeight: ['{n} floor had no usable height and got the usual one.', '{n} floors had no usable height and got the usual one.'],
  lowered: ['{n} floor was made lower to fit under the floor above.', '{n} floors were made lower to fit under the floor above.'],
  plainDoors: ['Every door is a plain door on hinges. Change sliding and double doors by hand.', 'Every door is a plain door on hinges. Change sliding and double doors by hand.'],
  raisedDoors: ['{n} door began above the floor and now begins at the floor.', '{n} doors began above the floor and now begin at the floor.'],
  fitted: ['{n} door or window was made smaller to fit its wall.', '{n} doors or windows were made smaller to fit their walls.'],
  shapes: ['{n} window or passage with a special shape became a rectangle.', '{n} windows or passages with a special shape became rectangles.'],
  outerGuess: ['The outer walls do not close. The thick walls were taken as outer walls on: {names}.', 'The outer walls do not close. The thick walls were taken as outer walls on: {names}.'],
  numbered: ['{n} room had no name and got a number.', '{n} rooms had no name and got numbers.'],
  outside: ['{n} room lies outside the walls and may be a deck or a balcony: {names}.', '{n} rooms lie outside the walls and may be decks or balconies: {names}.'],
  roofShape: ['{n} roof has an outline or slopes that were simplified. Check it.', '{n} roofs have outlines or slopes that were simplified. Check them.'],
  roofSide: ['{n} roof slopes one way. Check that it is the right way.', '{n} roofs slope one way. Check that it is the right way.'],
  overhang: ['The overhang of {n} roof could not be read and got the usual size.', 'The overhang of {n} roofs could not be read and got the usual size.'],

  badWalls: ['{n} wall with missing or impossible numbers', '{n} walls with missing or impossible numbers'],
  shortWalls: ['{n} wall only a few centimetres long', '{n} walls only a few centimetres long'],
  lostOpenings: ['{n} door, window or passage that has no place in a wall', '{n} doors, windows or passages that have no place in a wall'],
  covered: ['{n} door or window on top of another', '{n} doors or windows on top of others'],
  badRooms: ['{n} room with an outline that cannot be used', '{n} rooms with outlines that cannot be used'],
  badRoofs: ['{n} roof of a kind that cannot be read', '{n} roofs of a kind that cannot be read'],
  buildings: ['{n} more building: only the one with the most walls was brought in', '{n} more buildings: only the one with the most walls was brought in'],
  emptyFloors: ['{n} floor without walls and rooms', '{n} floors without walls and rooms'],
  stairs: ['{n} stair, because its steps cannot be read: {names}', '{n} stairs, because their steps cannot be read: {names}'],
  things: ['{n} piece of furniture, plant or other object, because its size cannot be read: {names}', '{n} pieces of furniture, plants and other objects, because their sizes cannot be read: {names}'],
  farGround: ['{n} path or contour line that is damaged, crosses another or is far from the house', '{n} paths or contour lines that are damaged, cross others or are far from the house'],
  ground: ['{n} ground area, such as grass or water', '{n} ground areas, such as grass or water'],
  looks: ['Colours, materials and the styles of doors and windows', 'Colours, materials and the styles of doors and windows'],
} as const satisfies Record<string, readonly [string, string]>;

/** Why a file is refused. */
export const LIVEHOME_REFUSALS = {
  zip: 'This is not a Live Home 3D project, or the file is damaged: {why}.',
  big: 'This file is too big to read.',
  none: 'This zip file has no Live Home 3D project in it.',
  xml: 'The project in this file cannot be read: {why}.',
  empty: 'There are no walls in this project that can be read.',
  size: 'The house in this file has impossible measurements.',
  house: 'This project could not be made into a house ({why}).',
} as const;

export type LineKey = keyof typeof LIVEHOME_TEXT;
export type LinePart = 'in' | 'changed' | 'out';
export interface ReportLine { part: LinePart; key: LineKey; n: number; vars?: Record<string, string | number> }
export interface LiveHome { text: string; name: string; report: ReportLine[] }

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
/** A line of the report in English (the CLI). */
export const lineText = (l: ReportLine): string => fill(LIVEHOME_TEXT[l.key][l.n === 1 ? 0 : 1], { ...l.vars, n: l.n });

export class LiveHomeError extends Error {
  constructor(readonly key: keyof typeof LIVEHOME_REFUSALS, readonly vars: Record<string, string> = {}) {
    super(fill(LIVEHOME_REFUSALS[key], vars));
    this.name = 'LiveHomeError';
  }
}

export interface LiveHomeOptions {
  /** the house's name (default: the file's) */
  name?: string;
  /** names for what has none in the file (the editor gives them in its language); {n} is a number */
  words?: Partial<typeof WORDS>;
}
const WORDS = { house: 'House', basement: 'Basement', ground: 'Ground floor', upper: 'Upper floor', floor: 'Floor {n}', room: 'Room {n}', roof: 'Roof {n}', roofs: 'Roof', path: 'Path {n}', level: 'Contour line {n}' };

// --- numbers, names and places ----------------------------------------------------------------------
const r2 = (v: number) => Math.round(v * 100) / 100 + 0;
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const NUM = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
/** The numbers in an attribute; null when there are fewer than `least` or one is out of any reason. */
function numbers(s: string | undefined, least: number): number[] | null {
  if (s === undefined || s.length > 1e6 || /nan|inf/i.test(s)) return null;
  const n = (s.match(NUM) ?? []).map(Number);
  return n.length >= least && n.every((v) => Number.isFinite(v) && Math.abs(v) <= MAX_COORD) ? n : null;
}
/** A name from the file: no control, format or direction characters, one line, at most 60 characters. */
export const cleanName = (s: string | undefined): string => {
  const c = [...(s ?? '').replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()];
  return c.length > 60 ? c.slice(0, 59).join('').trim() + '…' : c.join('');
};
const nameOf = (e: XmlNode) => cleanName(e.attrs.customName);
const cls = (e: XmlNode) => e.attrs.class ?? '';
const kid = (e: XmlNode, tag: string) => e.kids.find((k) => k.tag === tag);
const products = (e: XmlNode, tag = 'products') => kid(e, tag)?.kids ?? [];

/** Where a thing stands: a turn about z, a scale and a move. */
interface Place { x: number; y: number; z: number; a: number; sx: number; sy: number; sz: number }
const HERE: Place = { x: 0, y: 0, z: 0, a: 0, sx: 1, sy: 1, sz: 1 };
function placeOf(e: XmlNode): Place | null {
  const p = kid(e, 'place'), at = numbers(p?.attrs.location, 3);
  if (!p || !at) return null;
  const q = p.attrs.direction === undefined ? [0, 0, 0, 1] : numbers(p.attrs.direction, 4);
  const s = p.attrs.scale === undefined ? [1, 1, 1] : numbers(p.attrs.scale, 3);
  if (!q || !s || s.some((v) => v === 0)) return null;
  return { x: at[0]!, y: at[1]!, z: at[2]!, a: 2 * Math.atan2(q[2]!, q[3]!), sx: s[0]!, sy: s[1]!, sz: s[2]! };
}
const world = (p: Place, [u, v]: P2): P2 => {
  const c = Math.cos(p.a), s = Math.sin(p.a), x = u * p.sx, y = v * p.sy;
  return [p.x + x * c - y * s, p.y + x * s + y * c];
};
const inside = (o: Place, p: Place): Place => { const [x, y] = world(o, [p.x, p.y]); return { ...p, x, y, z: o.z + p.z * o.sz, a: o.a + p.a, sx: p.sx * o.sx, sy: p.sy * o.sy, sz: p.sz * o.sz }; };

// --- outlines ("M x,y L x,y C ... A ... Z") ---------------------------------------------------------
interface Outline { points: P2[]; /** per point: the drawn corner it is (a fraction between two on a curve) */ at: number[]; curved: boolean; closed: boolean }
/** The first line of a contour, curves as short straight pieces. Null when it cannot be read. */
export function readContour(s: string | undefined): Outline | null {
  if (s === undefined || s.length > 1e6) return null;
  const from = s.indexOf('M');
  if (from < 0) return null;
  const out: Outline = { points: [], at: [], curved: false, closed: false };
  const add = (p: P2, k: number) => { out.points.push(p); out.at.push(k); };
  let k = -1;
  for (const m of s.slice(from).matchAll(/([A-Za-z])([^A-DF-Za-df-z]*)/g)) {
    const cmd = m[1]!;
    if (cmd === 'Z' || cmd === 'z') { out.closed = true; break; }
    if (cmd === 'M' && k >= 0) break;                       // a second line: a hole in the first
    const size = { M: 2, L: 2, C: 6, A: 7 }[cmd], v = numbers(m[2]!, 1);
    if (!size || !v || v.length % size) return null;
    for (let i = 0; i < v.length; i += size) {
      const p = out.points.at(-1), end: P2 = [v[i + size - 2]!, v[i + size - 1]!];
      k++;
      if (size > 2 && p) {
        out.curved = true;
        const pieces = size === 6 ? bezier(p, v.slice(i, i + 6)) : arc(p, end, v[i]!, v[i + 1]!, v[i + 2]!, !!v[i + 3], !!v[i + 4]);
        pieces.forEach((q, j) => add(q, k - 1 + (j + 1) / pieces.length));
      } else if (size > 2) return null;
      else add(end, k);
      if (out.points.length > MAX_POINTS) return null;
    }
  }
  return out.points.length ? out : null;
}
function bezier(p: P2, v: number[]): P2[] {
  return [1, 2, 3, 4, 5, 6].map((i) => {
    const u = i / 6, w = 1 - u;
    return [0, 1].map((j) => w ** 3 * p[j]! + 3 * w * w * u * v[j]! + 3 * w * u * u * v[2 + j]! + u ** 3 * v[4 + j]!) as P2;
  });
}
function arc(p: P2, q: P2, rx: number, ry: number, turn: number, big: boolean, sweep: boolean): P2[] {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx < 1e-6 || ry < 1e-6 || dist(p, q) < 1e-9) return [q];
  const c = Math.cos(turn * Math.PI / 180), s = Math.sin(turn * Math.PI / 180), dx = (p[0] - q[0]) / 2, dy = (p[1] - q[1]) / 2;
  const x1 = c * dx + s * dy, y1 = -s * dx + c * dy, k = (x1 / rx) ** 2 + (y1 / ry) ** 2;
  if (k > 1) { rx *= Math.sqrt(k); ry *= Math.sqrt(k); }
  const d = (rx * y1) ** 2 + (ry * x1) ** 2, m = Math.sqrt(Math.max(0, ((rx * ry) ** 2 - d) / d)) * (big === sweep ? -1 : 1);
  const cx = m * rx * y1 / ry, cy = -m * ry * x1 / rx, X = c * cx - s * cy + (p[0] + q[0]) / 2, Y = s * cx + c * cy + (p[1] + q[1]) / 2;
  const a = Math.atan2((y1 - cy) / ry, (x1 - cx) / rx), b = Math.atan2((-y1 - cy) / ry, (-x1 - cx) / rx);
  let t = b - a;
  if (sweep && t < 0) t += 2 * Math.PI;
  if (!sweep && t > 0) t -= 2 * Math.PI;
  return Array.from({ length: 10 }, (_, i): P2 => {
    if (i === 9) return q;
    const g = a + t * (i + 1) / 10;
    return [X + rx * Math.cos(g) * c - ry * Math.sin(g) * s, Y + rx * Math.cos(g) * s + ry * Math.sin(g) * c];
  });
}
const areaOf = (p: P2[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
/** Without points that repeat the one before (a closed outline's last too) and, on an outline, ones on a straight edge. */
function tidy(p: P2[], ring: boolean): P2[] {
  let out = p.filter((q, i) => !i || dist(q, p[i - 1]!) > 0.005);
  while (ring && out.length > 1 && dist(out[0]!, out.at(-1)!) <= 0.005) out.pop();
  for (let again = ring; again && out.length > 3;) {
    const next = out.filter((q, i) => {
      const a = out[(i + out.length - 1) % out.length]!, b = out[(i + 1) % out.length]!, L = dist(a, b);
      return L < 1e-9 || Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / L > 0.004;
    });
    again = next.length < out.length && next.length >= 3;
    if (again) out = next;
  }
  return out;
}
/** A line with fewer points, none further than `tol` from it (Douglas-Peucker). */
function simplify(p: P2[], tol: number): P2[] {
  const keep = new Set([0, p.length - 1]), todo: [number, number][] = [[0, p.length - 1]];
  while (todo.length) {
    const [i, j] = todo.pop()!, a = p[i]!, b = p[j]!, L = dist(a, b);
    let far = 0, at = -1;
    for (let k = i + 1; k < j; k++) {
      const q = p[k]!, d = L < 1e-9 ? dist(a, q) : Math.abs((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0])) / L;
      if (d > far) { far = d; at = k; }
    }
    if (far > tol) { keep.add(at); todo.push([i, at], [at, j]); }
  }
  return p.filter((_, k) => keep.has(k));
}
const box = (p: P2[]): [number, number, number, number] => {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of p) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
  return b;
};

// --- walls ------------------------------------------------------------------------------------------
interface W { a: P2; b: P2; t: number; way: 'h' | 'v' | null; openings: string[]; outer?: boolean }
interface Storey { e: XmlNode; at: Place; prods: XmlNode[]; walls: W[] }
const lenOf = (w: W) => dist(w.a, w.b);
/** Where p is along the wall, and how far beside it. */
const along = (w: W, p: P2): [number, number] => {
  const L = lenOf(w), ux = (w.b[0] - w.a[0]) / L, uy = (w.b[1] - w.a[1]) / L, dx = p[0] - w.a[0], dy = p[1] - w.a[1];
  return [dx * ux + dy * uy, Math.abs(dx * uy - dy * ux)];
};

/** The turn (radians) that makes the most metres of wall run along x or y. */
function mainTurn(walls: W[]): number {
  const bins = new Map<number, number>(), angle = (w: W) => { const d = Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180 / Math.PI; return ((d % 90) + 90) % 90; };
  for (const w of walls) { const b = Math.round(angle(w) * 2) % 180; bins.set(b, (bins.get(b) ?? 0) + lenOf(w)); }
  const top = [...bins].reduce((m, x) => (x[1] > m[1] + 1e-9 ? x : m))[0] / 2;
  let sum = 0, len = 0;
  for (const w of walls) {
    let d = angle(w) - top;
    if (d > 45) d -= 90; else if (d < -45) d += 90;
    if (Math.abs(d) <= 0.75) { sum += d * lenOf(w); len += lenOf(w); }
  }
  let deg = top + sum / len;
  if (deg > 45) deg -= 90;
  return -deg * Math.PI / 180;
}

/** Values within 2 cm of each other become one, rounded to a centimetre. */
function clusters(values: { v: number; w: number }[]): (v: number) => number {
  const sorted = [...values].sort((a, b) => a.v - b.v), groups: { lo: number; hi: number; to: number }[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i, sum = 0, w = 0;
    while (j < sorted.length && sorted[j]!.v - sorted[i]!.v <= 0.02) { sum += sorted[j]!.v * sorted[j]!.w; w += sorted[j]!.w; j++; }
    groups.push({ lo: sorted[i]!.v, hi: sorted[j - 1]!.v, to: r2(sum / w) });
    i = j;
  }
  return (v) => groups.find((g) => v >= g.lo - 1e-9 && v <= g.hi + 1e-9)?.to ?? r2(v);
}

/** Squares nearly straight walls, gives walls in line one line, and closes corners. Returns how many were crooked. */
function square(storeys: Storey[]): number {
  const all = storeys.flatMap((s) => s.walls);
  let crooked = 0;
  for (const w of all) {
    const dx = Math.abs(w.b[0] - w.a[0]), dy = Math.abs(w.b[1] - w.a[1]), off = Math.min(dx, dy);
    // within half a degree, or 2 cm in all for a short wall that is much longer than that
    w.way = off <= Math.max(dx, dy) * 0.0088 || (off <= 0.02 && Math.max(dx, dy) > 0.2) ? (dx >= dy ? 'h' : 'v') : null;
    if (w.way && off > 0.005) crooked++;
  }
  const mid = (w: W, i: 0 | 1) => (w.a[i] + w.b[i]) / 2;
  const ys = clusters(all.filter((w) => w.way === 'h').map((w) => ({ v: mid(w, 1), w: lenOf(w) })));
  const xs = clusters(all.filter((w) => w.way === 'v').map((w) => ({ v: mid(w, 0), w: lenOf(w) })));
  for (const w of all) {
    if (w.way === 'h') { const y = ys(mid(w, 1)); w.a = [w.a[0], y]; w.b = [w.b[0], y]; }
    if (w.way === 'v') { const x = xs(mid(w, 0)); w.a = [x, w.a[1]]; w.b = [x, w.b[1]]; }
  }
  for (const s of storeys) {
    const before = s.walls.map((w) => ({ ...w }));
    for (const w of s.walls) {
      if (!w.way) continue;
      const i = w.way === 'h' ? 0 : 1, j = w.way === 'h' ? 1 : 0, line = w.a[j];
      const end = (p: P2): P2 => {
        let v = r2(p[i]), best = Infinity;
        for (const o of before) {
          if (!o.way || o.way === w.way) continue;
          const [lo, hi] = [Math.min(o.a[j], o.b[j]), Math.max(o.a[j], o.b[j])], reach = w.t / 2 + 0.03, d = Math.abs(p[i] - o.a[i]);
          if (line >= lo - reach && line <= hi + reach && d <= Math.max(0.03, o.t / 2 + 0.02) && d < best) { best = d; v = o.a[i]; }
        }
        return i ? [p[0], v] : [v, p[1]];
      };
      w.a = end(w.a); w.b = end(w.b);
    }
    // walls at an angle: their ends go to a straight wall's end or line nearby
    const straight = s.walls.filter((w) => w.way && lenOf(w) > 0.01);
    for (const w of s.walls) {
      if (w.way) continue;
      const end = (p: P2): P2 => {
        let best: P2 = [r2(p[0]), r2(p[1])], d = Infinity;
        for (const o of straight) for (const q of [o.a, o.b]) if (dist(p, q) <= Math.max(0.05, o.t / 2 + 0.02) && dist(p, q) < d) { best = q; d = dist(p, q); }
        if (d === Infinity) for (const o of straight) {
          const [u, off] = along(o, p);
          if (u > 0 && u < lenOf(o) && off <= o.t / 2 + 0.02 && off < d) { d = off; best = o.way === 'h' ? [r2(p[0]), o.a[1]] : [o.a[0], r2(p[1])]; }
        }
        return [...best];
      };
      w.a = end(w.a); w.b = end(w.b);
    }
  }
  return crooked;
}

/** Walls on top of each other become one (their openings go along), or the shorter is cut where the other begins. */
function join(walls: W[]): { walls: W[]; joined: number } {
  const out = [...walls];
  let joined = 0;
  for (let i = 0; i < out.length; i++) for (let j = 0; j < out.length; j++) {
    const w = out[i]!, o = out[j]!;
    if (i === j || lenOf(o) > lenOf(w) + 1e-9) continue;               // w is the longer of the two
    const [p, pd] = along(w, o.a), [q, qd] = along(w, o.b), L = lenOf(w);
    if (pd > 0.011 || qd > 0.011) continue;
    const lo = Math.min(p, q), hi = Math.max(p, q);
    if (Math.min(hi, L) - Math.max(lo, 0) <= 0.01) continue;
    if (lo >= -0.02 && hi <= L + 0.02) {
      w.openings.push(...o.openings);
      w.t = Math.max(w.t, o.t);
      out.splice(j, 1);
      if (j < i) i--;
      j--;
    } else {                                                          // it runs on past one end: keep only that part
      const at: P2 = [...(lo < 0 ? w.a : w.b)];
      if ((lo < 0) === (p < q)) o.b = at; else o.a = at;
      w.openings.push(...o.openings);                                 // each opening is kept by the wall it lies on
    }
    joined++;
  }
  return { walls: out, joined };
}

/** What can be reached from outside without going through a wall (or a gap of a few centimetres): a grid over the floor. */
function outsideOf(walls: W[]): { cell: number; at: (p: P2) => boolean; closed: boolean } {
  const b = box(walls.flatMap((w) => [w.a, w.b])), pad = 1.5;
  let cell = Math.max(0.05, Math.max(b[2] - b[0], b[3] - b[1]) / 1500);
  // a file full of long slanting walls gets a coarser grid, not minutes of work
  const work = walls.reduce((n, w) => n + (Math.abs(w.a[0] - w.b[0]) + w.t) * (Math.abs(w.a[1] - w.b[1]) + w.t), 0);
  cell = Math.max(cell, Math.sqrt(work / 2e7));
  const nx = Math.ceil((b[2] - b[0] + 2 * pad) / cell), ny = Math.ceil((b[3] - b[1] + 2 * pad) / cell), x0 = b[0] - pad, y0 = b[1] - pad;
  const grid = new Uint8Array(nx * ny);                               // 1 a wall, 2 outside
  for (const w of walls) {
    const L = lenOf(w), h = w.t / 2 + cell * 0.75, wb = box([w.a, w.b]);
    for (let j = Math.max(0, Math.floor((wb[1] - h - y0) / cell)); j <= Math.min(ny - 1, (wb[3] + h - y0) / cell); j++) {
      for (let i = Math.max(0, Math.floor((wb[0] - h - x0) / cell)); i <= Math.min(nx - 1, (wb[2] + h - x0) / cell); i++) {
        const [u, d] = along(w, [x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell]);
        if (d <= h && u >= -h && u <= L + h) grid[j * nx + i] = 1;
      }
    }
  }
  const todo = [0];
  grid[0] = 2;
  while (todo.length) {
    const k = todo.pop()!, i = k % nx;
    for (const n of [i ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (n >= 0 && n < grid.length && !grid[n]) { grid[n] = 2; todo.push(n); }
  }
  return {
    cell, closed: grid.reduce((n, v) => n + (v ? 0 : 1), 0) * cell * cell > 1,
    at: (p) => { const i = Math.floor((p[0] - x0) / cell), j = Math.floor((p[1] - y0) / cell); return i < 0 || j < 0 || i >= nx || j >= ny || grid[j * nx + i] === 2; },
  };
}

// --- the house --------------------------------------------------------------------------------------
/** Reads a .lhzd file. Throws LiveHomeError with a reason a person can read. */
export async function importLiveHome(bytes: Uint8Array, opts: LiveHomeOptions = {}): Promise<LiveHome> {
  if (bytes.length > LIVEHOME_LIMITS.maxBytes) throw new LiveHomeError('big');
  let xml: Uint8Array | null;
  try {
    xml = await unpackOne(bytes, (names) => names.filter((n) => /(^|\/)project\.xml$/i.test(n) && !/(^|\/)__MACOSX\//.test(n)).sort((a, b) => a.split('/').length - b.split('/').length)[0],
      LIVEHOME_LIMITS.zip, LIVEHOME_LIMITS.maxXmlBytes);
  } catch (e) {
    if (e instanceof ArchiveError) throw new LiveHomeError('zip', { why: cleanName(e.message) });
    throw e;
  }
  if (!xml) throw new LiveHomeError('none');
  return liveHomeXml(xml, opts);
}

/** The same from the bytes of its project.xml. */
export function liveHomeXml(bytes: Uint8Array, opts: LiveHomeOptions = {}): LiveHome {
  let root: XmlNode;
  try { root = readXml(xmlText(bytes)); } catch (e) {
    if (e instanceof XmlError) throw new LiveHomeError('xml', { why: e.message });
    throw e;
  }
  const words = { ...WORDS, ...opts.words };
  const report: ReportLine[] = [];
  const say = (part: LinePart, key: LineKey, n: number, vars?: Record<string, string | number>) => { if (n) report.push({ part, key, n, ...(vars ? { vars } : {}) }); };
  const count = new Map<LineKey, number>(), tally = (k: LineKey, n = 1) => count.set(k, (count.get(k) ?? 0) + n), total = (k: LineKey) => count.get(k) ?? 0;

  // the site, its buildings and their floors
  const find = (want: (e: XmlNode) => boolean): XmlNode[] => {
    const out: XmlNode[] = [], todo = [root];
    while (todo.length) { const e = todo.pop()!; if (want(e)) out.push(e); else for (let i = e.kids.length - 1; i >= 0; i--) todo.push(e.kids[i]!); }
    return out;
  };
  const buildings = find((e) => cls(e) === 'Building').map((e) => ({ e, storeys: products(e).filter((s) => cls(s) === 'BuildingStorey') }));
  const wallsOf = (b: (typeof buildings)[number]) => b.storeys.reduce((n, s) => n + products(s).filter((p) => cls(p) === 'Wall').length, 0);
  const building = buildings.reduce<(typeof buildings)[number] | null>((m, b) => (!m || wallsOf(b) > wallsOf(m) ? b : m), null);
  if (!building || !wallsOf(building)) throw new LiveHomeError('empty');
  if (wallsOf(building) > MAX_WALLS || building.storeys.some((s) => products(s).length > MAX_PRODUCTS || products(s).filter((p) => cls(p) === 'RoomSlab').length > MAX_ROOMS)) throw new LiveHomeError('big');
  tally('buildings', buildings.length - 1);
  const base = placeOf(building.e) ?? HERE;

  const storeys: Storey[] = building.storeys.map((e) => ({ e, at: inside(base, placeOf(e) ?? HERE), prods: products(e), walls: [] }));
  for (const s of storeys) for (const e of s.prods) {
    if (cls(e) !== 'Wall') continue;
    const p = placeOf(e), a = numbers(e.attrs.control0, 2), b = numbers(e.attrs.control2, 2);
    if (!p || !a || !b) { tally('badWalls'); continue; }
    const at = inside(s.at, p), w: W = { a: world(at, [a[0]!, a[1]!]), b: world(at, [b[0]!, b[1]!]), t: 0.12, way: null, openings: [] };
    if (lenOf(w) < 0.05) { tally('shortWalls'); continue; }
    const t = numbers(e.attrs.thickness, 1)?.[0];
    if (t !== undefined && t >= 0.01 && t <= 2) w.t = Math.round(t * 1000) / 1000; else tally('noThickness');
    const c = numbers(e.attrs.control1, 2);
    if (c && along(w, world(at, [c[0]!, c[1]!]))[1] > 0.02) tally('curved');
    const refs = kid(e, 'openings');
    if (refs) for (const [k, v] of Object.entries(refs.attrs)) if (/^_\d+$/.test(k)) w.openings.push(v);
    s.walls.push(w);
  }
  const drawn = storeys.flatMap((s) => s.walls);
  if (!drawn.length) throw new LiveHomeError('empty');

  // turned so that most walls run along x and y, with the south-west corner at 0, 0
  const turn = mainTurn(drawn), ct = Math.cos(turn), st = Math.sin(turn);
  const turned = ([x, y]: P2): P2 => [x * ct - y * st, x * st + y * ct];
  const all = box(drawn.flatMap((w) => [turned(w.a), turned(w.b)]));
  if (all[2] - all[0] > MAX_SIZE || all[3] - all[1] > MAX_SIZE || Math.max(all[2] - all[0], all[3] - all[1]) < 0.5) throw new LiveHomeError('size');
  const off: P2 = [all[0], all[1]];
  const plan = (p: P2): P2 => { const q = turned(p); return [q[0] - off[0], q[1] - off[1]]; };
  for (const w of drawn) { w.a = plan(w.a); w.b = plan(w.b); }
  tally('squared', square(storeys));
  // squaring may have moved the corner a centimetre
  const corner = box(drawn.flatMap((w) => [w.a, w.b])), shift = ([x, y]: P2): P2 => [r2(x - corner[0]), r2(y - corner[1])];
  for (const w of drawn) { w.a = shift(w.a); w.b = shift(w.b); }
  off[0] += corner[0]; off[1] += corner[1];
  for (const s of storeys) {
    const long = s.walls.filter((w) => lenOf(w) >= 0.05);
    tally('shortWalls', s.walls.length - long.length);
    const j = join(long);
    s.walls = j.walls.filter((w) => lenOf(w) >= 0.05);
    tally('joined', j.joined);
  }

  // floors from the bottom up; the ground floor is the lowest at the building's level or above, or the one after a cellar
  const isRoom = (e: XmlNode) => cls(e) === 'RoomSlab';
  const used = storeys.filter((s) => s.walls.length || s.prods.some(isRoom)).sort((a, b) => a.at.z - b.at.z);
  tally('emptyFloors', storeys.filter((s) => !used.includes(s) && !s.prods.some((p) => cls(p) === 'Roof')).length);
  if (!used.some((s) => s.walls.length)) throw new LiveHomeError('empty');
  const cellar = (s: Storey) => /basement|cellar|källare|keller|souterrain/i.test(nameOf(s.e));
  let ground = used.findIndex((s) => s.at.z >= base.z - 0.05 && !cellar(s));
  if (ground < 0) ground = used.length - 1;
  const level = used[ground]!.at.z;
  if (used.some((s) => Math.abs(s.at.z - level) > 200)) throw new LiveHomeError('size');

  const taken = new Set<string>();
  const unique = (want: string): string => { let id = want; for (let n = 2; taken.has(id); n++) id = `${want}-${n}`; taken.add(id); return id; };
  const idFor = (name: string, fallback: string) => { const s = slug(name); return /^[a-z][a-z0-9_-]*$/.test(s) ? s : fallback; };
  interface F { id: string; name: string; z: number; height: number; walls: Record<string, any>[]; rooms: Record<string, any>[]; s: Storey }
  const guessed: string[] = [], outside: string[] = [];
  let rooms = 0;

  const floors = used.map((s, i): F => {
    const up = i - ground;
    const id = unique(up < 0 ? 'basement' : up === 0 ? 'ground' : up === 1 ? 'upper' : `floor-${up + 1}`);
    const name = nameOf(s.e) || (up < 0 ? words.basement : up === 0 ? words.ground : up === 1 ? words.upper : words.floor.replace('{n}', String(up + 1)));
    const z = r2(s.at.z - level), next = used[i + 1];
    let height = r2(numbers(s.e.attrs.storeyHeight, 1)?.[0] ?? 0);
    if (height < 1 || height > 20) { height = 2.5; tally('noHeight'); }
    const gap = next ? r2(next.at.z - level) - z : Infinity;
    if (gap >= 1.2 && height > gap - 0.1) { height = r2(gap - 0.2); tally('lowered'); }
    const f: F = { id, name, z, height, walls: [], rooms: [], s };

    // which walls are outer: outside on one side, inside on the other
    const out = s.walls.length ? outsideOf(s.walls) : null;
    for (const w of s.walls) {
      const L = lenOf(w), n: P2 = [-(w.b[1] - w.a[1]) / L, (w.b[0] - w.a[0]) / L];
      let edge = 0;
      if (out?.closed) for (const u of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const side = (d: number) => out.at([w.a[0] + (w.b[0] - w.a[0]) * u + n[0] * d, w.a[1] + (w.b[1] - w.a[1]) * u + n[1] * d]), d = w.t / 2 + out.cell * 2.5;
        if (side(d) !== side(-d)) edge++;
      }
      w.outer = out?.closed ? edge >= 3 : w.t >= 0.2;
    }
    if (out && !out.closed && s.walls.some((w) => w.outer)) guessed.push(name);

    // walls with their doors, windows and passages
    const ops = new Map(s.prods.filter((e) => cls(e) === 'Opening').map((e) => [e.attrs.GUID, e]));
    const placed = new Set<string>();
    s.walls.forEach((w, k) => {
      const wall: Record<string, any> = { id: unique(`${id}-wall-${k + 1}`), from: w.a, to: w.b, thickness: w.t, ...(w.outer ? { outer: true } : {}) };
      const L = lenOf(w), list: { type: string; offset: number; width: number; sill?: number; head: number; frame?: boolean; low: number }[] = [];
      const marks: LineKey[] = [];
      for (const g of new Set(w.openings)) {
        const o = ops.get(g), p = o && placeOf(o), c = o && readContour(o.attrs.materialContour);
        if (!o || !p || !c || placed.has(g)) continue;
        const at = inside(s.at, p), b = box(c.points);
        const p0 = along(w, plan(world(at, [b[0], 0]))), p1 = along(w, plan(world(at, [b[2], 0]))), wide = Math.abs(b[2] - b[0]) * Math.abs(at.sx);
        // it must lie in this wall and along it
        if (Math.max(p0[1], p1[1]) > w.t / 2 + 0.15 || Math.abs(Math.abs(p1[0] - p0[0]) - wide) > 0.05) continue;
        const from = r2(Math.max(0, Math.min(p0[0], p1[0]))), to = r2(Math.min(Math.floor(L * 100 + 1e-6) / 100, Math.max(p0[0], p1[0])));
        if (to - from < Math.min(0.2, wide / 2)) continue;
        const dz = at.z - s.at.z, low = r2(dz + b[1] * at.sz), top = r2(dz + b[3] * at.sz), sill = Math.max(0, low), head = Math.min(height, top);
        if (head - sill < 0.1) continue;
        const inIt = kid(o, 'openingFillings')?.kids.map(cls) ?? [];
        const type = inIt.some((x) => /door/i.test(x)) ? 'door' : inIt.some((x) => /window/i.test(x)) ? 'window' : 'open';
        const clash = list.some((q) => from < q.offset + q.width - 0.001 && q.offset < to - 0.001 && (type === 'door' ? 0 : sill) < q.head - 0.001 && q.low < head - 0.001);
        placed.add(g);
        if (clash) { tally('covered'); continue; }
        if (type === 'door' && sill > 0.05) marks.push('raisedDoors');
        if (to - from < wide - 0.02 || top > height + 0.005 || low < -0.05) marks.push('fitted');
        if (c.curved || tidy(c.points, true).length !== 4 || areaOf(c.points) < 0.97 * (b[2] - b[0]) * (b[3] - b[1])) marks.push('shapes');
        const size = { offset: from, width: r2(to - from) };
        // a hole that begins above the floor is a window without its frame and glass
        if (type === 'window') list.push({ type, ...size, sill, head, low: sill });
        else if (type === 'open' && sill > 0.05) list.push({ type: 'window', ...size, sill, head, frame: false, low: sill });
        else list.push({ type, ...size, head, low: 0 });
        tally(type === 'door' ? 'doors' : type === 'window' ? 'windows' : 'passages');
      }
      for (const m of marks) tally(m);
      if (list.length) wall.openings = list.sort((a, b) => a.offset - b.offset).map(({ low: _, ...o }) => o);
      f.walls.push(wall);
      tally('walls');
    });
    tally('lostOpenings', s.prods.filter((e) => cls(e) === 'Opening').length - placed.size);

    // rooms
    for (const e of s.prods.filter(isRoom)) {
      const p = placeOf(e), c = p && readContour(e.attrs.materialContour), given = nameOf(e);
      const shape = c && roomShape(c.points.map((q) => plan(world(inside(s.at, p), q))), s.walls);
      if (!shape) { tally('badRooms'); continue; }
      rooms++;
      const label = given || words.room.replace('{n}', String(rooms));
      if (!given) tally('numbered');
      f.rooms.push({ key: unique(idFor(given, `room-${rooms}`)), name: label, ...shape.spec, floor: 'wood_floor' });
      if (out?.closed && shape.points.length) {
        const b = box(shape.points);
        let n = 0, off = 0;
        for (let i = 1; i < 8; i++) for (let j = 1; j < 8; j++) {
          const q: P2 = [b[0] + (b[2] - b[0]) * i / 8, b[1] + (b[3] - b[1]) * j / 8];
          if (within(shape.points, q)) { n++; if (out.at(q)) off++; }
        }
        if (off > n / 2) outside.push(label);
      }
    }
    tally('rooms', f.rooms.length);
    return f;
  });
  tally('floors', floors.length);

  // roofs
  const roofs: Record<string, any>[] = [], roofNames = new Set<string>();
  for (const s of storeys) for (const e of s.prods) {
    if (cls(e) !== 'Roof') continue;
    const under = [...floors].reverse().find((f) => f.walls.length && f.s.at.z <= s.at.z + 0.05) ?? floors.find((f) => f.walls.length)!;
    const roof = roofOf(e, s.at, plan, turn, under.s.walls, tally);
    if (!roof) { tally('badRoofs'); continue; }
    const want = nameOf(e) || words.roof.replace('{n}', String(roofs.length + 1));
    let name = want;
    for (let n = 2; roofNames.has(name); n++) name = `${want} ${n}`;
    roofNames.add(name);
    roofs.push({ name, floor: under.id, ...roof });
  }
  if (roofs.length === 1 && !roofNames.has(words.roofs) && roofs[0]!.name === words.roof.replace('{n}', '1')) roofs[0]!.name = words.roofs;
  tally('roofs', roofs.length);

  // the garden: how high the floor is over the ground, paths and the ground's heights
  const siteNode = find((e) => e.tag === 'Site' || cls(e) === 'Site')[0];
  const site = siteOf(siteNode, building.e, plan, box(floors.flatMap((f) => f.s.walls.flatMap((w) => [w.a, w.b]))), level, words, tally);

  // everything else is only counted
  const stairs: string[] = [], things: string[] = [];
  const KNOWN = new Set(['Wall', 'Opening', 'RoomSlab', 'Roof', 'RoofSide', 'Building', 'BuildingStorey', 'Terrain', 'TerrainPathway', 'IsoGeoPath']);
  const rest = [...storeys.flatMap((s) => s.prods), ...(siteNode ? products(siteNode) : [])];
  for (let e = rest.pop(); e; e = rest.pop()) {
    if (KNOWN.has(cls(e)) || (!cls(e) && !e.attrs.customName)) continue;
    const parts = products(e).filter((x) => cls(x) || x.attrs.customName), label = nameOf(e) || cleanName(cls(e));
    if (/stair|trapp/i.test(`${cls(e)} ${label}`)) stairs.push(label);
    else if (parts.length) for (const x of parts) rest.push(x);
    else things.push(label);
  }
  const listed = (names: string[]) => { const u = [...new Set(names)]; return u.slice(0, 8).join(', ') + (u.length > 8 ? ' …' : ''); };

  // the report
  const deg = Math.round(-turn * 1800 / Math.PI) / 10;
  for (const k of ['floors', 'walls', 'doors', 'windows', 'passages', 'rooms', 'roofs', 'paths', 'levels', 'spots'] as const) say('in', k, total(k));
  if (Math.abs(deg) >= 0.1) say('changed', 'turned', 1, { deg: Math.abs(deg) });
  for (const k of ['squared', 'curved', 'joined', 'noThickness', 'noHeight', 'lowered'] as const) say('changed', k, total(k));
  say('changed', 'wallHeights', 1);
  if (total('doors')) say('changed', 'plainDoors', 1);
  for (const k of ['raisedDoors', 'fitted', 'shapes'] as const) say('changed', k, total(k));
  say('changed', 'outerGuess', guessed.length, { names: listed(guessed) });
  say('changed', 'numbered', total('numbered'));
  say('changed', 'outside', outside.length, { names: listed(outside) });
  for (const k of ['roofShape', 'roofSide', 'overhang'] as const) say('changed', k, total(k));
  for (const k of ['buildings', 'emptyFloors', 'badWalls', 'shortWalls', 'lostOpenings', 'covered', 'badRooms', 'badRoofs'] as const) say('out', k, total(k));
  say('out', 'stairs', stairs.length, { names: listed(stairs) });
  say('out', 'things', things.length, { names: listed(things) });
  for (const k of ['farGround', 'ground'] as const) say('out', k, total(k));
  say('out', 'looks', 1);

  // the file
  const name = cleanName(opts.name) || words.house, y = flowString;
  const text = ['# Brought in from Live Home 3D. Nothing here is marked as confirmed: check the measurements that matter.', 'format: 1', `house: ${y(name)}`,
    ...(site ? ['site:', `  grade: ${site.grade}`, `  plot: ${y(site.plot)}`,
      ...(site.points.length || site.lines.length ? ['  terrain:', '    corners: [0, 0, 0, 0]', `    step: ${site.step}`,
        ...(site.points.length ? ['    points:', ...site.points.map((p) => `      - ${y(p)}`)] : []), ...(site.lines.length ? ['    lines:', ...site.lines.map((p) => `      - ${y(p)}`)] : [])] : []),
      ...(site.paths.length ? ['  features:', ...site.paths.map((p) => `    - ${y(p)}`)] : [])] : []),
    'floors:',
    ...floors.flatMap((f) => [`  - id: ${f.id}`, `    name: ${y(f.name)}`, `    z: ${f.z}`, `    height: ${f.height}`,
      ...(f.walls.length ? ['    walls:', ...f.walls.flatMap(({ openings, ...w }) => (openings
        ? [...Object.entries(w).map(([k, v], i) => `      ${i ? ' ' : '-'} ${k}: ${y(v)}`), '        openings:', ...openings.map((o: unknown) => `          - ${y(o)}`)] : [`      - ${y(w)}`]))] : ['    walls: []']),
      ...(f.rooms.length ? ['    rooms:', ...f.rooms.map((r) => `      - ${y(r)}`)] : ['    rooms: []'])]),
    ...(roofs.length ? ['  - id: roof', `    name: ${y(words.roofs)}`, '    kind: roof', '    roofs:', ...roofs.map((r) => `      - ${y(r)}`)] : []), ''].join('\n');
  try { normalize(parse(text)); } catch (e) { throw new LiveHomeError('house', { why: cleanName((e as Error).message) }); }
  return { text, name, report };
}

const within = (ring: P2[], [x, y]: P2): boolean => {
  let on = false;
  ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]!; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) on = !on; });
  return on;
};

/** A room's outline: straight edges squared, and each edge by a wall moved to the wall's centre line. */
function roomShape(raw: P2[], walls: W[]): { points: P2[]; spec: Record<string, unknown> } | null {
  const p = tidy(raw, true);
  if (p.length < 3 || p.length > 300) return null;
  const n = p.length, line: ({ way: 'h' | 'v'; to: number } | null)[] = p.map((a, i) => {
    const b = p[(i + 1) % n]!, dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]), off = Math.min(dx, dy);
    if (off > Math.max(dx, dy) * 0.0088 && !(off <= 0.02 && Math.max(dx, dy) > 0.2)) return null;
    const way = dx >= dy ? 'h' : 'v', j = way === 'h' ? 1 : 0, i2 = 1 - j, v = (a[j]! + b[j]!) / 2;
    let to = r2(v), best = Infinity;
    for (const w of walls) {
      if (w.way !== way) continue;
      const d = Math.abs(w.a[j]! - v), over = Math.min(Math.max(a[i2]!, b[i2]!), Math.max(w.a[i2]!, w.b[i2]!)) - Math.max(Math.min(a[i2]!, b[i2]!), Math.min(w.a[i2]!, w.b[i2]!));
      if (d <= w.t / 2 + 0.05 && over > 0.05 && d < best) { best = d; to = w.a[j]!; }
    }
    return { way, to };
  });
  const snapped = p.map((q, i): P2 => {
    const near = [line[(i + n - 1) % n], line[i]];
    return [near.find((l) => l?.way === 'v')?.to ?? r2(q[0]), near.find((l) => l?.way === 'h')?.to ?? r2(q[1])];
  });
  const ok = (r: P2[]) => r.length >= 3 && areaOf(r) >= 0.1 && !selfCrossing(r);
  let points = tidy(snapped, true);
  // snapping must not make another room of it
  if (!ok(points) || areaOf(points) > areaOf(p) * 1.5 + 0.5) points = tidy(p.map(([x, y]): P2 => [r2(x), r2(y)]), true);
  if (!ok(points)) return null;
  const b = box(points), rect = points.length === 4 && points.every((q) => (q[0] === b[0] || q[0] === b[2]) && (q[1] === b[1] || q[1] === b[3]));
  return { points, spec: rect ? { rects: [b] } : { points } };
}

function roofOf(e: XmlNode, storey: Place, plan: (p: P2) => P2, turn: number, walls: W[], tally: (k: LineKey) => void): Record<string, unknown> | null {
  const p = placeOf(e), c = readContour(e.attrs.customContour);
  if (!p || !c) return null;
  const at = inside(storey, p), local = tidy(c.points, true), ring = tidy(local.map((q) => plan(world(at, q))), true);
  if (ring.length < 3) return null;
  const b = box(ring), size = (b[2] - b[0]) * (b[3] - b[1]);
  if (Math.min(b[2] - b[0], b[3] - b[1]) < 0.3 || Math.max(b[2] - b[0], b[3] - b[1]) > MAX_SIZE) return null;
  const sides = products(e).filter((s) => cls(s) === 'RoofSide').map((s) => {
    const v = numbers(kid(s, 'roofAttributes')?.attrs._0, 2), o = numbers(s.attrs.roofBaseOri, 2), len = numbers(s.attrs.roofBaseLen, 1)?.[0];
    const g = o ? Math.atan2(o[1]! * at.sy, o[0]! * at.sx) + at.a + turn : null;
    return { kind: v?.[0], cot: v?.[1] ?? 0, along: g === null ? null : (Math.abs(Math.cos(g)) >= Math.abs(Math.sin(g)) ? 'x' : 'y') as 'x' | 'y', len };
  });
  const slopes = sides.filter((s) => s.kind === 0 && s.cot > 0.017 && s.cot < 60);
  if (!slopes.length || sides.some((s) => s.kind !== 0 && s.kind !== 1)) return null;
  let simple = areaOf(ring) < 0.97 * size;
  const pitches = slopes.map((s) => Math.atan(1 / s.cot) * 180 / Math.PI), pitch = pitches.reduce((a, v) => a + v, 0) / pitches.length;
  if (Math.max(...pitches) - Math.min(...pitches) > 1) simple = true;
  const out: Record<string, unknown> = { type: slopes.length === 1 ? 'shed' : slopes.length === 2 ? 'gable' : 'hip' };
  if (slopes.length === 2) {
    const [x, y] = slopes;
    if (x!.along && x!.along === y!.along) out.ridge = x!.along; else simple = true;
  } else if (slopes.length > 2 && (slopes.length !== 4 || sides.length !== 4)) simple = true;
  if (slopes.length === 1) {
    // its sides follow the outline's edges: the slope's edge is the low one, when length and direction agree
    const k = sides.indexOf(slopes[0]!), s = slopes[0]!;
    if (sides.length === ring.length && local.length === ring.length && k >= 0) {
      const a = ring[k]!, q = ring[(k + 1) % ring.length]!, way = Math.abs(q[0] - a[0]) >= Math.abs(q[1] - a[1]) ? 'x' : 'y';
      if (way === s.along && s.len !== undefined && Math.abs(dist(a, q) - s.len) < 0.1 * dist(a, q)) {
        out.low = way === 'x' ? ((a[1] + q[1]) / 2 < (b[1] + b[3]) / 2 ? 's' : 'n') : ((a[0] + q[0]) / 2 < (b[0] + b[2]) / 2 ? 'w' : 'e');
      }
    }
    tally('roofSide');
  }
  out.pitch = Math.round(Math.min(80, Math.max(2, pitch)) * 10) / 10;
  // an outline a little outside the outer walls on every side is the eaves' line: the walls, and an overhang
  const outer = walls.filter((w) => w.outer), h = outer.length ? box(outer.flatMap((w) => [w.a, w.b])) : null, t = Math.max(0, ...outer.map((w) => w.t)) / 2;
  const past = h ? [h[0] - t - b[0], h[1] - t - b[1], b[2] - h[2] - t, b[3] - h[3] - t] : [];
  if (past.length && past.every((v) => v > 0.05 && v < 1.5)) {
    out.rect = [r2(h![0]), r2(h![1]), r2(h![2]), r2(h![3])];
    out.overhang = r2(past.reduce((a, v) => a + v, 0) / 4);
  } else { out.rect = b.map(r2); out.overhang = 0.3; tally('overhang'); }
  if (simple) tally('roofShape');
  return out;
}

interface SiteOut { grade: number; plot: number[]; step: number; points: Record<string, unknown>[]; lines: Record<string, unknown>[]; paths: Record<string, unknown>[] }
/** The garden. The project's ground is at height 0; the house stands `level` over it. */
function siteOf(node: XmlNode | undefined, building: XmlNode, plan: (p: P2) => P2, house: [number, number, number, number], level: number, words: typeof WORDS, tally: (k: LineKey, n?: number) => void): SiteOut | null {
  const grade = r2(-level);
  const prods = node ? products(node) : [], aux = node ? products(node, 'auxiliaryProducts') : [];
  const terrain = prods.filter((e) => cls(e) === 'Terrain'), roads = prods.filter((e) => cls(e) === 'TerrainPathway'), isos = [...aux, ...prods].filter((e) => cls(e) === 'IsoGeoPath');
  // a building that is not on this site, or one floating or sunk, says nothing about the ground
  if (!node || !prods.includes(building) || grade > 0.5 || grade < -5 || roads.length + isos.length + terrain.length > MAX_LINES) { tally('ground', terrain.length); tally('farGround', roads.length + isos.length); return null; }
  const origin = placeOf(node) ?? HERE, far = 60;
  const near = (p: P2[]) => p.every(([x, y]) => x > house[0] - far && y > house[1] - far && x < house[2] + far && y < house[3] + far);
  const line = (e: XmlNode, contour: string | undefined): { at: Place; c: Outline; p: P2[] } | null => {
    const at = placeOf(e), c = at && readContour(contour);
    if (!c) return null;
    const w = inside(origin, at);
    return { at: w, c, p: c.points.map((q) => plan(world(w, q))) };
  };
  const round = (p: P2[]) => p.map(([x, y]): P2 => [r2(x), r2(y)]);
  const out: SiteOut = { grade, plot: [], step: 0.5, points: [], lines: [], paths: [] };
  const reach: P2[] = [[house[0] - 9, house[1] - 9], [house[2] + 9, house[3] + 9]];

  for (const e of roads) {
    const l = line(e, e.attrs.pathwayPath), width = numbers(e.attrs.pathwayWidth, 1)?.[0], p = l && tidy(round(simplify(l.p, 0.04)), false);
    if (!p || p.length < 2 || p.length > 300 || !near(p) || !width || width < 0.2 || width > 12) { tally('farGround'); continue; }
    out.paths.push({ type: 'path', name: nameOf(e) || words.path.replace('{n}', String(out.paths.length + 1)), points: p, width: r2(width) });
    reach.push(...p);
    tally('paths');
  }
  const kept: { h: number; p: P2[] }[] = [];
  for (const e of isos) {
    const l = line(e, e.attrs.isoPath), closed = e.attrs.isoPathClosed === '1' || !!l?.c.closed, p = l && tidy(round(simplify(l.p, 0.06)), false);
    if (p && closed && p.length > 1 && dist(p[0]!, p.at(-1)!) <= 0.05) p.pop();
    const h = l && r2(l.at.z), ring = p && (closed ? [...p, p[0]!] : p);
    if (!p || !ring || h === null || Math.abs(h) > 50 || p.length < (closed ? 3 : 2) || p.length > 300 || !near(p) || (closed && selfCrossing(p))
      || kept.some((k) => k.h !== h && cross(k.p, ring))) { tally('farGround'); continue; }
    kept.push({ h, p: ring });
    out.lines.push({ name: nameOf(e) || words.level.replace('{n}', String(out.lines.length + 1)), points: p, h, ...(closed ? { closed: true } : {}) });
    reach.push(...p);
    tally('levels');
  }
  // a ground area with heights along its edge: spot heights, the highest first, no closer than 2 m to each other and 1 m to a line
  const spots: { h: number; p: P2 }[] = [];
  for (const e of terrain) {
    const shape = descend(kid(e, 'representations'), 'shape2D'), l = line(e, shape), hs = kid(e, 'contourHeights');
    const n = Number(hs?.attrs.count), heights = l && Number.isInteger(n) && n > 1 && n <= MAX_POINTS ? Array.from({ length: n }, (_, k) => numbers(hs!.attrs[`_${k}`], 1)?.[0]) : [];
    if (!l || !heights.length || heights.some((h) => h === undefined || Math.abs(h) > 50) || heights.every((h) => Math.abs(h!) < 0.01)) { tally('ground'); continue; }
    l.p.forEach((p, i) => { const k = Math.round(l.c.at[i]!); if (Math.abs(k - l.c.at[i]!) < 1e-9) spots.push({ h: r2(l.at.z + heights[k % n]!), p: round([p])[0]! }); });
  }
  for (const s of spots.sort((a, b) => b.h - a.h)) {
    if (out.points.length >= 150 || !near([s.p]) || out.points.some((o) => dist(o.at as P2, s.p) < 2) || kept.some((k) => k.p.some((q, i) => i > 0 && offLine(k.p[i - 1]!, q, s.p) < 1))) continue;
    out.points.push({ at: s.p, h: s.h });
    reach.push(s.p);
  }
  tally('spots', out.points.length);
  const b = box(reach);
  out.plot = [Math.floor(b[0] - 1), Math.floor(b[1] - 1), Math.ceil(b[2] + 1), Math.ceil(b[3] + 1)];
  if (Math.max(out.plot[2]! - out.plot[0]!, out.plot[3]! - out.plot[1]!) > 40) out.step = 1;
  return out;
}
/** The first `key` found in an element's descendants. */
function descend(e: XmlNode | undefined, key: string): string | undefined {
  const todo = e ? [e] : [];
  for (let n = todo.pop(); n; n = todo.pop()) { if (n.attrs[key]) return n.attrs[key]; for (let i = n.kids.length - 1; i >= 0; i--) todo.push(n.kids[i]!); }
  return undefined;
}
const offLine = (a: P2, b: P2, p: P2) => { const L2 = dist(a, b) ** 2, u = L2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / L2)); return dist(p, [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]); };
/** Whether two lines cross or touch. */
function cross(p: P2[], q: P2[]): boolean {
  const side = (a: P2, b: P2, c: P2) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 1; i < p.length; i++) for (let j = 1; j < q.length; j++) {
    const [a, b, c, d] = [p[i - 1]!, p[i]!, q[j - 1]!, q[j]!];
    if (side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)) return true;
  }
  return false;
}
