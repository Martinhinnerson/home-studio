// A task's place in the model (its anchor) and its sketch: rectangles, free lines and short texts drawn
// on the model's surfaces. Both are plain data in house coordinates (metres, x east, y north, z up), so the
// task CLI can describe them without loading the house. Pure: shared by the store, the CLI and the editor.
//
// Sketch file (tasks/files/<id>-sketch.json):
//   { version: 1, strokes: [{ id, kind: rect|line|text, color, floor, points: [[x, y, z], ...], text?,
//     surface: { role, src?, uid?, normal: [nx, ny, nz], face?, wall?: { from: [x, y], to: [x, y], base } } }] }
// rect: its four corners in order; line: its points; text: one point. A wall surface carries the wall's
// plan line and its floor's level when it was drawn, so a stroke can be told "1.2 m from the wall's start".

export type P3 = [number, number, number];
export type P2 = [number, number];

export interface Anchor { floor: string; point: P3; target?: string }

export const STROKE_KINDS = ['rect', 'line', 'text'] as const;
export type StrokeKind = (typeof STROKE_KINDS)[number];
export type Face = 'inner' | 'outer' | 'left' | 'right' | 'top';

export interface Surface {
  role: string;                         // what was drawn on: wall, floor, room, ground, roof, item, …
  src?: string;                         // the house entry (ground.walls[2], ground.rooms[0], site.roofs[0])
  uid?: string;                         // an item's id
  normal: P3;
  face?: Face;
  wall?: { from: P2; to: P2; base: number };
}
export interface Stroke { id: string; kind: StrokeKind; color: string; floor: string; points: P3[]; text?: string; surface: Surface }
export interface Sketch { version: 1; strokes: Stroke[] }

export const MAX_STROKES = 300, MAX_POINTS = 2000, MAX_LABEL = 80, MAX_SKETCH_BYTES = 1024 * 1024;

export class SketchError extends Error {}

// ---- validation -----------------------------------------------------------------------------------

const r3 = (x: number) => Math.round(x * 1000) / 1000;
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e5;
const point3 = (v: unknown, what: string): P3 => {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(num)) throw new SketchError(`${what} must be three numbers`);
  return [r3(v[0]), r3(v[1]), r3(v[2])];
};
const point2 = (v: unknown, what: string): P2 => {
  if (!Array.isArray(v) || v.length !== 2 || !v.every(num)) throw new SketchError(`${what} must be two numbers`);
  return [r3(v[0]), r3(v[1])];
};
// Ids, srcs and uids are short names, never paths or markup.
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_ .:/[\]#-]{0,159}$/;
const name = (v: unknown, what: string): string => {
  const s = String(v ?? '').trim();
  if (!NAME.test(s)) throw new SketchError(`bad ${what}: ${JSON.stringify(v)}`);
  return s;
};
const optName = (v: unknown, what: string) => (v === undefined || v === null || v === '' ? undefined : name(v, what));

/** A clean anchor, or undefined for none; throws on a malformed one. */
export function cleanAnchor(a: unknown): Anchor | undefined {
  if (a === undefined || a === null) return undefined;
  if (typeof a !== 'object' || Array.isArray(a)) throw new SketchError('anchor must be an object');
  const o = a as Record<string, unknown>;
  const target = optName(o.target, 'anchor target');
  return { floor: name(o.floor, 'anchor floor'), point: point3(o.point, 'anchor point'), ...(target ? { target } : {}) };
}

function cleanSurface(v: unknown): Surface {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SketchError('a stroke needs its surface');
  const o = v as Record<string, any>;
  const n = point3(o.normal, 'surface normal');
  const len = Math.hypot(...n);
  if (len < 0.5 || len > 1.5) throw new SketchError('surface normal must be a unit vector');
  const out: Surface = { role: name(o.role, 'surface role'), normal: n.map((x) => r3(x / len)) as P3 };
  const src = optName(o.src, 'surface src'), uid = optName(o.uid, 'surface uid');
  if (src) out.src = src;
  if (uid) out.uid = uid;
  if (o.face !== undefined) {
    if (!['inner', 'outer', 'left', 'right', 'top'].includes(o.face)) throw new SketchError(`bad face: ${JSON.stringify(o.face)}`);
    out.face = o.face;
  }
  if (o.wall !== undefined) {
    const w = o.wall ?? {};
    if (!num(w.base)) throw new SketchError('wall base must be a number');
    out.wall = { from: point2(w.from, 'wall from'), to: point2(w.to, 'wall to'), base: r3(w.base) };
  }
  return out;
}

function cleanStroke(v: unknown, i: number): Stroke {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SketchError(`stroke ${i} must be an object`);
  const o = v as Record<string, any>;
  if (!STROKE_KINDS.includes(o.kind)) throw new SketchError(`stroke ${i}: kind must be rect, line or text`);
  const color = String(o.color ?? '');
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new SketchError(`stroke ${i}: colour must be #rrggbb`);
  if (!Array.isArray(o.points) || o.points.length > MAX_POINTS) throw new SketchError(`stroke ${i}: points must be a list of at most ${MAX_POINTS}`);
  const points = o.points.map((p: unknown) => point3(p, `stroke ${i} point`));
  const need = o.kind === 'rect' ? points.length === 4 : o.kind === 'text' ? points.length === 1 : points.length >= 2;
  if (!need) throw new SketchError(`stroke ${i}: a ${o.kind} needs ${o.kind === 'rect' ? 'four corners' : o.kind === 'text' ? 'one point' : 'two points or more'}`);
  const out: Stroke = { id: name(o.id, 'stroke id'), kind: o.kind, color: color.toLowerCase(), floor: name(o.floor, 'stroke floor'), points, surface: cleanSurface(o.surface) };
  if (o.kind === 'text') {
    const t = typeof o.text === 'string' ? o.text.replace(/\s+/g, ' ').trim() : '';
    if (!t || t.length > MAX_LABEL) throw new SketchError(`stroke ${i}: a text needs 1–${MAX_LABEL} characters`);
    out.text = t;
  }
  return out;
}

/** A clean sketch; throws SketchError on anything malformed or too large. */
export function cleanSketch(v: unknown): Sketch {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SketchError('sketch must be an object');
  const o = v as Record<string, unknown>;
  if (o.version !== undefined && o.version !== 1) throw new SketchError('unknown sketch version');
  if (!Array.isArray(o.strokes) || o.strokes.length > MAX_STROKES) throw new SketchError(`strokes must be a list of at most ${MAX_STROKES}`);
  const s: Sketch = { version: 1, strokes: o.strokes.map(cleanStroke) };
  if (JSON.stringify(s).length > MAX_SKETCH_BYTES) throw new SketchError('sketch too large');
  return s;
}

// ---- description ----------------------------------------------------------------------------------

const m = (x: number) => (Math.round(x * 100) / 100).toString();
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len3 = (v: P3) => Math.hypot(v[0], v[1], v[2]);

/** A point on a wall surface as (along the wall from its start, height above the floor's level). */
export function wallLocal(w: NonNullable<Surface['wall']>, p: P3): { along: number; up: number } {
  const dx = w.to[0] - w.from[0], dy = w.to[1] - w.from[1], L = Math.hypot(dx, dy) || 1;
  return { along: ((p[0] - w.from[0]) * dx + (p[1] - w.from[1]) * dy) / L, up: p[2] - w.base };
}

function where(s: Surface): string {
  const what = s.wall ? 'wall' : s.role === 'room' ? 'floor of room' : s.role;
  const id = s.src ?? s.uid;
  const face = s.face && s.face !== 'top' ? ` (${s.face} face)` : '';
  return `${what}${id ? ' ' + id : ''}${face}`;
}

/** One line for an agent: what, on which surface, how big and where. */
export function describeStroke(s: Stroke): string {
  const sf = s.surface, p = s.points;
  const head = s.kind === 'text' ? `text "${s.text}"` : s.kind;
  let size = '', at: string;
  if (s.kind === 'rect') size = `${m(len3(sub(p[1], p[0])))} × ${m(len3(sub(p[3], p[0])))} m`;
  else if (s.kind === 'line') {
    let L = 0;
    for (let i = 1; i < p.length; i++) L += len3(sub(p[i], p[i - 1]));
    size = `${m(L)} m long`;
  }
  if (sf.wall) {
    const loc = p.map((q) => wallLocal(sf.wall!, q));
    const a0 = Math.min(...loc.map((l) => l.along)), u0 = Math.min(...loc.map((l) => l.up));
    at = `at ${m(a0)} m from start, ${m(u0)} m up`;
  } else if (Math.abs(sf.normal[2]) > 0.9) {
    const x0 = Math.min(...p.map((q) => q[0])), y0 = Math.min(...p.map((q) => q[1]));
    at = `at x ${m(x0)}, y ${m(y0)}`;
  } else {
    const c = p.reduce((acc, q) => [acc[0] + q[0] / p.length, acc[1] + q[1] / p.length, acc[2] + q[2] / p.length] as P3, [0, 0, 0] as P3);
    at = `centred at x ${m(c[0])}, y ${m(c[1])}, z ${m(c[2])}`;
  }
  return `${head} on ${where(sf)} [${s.floor}], ${size ? size + ' ' : ''}${at}, ${s.color}`;
}

export function describeAnchor(a: Anchor): string {
  return `${a.target ? a.target + ' ' : ''}at x ${m(a.point[0])}, y ${m(a.point[1])}, z ${m(a.point[2])} [${a.floor}]`;
}
