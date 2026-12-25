// H2 (#261) · Assisted reality capture, first slice: read a supported scan and register it into project coordinates.
// Supported: a room-scan JSON (schema in docs/agent-guide.md "Assisted reality capture") and a plain measured-plan CSV of
// wall segments; an Apple RoomPlan CapturedRoom/CapturedStructure JSON (src/io/roomplan.ts, #389). Pure: text in, `Capture` out; nothing touches the house here. Images and other scan formats are not read yet.
import { fitSimilarity, isUnits, UNIT_FACTOR, type Units } from './registration.ts';
import { isRoomPlan, parseRoomPlan } from './roomplan.ts';

export type P2 = [number, number];
export class CaptureError extends Error {}
export interface Src { file: string; kind: 'wall' | 'opening' | 'object'; index: number }
/** `story`: the scan's storey (RoomPlan; 0 the lowest scanned), mapped to a house floor by suggestAll */
export interface CapWall { from: P2; to: P2; height?: number; thickness?: number; confidence: number; story?: number; src: Src }
export interface CapOpening { type: 'door' | 'window' | 'open'; wall: number; /** centre, project coordinates */ at: P2; width: number; height?: number; sill?: number; confidence: number; story?: number; src: Src }
/** `up`: for stairs, the plan direction (degrees) one walks up */
export interface CapObject { category: string; at: P2; size: [number, number, number]; rot: number; up?: number; confidence: number; story?: number; src: Src }
/** A labelled place in the scan (RoomPlan `sections`: livingRoom, bedroom, ...) that names the room around it. */
export interface CapSection { label: string; at: P2; story?: number }
export interface Capture { file: string; format: 'room-scan' | 'plan-csv' | 'roomplan' | 'plan-image'; floor?: string; sections?: CapSection[];
  /** per storey, the height of its floor in the scan (RoomPlan: the lowest wall bottom), metres: the vertical pitch between storeys */
  levels?: Record<number, number>; walls: CapWall[]; openings: CapOpening[]; objects: CapObject[]; warnings: string[]; alignment: { rotate: number; translate: P2; scale: number; rms?: number } }
export interface Align { rotate?: number; dx?: number; dy?: number; controls?: { scan: P2; project: P2 }[] }
export interface ImportOptions { file?: string; units?: Units; align?: Align }

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const bad = (what: string, why: string): never => { throw new CaptureError(`${what}: ${why}`); };
const num = (v: unknown, what: string, opt = false): number => {
  if (v === undefined || v === null) { if (opt) return NaN; bad(what, 'is missing'); }
  if (typeof v !== 'number' || !Number.isFinite(v)) bad(what, `must be a number, got ${JSON.stringify(v)}`);
  return v as number;
};
const pt = (v: unknown, what: string): P2 => { if (!Array.isArray(v) || v.length !== 2) bad(what, 'must be [x, y]'); return [num((v as any)[0], what + '[0]'), num((v as any)[1], what + '[1]')]; };
const conf = (v: unknown, what: string, dflt: number, warnings: string[]): number => {
  if (v === undefined || v === null) { warnings.push(`${what}: no confidence, assumed ${dflt}`); return dflt; }
  const c = num(v, what + '.confidence');
  if (c < 0 || c > 1) bad(what + '.confidence', 'must be between 0 and 1');
  return c;
};

/** Parse a scan or plan file into scan-local coordinates (metres, not yet registered). */
export function parseCapture(text: string, opts: ImportOptions = {}): Capture {
  const file = opts.file ?? 'scan';
  const t = text.trim();
  let j: unknown;
  if (t.startsWith('{')) try { j = JSON.parse(t); } catch { /* parseScan reports it */ }
  const cap = isRoomPlan(j) ? parseRoomPlan(t, { file }) : t.startsWith('{') ? parseScan(t, file, opts) : parsePlan(t, file, opts);
  if (!cap.walls.length) bad(file, 'has no walls');
  return register(cap, opts.align);
}

function parseScan(t: string, file: string, opts: ImportOptions): Capture {
  let j: any;
  try { j = JSON.parse(t); } catch (e) { return bad(file, `is not valid JSON (${(e as Error).message})`); }
  if (!isObj(j) || j.format !== 'room-scan') bad(file, 'is neither a room-scan file ("format": "room-scan") nor an Apple RoomPlan export');
  if (j.version !== undefined && j.version !== 1) bad(file, `room-scan version ${j.version} is not supported (1)`);
  const units = j.units ?? opts.units ?? 'm';
  if (!isUnits(units)) bad('units', `${units} is not m, mm, cm or ft`);
  const k = UNIT_FACTOR[units as Units], warnings: string[] = [];
  const walls: CapWall[] = [], scanWalls: { from: P2; to: P2 }[] = [];
  if (!Array.isArray(j.walls)) bad('walls', 'must be a list');
  j.walls.forEach((w: any, i: number) => {
    const n = `walls[${i}]`;
    if (!isObj(w)) bad(n, 'must be an object');
    const a = pt(w.from, n + '.from'), b = pt(w.to, n + '.to');
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) * k < 0.05) bad(n, 'is shorter than 5 cm');
    const h = num(w.height, n + '.height', true), th = num(w.thickness, n + '.thickness', true);
    scanWalls.push({ from: a, to: b });
    walls.push({ from: [a[0] * k, a[1] * k], to: [b[0] * k, b[1] * k], ...(h === h ? { height: h * k } : {}), ...(th === th ? { thickness: th * k } : {}), confidence: conf(w.confidence, n, 0.5, warnings), src: { file, kind: 'wall', index: i } });
  });
  const openings: CapOpening[] = [];
  (j.openings ?? []).forEach((o: any, i: number) => {
    const n = `openings[${i}]`;
    if (!isObj(o)) bad(n, 'must be an object');
    if (!['door', 'window', 'open'].includes(o.type)) bad(n + '.type', 'is door, window or open');
    const wi = num(o.wall, n + '.wall');
    if (!Number.isInteger(wi) || wi < 0 || wi >= walls.length) bad(n + '.wall', `is not a wall index (0..${walls.length - 1})`);
    const w = walls[wi], len = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
    const width = num(o.width, n + '.width') * k, off = num(o.offset, n + '.offset') * k;
    if (width <= 0) bad(n + '.width', 'must be positive');
    if (off < 0 || off + width > len + 0.05) bad(n + '.offset', `puts the opening outside its wall (${r4(len)} m long)`);
    const c = off + width / 2, ux = (w.to[0] - w.from[0]) / len, uy = (w.to[1] - w.from[1]) / len;
    const h = num(o.height, n + '.height', true), s = num(o.sill, n + '.sill', true);
    openings.push({ type: o.type, wall: wi, at: [w.from[0] + ux * c, w.from[1] + uy * c], width, ...(h === h ? { height: h * k } : {}), ...(s === s ? { sill: s * k } : {}), confidence: conf(o.confidence, n, 0.5, warnings), src: { file, kind: 'opening', index: i } });
  });
  const objects: CapObject[] = [];
  (j.objects ?? []).forEach((o: any, i: number) => {
    const n = `objects[${i}]`;
    if (!isObj(o) || typeof o.category !== 'string' || !o.category) bad(n + '.category', 'is missing');
    const box = o.box;
    if (!isObj(box)) bad(n + '.box', 'needs {center: [x, y], size: [w, d, h]}');
    const c = pt(box.center, n + '.box.center');
    if (!Array.isArray(box.size) || box.size.length < 2 || box.size.length > 3) bad(n + '.box.size', 'must be [width, depth, height]');
    const sz = (box.size as number[]).map((v, q) => num(v, `${n}.box.size[${q}]`) * k);
    if (sz.some((v) => v <= 0)) bad(n + '.box.size', 'must be positive');
    objects.push({ category: o.category.toLowerCase(), at: [c[0] * k, c[1] * k], size: [sz[0], sz[1], sz[2] ?? 0], rot: o.rotation === undefined ? 0 : num(o.rotation, n + '.rotation'), confidence: conf(o.confidence, n, 0.5, warnings), src: { file, kind: 'object', index: i } });
  });
  const cap: Capture = { file, format: 'room-scan', ...(typeof j.floor === 'string' ? { floor: j.floor } : {}), walls, openings, objects, warnings, alignment: { rotate: 0, translate: [0, 0], scale: 1 } };
  if (!opts.align?.controls && Array.isArray(j.controls)) (cap as any).fileControls = j.controls.map((c: any, i: number) => ({ scan: pt(c?.scan, `controls[${i}].scan`).map((v) => v * k) as P2, project: pt(c?.project, `controls[${i}].project`) }));
  return cap;
}

/** `x1,y1,x2,y2[,thickness[,confidence]]` per line, or with a header naming the columns (x1,y1,x2,y2,thickness,height,confidence). */
function parsePlan(t: string, file: string, opts: ImportOptions): Capture {
  const k = UNIT_FACTOR[opts.units ?? 'm'], warnings: string[] = [];
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  let cols = ['x1', 'y1', 'x2', 'y2', 'thickness', 'confidence'];
  if (lines.length && /[A-Za-z]/.test(lines[0])) cols = lines.shift()!.split(/[,;\t]/).map((c) => c.trim().toLowerCase());
  for (const need of ['x1', 'y1', 'x2', 'y2']) if (!cols.includes(need)) bad(file, `header needs a ${need} column`);
  const walls: CapWall[] = [];
  lines.forEach((l, i) => {
    const cells = l.split(/[,;\t]/).map((c) => c.trim()), n = `${file} line ${i + 1}`;
    const get = (c: string) => { const q = cols.indexOf(c); return q < 0 || cells[q] === undefined || cells[q] === '' ? undefined : Number(cells[q]); };
    const v = (c: string, opt = false) => { const x = get(c); if (x === undefined) { if (opt) return NaN; bad(n, `${c} is missing`); } if (!Number.isFinite(x)) bad(n, `${c} is not a number`); return x as number; };
    const a: P2 = [v('x1') * k, v('y1') * k], b: P2 = [v('x2') * k, v('y2') * k];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.05) bad(n, 'segment is shorter than 5 cm');
    const th = v('thickness', true), h = v('height', true), c = v('confidence', true);
    if (c === c && (c < 0 || c > 1)) bad(n, 'confidence must be between 0 and 1');
    walls.push({ from: a, to: b, ...(th === th ? { thickness: th * k } : {}), ...(h === h ? { height: h * k } : {}), confidence: c === c ? c : 1, src: { file, kind: 'wall', index: i } });
  });
  return { file, format: 'plan-csv', walls, openings: [], objects: [], warnings, alignment: { rotate: 0, translate: [0, 0], scale: 1 } };
}

/** Map scan coordinates into project coordinates: control points (similarity fit, no scale change) or rotate-about-origin then translate. */
function register(cap: Capture, align: Align = {}): Capture {
  const controls = align.controls ?? (cap as any).fileControls as { scan: P2; project: P2 }[] | undefined;
  delete (cap as any).fileControls;
  let rotate = align.rotate ?? 0, translate: P2 = [align.dx ?? 0, align.dy ?? 0], scale = 1, rms: number | undefined;
  if (controls?.length) {
    if (align.rotate !== undefined || align.dx !== undefined || align.dy !== undefined) bad('align', 'give control points or rotate/dx/dy, not both');
    if (controls.length < 2) bad('align', 'control points need at least 2');
    const fit = fitSimilarity(controls.map((c) => ({ survey: c.scan, local: c.project })), { rigid: true });
    ({ rotation: rotate, translate, scale } = fit.transform); rms = fit.rms;
    if (fit.max > 0.05) cap.warnings.push(`control points fit to ${r4(fit.max)} m at worst (rms ${r4(fit.rms)} m): check them`);
  }
  const a = rotate * Math.PI / 180, c = Math.cos(a) * scale, s = Math.sin(a) * scale;
  const f = (p: P2): P2 => [r4(c * p[0] - s * p[1] + translate[0]), r4(s * p[0] + c * p[1] + translate[1])];
  for (const w of cap.walls) { w.from = f(w.from); w.to = f(w.to); }
  for (const o of cap.openings) o.at = f(o.at);
  for (const o of cap.objects) { o.at = f(o.at); o.rot = r4(o.rot + rotate); if (o.up !== undefined) o.up = r4(o.up + rotate); }
  for (const x of cap.sections ?? []) x.at = f(x.at);
  cap.alignment = { rotate: r4(rotate), translate: [r4(translate[0]), r4(translate[1])], scale: r4(scale), ...(rms !== undefined ? { rms } : {}) };
  return cap;
}

/** A copy of a capture turned about the origin (degrees) and then moved (metres). */
export const placeCapture = (cap: Capture, rotate: number, dx: number, dy: number): Capture => register(structuredClone(cap), { rotate, dx, dy });

/** `--control sx,sy=px,py` */
export function parseControl(s: string): { scan: P2; project: P2 } {
  const m = /^(-?[\d.]+),(-?[\d.]+)=(-?[\d.]+),(-?[\d.]+)$/.exec(s.trim());
  if (!m) throw new CaptureError(`--control '${s}': use scanX,scanY=projectX,projectY`);
  return { scan: [+m[1], +m[2]], project: [+m[3], +m[4]] };
}
