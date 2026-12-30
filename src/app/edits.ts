// The edits the editor's tools make to the house file, through HouseDocument so comments and order
// survive. Each takes the document and works on the house file's own keys (a wall's from/to and
// openings[].offset, a room's rects or points, an item's at/rot). Tested in test/app-edits.test.ts.

import { roomOutline } from '../geom/room-geometry.ts';
import type { Path } from './document.ts';
import { arcOf } from '../geom/arc.ts';
import { project, r3, type P, type WallLine } from './snap.ts';

/** What the edits need of a HouseDocument. */
export interface Doc {
  raw(): any;
  get(path: Path): unknown;
  set(path: Path, value: unknown): void;
  insert(path: Path, index: number, value: unknown): void;
  remove(path: Path): void;
  pathOf(src: string): Path;
  findItem(uid: string): { path: Path; item: any } | null;
  moveItem(uid: string, at: number[], rot?: number): void;
  setWallLine(src: string, from: [number, number], to: [number, number]): void;
}

const DEF = { wall: 0.12, outer_wall: 0.3, door_width: 0.9, window_width: 1.2 };

export function floorId(raw: any, fi: number): string {
  return String(raw?.floors?.[fi]?.id ?? `floor${fi}`);
}

export function floorSetting(raw: any, fi: number, key: string, fallback: number): number {
  const f = raw?.floors?.[fi] ?? {};
  return typeof f[key] === 'number' ? f[key] : typeof raw?.defaults?.[key] === 'number' ? raw.defaults[key] : fallback;
}

/** A wall's centre line from the house file: `{from, to}` or the short form `[x0, y0, x1, y1]`. */
export function wallLine(w: any): [P, P] | null {
  if (Array.isArray(w) && w.length >= 4) return [[+w[0], +w[1]], [+w[2], +w[3]]];
  if (w && Array.isArray(w.from) && Array.isArray(w.to)) return [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]];
  return null;
}

/** The walls of floor fi as lines, for snapping and picking. */
export function floorWalls(raw: any, fi: number): WallLine[] {
  const f = raw?.floors?.[fi];
  const id = floorId(raw, fi);
  const out: WallLine[] = [];
  (f?.walls ?? []).forEach((w: any, i: number) => {
    const l = wallLine(w);
    if (!l) return;
    const outer = !Array.isArray(w) && !!w.outer;
    const thickness = (!Array.isArray(w) && typeof w.thickness === 'number') ? w.thickness
      : floorSetting(raw, fi, outer ? 'outer_wall' : 'wall', outer ? DEF.outer_wall : DEF.wall);
    const bulge = Array.isArray(w) ? 0 : Number(w.bulge ?? 0), curved = Number.isFinite(bulge) && Math.abs(bulge) > 1e-6 && len(l[0], l[1]) > 1e-6;
    out.push({ src: `${id}.walls[${i}]`, index: i, from: l[0], to: l[1], thickness, outer, ...(curved ? { arc: arcOf(l[0], l[1], bulge) } : {}) });
  });
  return out;
}

const len = (a: P, b: P): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const same = (a: P, b: P): boolean => Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4;
const rp = (p: P): P => [r3(p[0]), r3(p[1])];

// --- walls ------------------------------------------------------------------------------------

export function addWall(doc: Doc, fi: number, from: P, to: P, opts: { outer?: boolean; thickness?: number } = {}): string {
  if (len(from, to) < 0.01) throw new Error('a wall needs two different points');
  const raw = doc.raw();
  const walls = raw?.floors?.[fi]?.walls;
  const entry: Record<string, unknown> = { from: rp(from), to: rp(to) };
  if (opts.outer) entry.outer = true;
  if (opts.thickness) entry.thickness = opts.thickness;
  const n = Array.isArray(walls) ? walls.length : 0;
  doc.insert(['floors', fi, 'walls'], n, entry);
  return `${floorId(raw, fi)}.walls[${n}]`;
}

/** Every wall end on floor fi that sits at p (corners joined to it). */
function endsAt(raw: any, fi: number, p: P, except: string): { src: string; end: 'from' | 'to' }[] {
  const out: { src: string; end: 'from' | 'to' }[] = [];
  for (const w of floorWalls(raw, fi)) {
    if (w.src === except) continue;
    if (same(w.from, p)) out.push({ src: w.src, end: 'from' });
    if (same(w.to, p)) out.push({ src: w.src, end: 'to' });
  }
  return out;
}

function floorOfSrc(raw: any, src: string): number {
  const id = src.split('.')[0];
  const fi = (raw?.floors ?? []).findIndex((f: any, k: number) => String(f?.id ?? `floor${k}`) === id);
  if (fi < 0) throw new Error(`no floor for ${src}`);
  return fi;
}

/** Keep a wall's openings on it after it changed length: offsets that no longer fit are pulled in. */
function fitOpenings(doc: Doc, src: string, newLen: number, shift = 0): void {
  const path = doc.pathOf(src);
  const w = doc.get(path) as any;
  if (!w || Array.isArray(w) || !Array.isArray(w.openings)) return;
  w.openings.forEach((op: any, i: number) => {
    if (!op) return;
    const width = op.width ?? DEF.window_width;
    const off = op.offset ?? 0;
    const next = r3(Math.max(0, Math.min(newLen - width, off + shift)));
    if (Math.abs(next - off) > 1e-6) doc.set([...path, 'openings', i, 'offset'], next);
  });
}

/** Move one end of a wall; ends of other walls joined at that corner go along (connected). */
export function moveWallEnd(doc: Doc, src: string, end: 'from' | 'to', p: P, connected = true): void {
  const raw = doc.raw();
  const fi = floorOfSrc(raw, src);
  const w = floorWalls(raw, fi).find((x) => x.src === src);
  if (!w) throw new Error(`no wall ${src}`);
  const old = end === 'from' ? w.from : w.to;
  const others = connected ? endsAt(raw, fi, old, src) : [];
  const nf = end === 'from' ? rp(p) : w.from, nt = end === 'to' ? rp(p) : w.to;
  if (len(nf, nt) < 0.01) throw new Error('a wall needs two different points');
  // openings are measured from `from`: moving `from` along the wall keeps them where they are
  const shift = end === 'from' ? -project(nf, w).t : 0;
  doc.setWallLine(src, nf, nt);
  fitOpenings(doc, src, len(nf, nt), shift);
  for (const o of others) moveEndOnly(doc, fi, o.src, o.end, rp(p));
}

function moveEndOnly(doc: Doc, fi: number, src: string, end: 'from' | 'to', p: P): void {
  const w = floorWalls(doc.raw(), fi).find((x) => x.src === src)!;
  const nf = end === 'from' ? p : w.from, nt = end === 'to' ? p : w.to;
  if (len(nf, nt) < 0.01) return;
  const shift = end === 'from' ? -project(nf, w).t : 0;
  doc.setWallLine(src, nf, nt);
  fitOpenings(doc, src, len(nf, nt), shift);
}

/** Move a whole wall by d; its openings go with it, and the walls joined to its ends stretch. */
export function moveWall(doc: Doc, src: string, d: P, connected = true): void {
  const raw = doc.raw();
  const fi = floorOfSrc(raw, src);
  const w = floorWalls(raw, fi).find((x) => x.src === src);
  if (!w) throw new Error(`no wall ${src}`);
  const nf = rp([w.from[0] + d[0], w.from[1] + d[1]]), nt = rp([w.to[0] + d[0], w.to[1] + d[1]]);
  const a = connected ? endsAt(raw, fi, w.from, src) : [];
  const b = connected ? endsAt(raw, fi, w.to, src) : [];
  doc.setWallLine(src, nf, nt);
  for (const o of a) moveEndOnly(doc, fi, o.src, o.end, nf);
  for (const o of b) moveEndOnly(doc, fi, o.src, o.end, nt);
}

/** A short-form wall `[x0, y0, x1, y1]` becomes `{from, to}` so it can take more keys. */
export function expandWall(doc: Doc, src: string): Path {
  const path = doc.pathOf(src);
  const w = doc.get(path);
  if (Array.isArray(w)) {
    const l = wallLine(w)!;
    doc.set(path, { from: l[0], to: l[1] });
  }
  return path;
}

// --- openings ---------------------------------------------------------------------------------

/** The opening of a wall (house file) that covers t metres from its `from`, if any. `skip`: openings to
 *  pass over, that are not in the house as it is shown (#935). */
export function openingAt(wall: any, t: number, defaults = DEF, skip?: (i: number) => boolean): number {
  const ops = Array.isArray(wall) ? [] : (wall?.openings ?? []);
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || skip?.(i)) continue;
    const width = op.width ?? (op.type === 'door' ? defaults.door_width : defaults.window_width);
    const off = op.offset ?? 0;
    if (t >= off - 0.02 && t <= off + width + 0.02) return i;
  }
  return -1;
}

/** The window of a wall whose blind, curtain or shutter is at t metres along it: the nearest that has one, as a curtain
 *  drawn back hangs beside its window. -1 when none has. */
export function coveringAt(wall: any, t: number, defaults = DEF, skip?: (i: number) => boolean): number {
  const ops: any[] = Array.isArray(wall) ? [] : (wall?.openings ?? []);
  let best = -1, far = Infinity;
  ops.forEach((op, i) => {
    if (!op?.covering || skip?.(i)) return;
    const from = op.offset ?? 0, away = Math.max(from - t, t - from - (op.width ?? (op.type === 'door' ? defaults.door_width : defaults.window_width)), 0);
    if (away < far) [best, far] = [i, away];
  });
  return best;
}

function uniqueDoorName(raw: any): string {
  const names = new Set<string>();
  for (const f of raw?.floors ?? [])
    for (const w of f?.walls ?? []) for (const op of (Array.isArray(w) ? [] : w?.openings ?? [])) if (op?.door?.name) names.add(String(op.door.name));
  for (let i = 1; ; i++) if (!names.has(`Door ${i}`)) return `Door ${i}`;
}

/** Add a window, door or opening centred t metres along the wall. Returns its index. */
export function addOpening(doc: Doc, src: string, t: number, kind: 'window' | 'door' | 'open', width?: number): number {
  const raw = doc.raw();
  const fi = floorOfSrc(raw, src);
  const w = floorWalls(raw, fi).find((x) => x.src === src);
  if (!w) throw new Error(`no wall ${src}`);
  const L = len(w.from, w.to);
  const wd = width ?? (kind === 'door' ? floorSetting(raw, fi, 'door_width', DEF.door_width) : kind === 'open' ? 1.0 : floorSetting(raw, fi, 'window_width', DEF.window_width));
  const ww = Math.min(wd, L);
  const offset = r3(Math.max(0, Math.min(L - ww, t - ww / 2)));
  const path = expandWall(doc, src);
  const ops = ((doc.get(path) as any)?.openings ?? []) as any[];
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    const ow = o?.width ?? (o?.type === 'door' ? DEF.door_width : DEF.window_width);
    if (offset < (o?.offset ?? 0) + ow && offset + ww > (o?.offset ?? 0)) throw new Error('there is already an opening there');
  }
  const entry: Record<string, unknown> = { type: kind, offset, width: r3(ww) };
  if (kind === 'door') entry.door = { name: uniqueDoorName(raw), hinge: 'start', opens: Math.abs(w.to[1] - w.from[1]) < 1e-6 ? 'n' : Math.abs(w.to[0] - w.from[0]) < 1e-6 ? 'e' : 'left' };
  let at = ops.findIndex((o) => (o?.offset ?? 0) > offset);
  if (at < 0) at = ops.length;
  doc.insert([...path, 'openings'], at, entry);
  return at;
}

/** Slide an opening so that its centre is t metres along the wall (kept on the wall). */
export function moveOpening(doc: Doc, src: string, index: number, t: number): void {
  const raw = doc.raw();
  const fi = floorOfSrc(raw, src);
  const w = floorWalls(raw, fi).find((x) => x.src === src)!;
  const path = doc.pathOf(src);
  const op = doc.get([...path, 'openings', index]) as any;
  if (!op) throw new Error(`no opening ${index} on ${src}`);
  const width = op.width ?? (op.type === 'door' ? DEF.door_width : DEF.window_width);
  const offset = r3(Math.max(0, Math.min(len(w.from, w.to) - width, t - width / 2)));
  doc.set([...path, 'openings', index, 'offset'], offset);
}

// --- rooms, finishes, items -------------------------------------------------------------------

function uniqueRoomKey(raw: any, fi: number): string {
  const keys = new Set((raw?.floors?.[fi]?.rooms ?? []).map((r: any) => String(r?.key)));
  for (let i = 1; ; i++) if (!keys.has(`room${i}`)) return `room${i}`;
}

export function addRoom(doc: Doc, fi: number, shape: { rect: [number, number, number, number] } | { points: P[] }, opts: { name?: string; floor?: string } = {}): string {
  const raw = doc.raw();
  const key = uniqueRoomKey(raw, fi);
  const entry: Record<string, unknown> = { key, name: opts.name ?? `Room ${key.slice(4)}` };
  if ('rect' in shape) {
    const [x0, y0, x1, y1] = shape.rect;
    const r = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)].map(r3);
    if (!r.every(Number.isFinite)) throw new Error('invalid room coordinate');
    if (r3(r[2] - r[0]) < 0.05 || r3(r[3] - r[1]) < 0.05) throw new Error('the room is too small');
    entry.rects = [r];
  } else {
    entry.points = roomOutline(shape.points.map(rp)).points;
  }
  entry.floor = opts.floor ?? 'wood_floor';
  const n = (raw?.floors?.[fi]?.rooms ?? []).length;
  doc.insert(['floors', fi, 'rooms'], n, entry);
  return `${floorId(raw, fi)}.rooms[${n}]`;
}

/** Paint one face of a wall: its `finish:` for that side (the wall's own property). */
export function setFinish(doc: Doc, src: string, side: string, material: string | null): void {
  const path = expandWall(doc, src);
  const w = doc.get(path) as any;
  const finish = { ...(w?.finish ?? {}) };
  if (material == null) delete finish[side];
  else finish[side] = material;
  if (Object.keys(finish).length) doc.set([...path, 'finish'], finish);
  else if (w?.finish) doc.remove([...path, 'finish']);
}

export function setRoomFloor(doc: Doc, src: string, material: string | null): void {
  doc.set([...doc.pathOf(src), 'floor'], material);
}

/** An item's centre (from `at` or `rect`) and its turn. */
export function itemPlace(it: any): { at: P; rot: number } | null {
  if (Array.isArray(it?.at)) return { at: [+it.at[0], +it.at[1]], rot: +(it.rot ?? 0) };
  if (Array.isArray(it?.rect)) return { at: [(it.rect[0] + it.rect[2]) / 2, (it.rect[1] + it.rect[3]) / 2], rot: +(it.rot ?? 0) };
  return null;
}

/** An item's footprint [w, d] (unturned). */
export function itemSize(it: any): [number, number] {
  if (it?.kind === 'listening') return [0.22, 0.22];     // only its symbol (#325)
  if (Array.isArray(it?.rect)) return [Math.abs(it.rect[2] - it.rect[0]), Math.abs(it.rect[3] - it.rect[1])];
  if (Array.isArray(it?.size)) return [+it.size[0] || 0.5, +(it.size[1] ?? it.size[0]) || 0.5];
  if (typeof it?.r === 'number') return [it.r * 2, it.r * 2];
  return [0.5, 0.5];
}

export function moveItem(doc: Doc, uid: string, at: P, rot?: number): void {
  doc.moveItem(uid, rp(at), rot === undefined ? undefined : normRot(rot));
}

export const normRot = (r: number): number => { let v = ((r % 360) + 360) % 360; if (v > 180) v -= 360; return r3(v); };

/** Turn an item by deg (R turns it 90°). */
export function turnItem(doc: Doc, uid: string, deg: number): void {
  const hit = doc.findItem(uid);
  if (!hit) throw new Error(`no item ${uid}`);
  const place = itemPlace(hit.item);
  if (!place) return;
  if (Array.isArray(hit.item.rect) && !hit.item.at && Math.abs(deg) % 180 === 90) {
    // a rect has no turn: swap its sides about the centre
    const [w, d] = itemSize(hit.item);
    const [cx, cy] = place.at;
    doc.set([...hit.path, 'rect'], [cx - d / 2, cy - w / 2, cx + d / 2, cy + w / 2].map(r3));
    return;
  }
  doc.set([...hit.path, 'rot'], normRot(place.rot + deg));
}

/** Remove whatever a selection points at. */
export function removeAt(doc: Doc, path: Path): void {
  doc.remove(path);
}
