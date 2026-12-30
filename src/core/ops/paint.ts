// paint (#1004): one command for the colour of one part of anything, as far as asked. Paint, Properties, the command line
// and agents all use it. It writes only keys the house file already has, on the things themselves (never on a component
// they share), and `material: null` takes the key away again.
//
// What counts as alike, for `reach: room` and `reach: house`:
//   a wall face   room: every wall face that looks into that room, not the other side and not another room's part of it.
//                 house: every part of a wall face in the same colour as this one now; indoors and outdoors apart.
//   a surface     (a floor, ceiling, roof, dormer, balcony, ramp, chimney, block, a wall's plinth or façade)
//                 house: the same part of the others in the same colour now.
//   a piece       the same component; without one the same type and model. A plain box or cylinder must have the same size
//                 too, a thing made of parts the same parts, a tree or bush the same shape. Kitchen cabinets are alike when
//                 they are of one kind (under the worktop, on the wall, full height) or have that part in one colour now.
//   garden        a path, deck, fence ...: the same type (or component), in the same colour now.
//   a stair       the same component; without one the same shape.
//   a door        the same style, outer doors and inner doors apart. A blind or curtain: the same type.
// A thing alike that lacks the part, or is in `fixed`, is left and named in `skipped`.
import { HouseDocument, type Path } from '../document.ts';
import { findRoom, OpError, parseWallRef } from '../edit-ops.ts';
import { roomsOf, type FloorRooms } from '../material-catalogue.ts';
import { paintParts, wholePiece } from '../paint-parts.ts';
import { stackOf } from '../outbuild.ts';
import { roofsPath } from '../roof-level.ts';
import { uidKey, uids } from '../normalize.ts';
import type { House, P2, Wall } from '../spec.ts';
import { arcFrame } from '../../geom/arc.ts';
import { paintFace, type FaceValue } from '../../geom/face-paint.ts';
import { faceSegments, sideNormal, type FaceSide } from '../../geom/face-segment.ts';
import { LIBRARY } from '../../geom/materials.ts';
import { outerLeft } from '../../geom/outer-side.ts';
import { drawnFromModel } from '../../geom/furniture.ts';
import { ROLE_DEFAULT } from '../../geom/furniture-library.ts';
import { analyzeWalls, type WallGraph } from '../../geom/wall-graph.ts';
import { groupTarget, type Skipped } from './group.ts';
import { roofNameAt, roofsOf } from './roof.ts';

export type Reach = 'this' | 'room' | 'house';
/** One part of a thing that takes a colour. */
export interface Part {
  part: string;
  /** what to call it, in English */
  label: string;
  /** where its colour is written, from the thing */
  key: string[];
  /** what it is drawn with; undefined when only a model's file knows */
  now?: string;
  /** the thing has a colour of its own for it, so `null` takes something away */
  own: boolean;
  also?: Record<string, string>;
  /** keys that never showed and would now (paint-parts.ts) */
  unseen?: [key: string, colour?: string][];
}
export interface PaintChange { ref: string; part: string; from?: string; to: string | null; a?: number; b?: number; side?: string }
export interface PaintResult {
  op: 'paint'; part: string; material: string | null; reach: Reach; preview?: true;
  /** how many things changed (wall faces: how many parts of walls) */
  changed: number; changes: PaintChange[]; skipped: Skipped[];
}

const HEX = /^#[0-9a-f]{6}$/i, EPS = 1e-3;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const low = (v: string | undefined) => (v && HEX.test(v) ? v.toLowerCase() : v);
const same = (a: string | undefined, b: string | undefined) => low(a) === low(b);
const id = (p: Path) => p.join('/');
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

const ITEMS = new Set(['furniture', 'devices', 'outdoor']);
/** The lists of things with one colour, or a few, straight on the entry. */
const SURFACES: Record<string, (e: Record<string, any>, h: House) => [part: string, label: string, key: string[], now?: string][]> = {
  balconies: (e) => [['slab', 'Slab', ['material'], 'concrete'], ...(isObj(e.railing) ? [['railing', 'Railing', ['railing', 'material']] as [string, string, string[]]] : [])],
  chimneys: () => [['material', 'Chimney', ['material'], 'chimney']],
  blocks: () => [['material', 'All of it', ['material'], 'wall']],
  ramps: (e) => [['material', 'Surface', ['material'], 'pavers'], ...(isObj(e.walls) ? [['walls', 'Walls', ['walls', 'material']] as [string, string, string[]]] : [])],
  roofs: (e) => [['material', 'Roof', ['material'], 'roof_tiles'], ['gables', 'Gables', ['gables']], ...(isObj(e.chimney) ? [['chimney', 'Chimney', ['chimney', 'material'], 'chimney'] as [string, string, string[], string]] : [])],
  dormers: (e) => [['material', 'Roof', ['material']], ['walls', 'Walls', ['walls']]],
};

interface Thing { ref: string; list: string; path: Path; raw: Record<string, any> }

/** The document as this command reads it: one normalized house, and what is worked out from it once. */
class Site {
  readonly raw: any;
  readonly h: House;
  private ids: Map<string, string>;
  private rooms = new Map<number, FloorRooms[]>();
  private graphs = new Map<number, WallGraph>();
  private pieces = new Map<string, NonNullable<ReturnType<HouseDocument['piece']>>>();
  /** `dry`: nothing is written to the file */
  constructor(private doc: HouseDocument, private dry = false) {
    this.raw = doc.raw();
    try { this.h = doc.house(); } catch (e) { throw new OpError((e as Error).message); }
    this.ids = uids(this.raw);
  }
  /** Where a thing is changed: a small document with only the entry it stands in, so that a colour on fifty walls does not
   *  parse the file fifty times. What cannot be taken out of the file is changed in the file. */
  at(path: Path): { doc: HouseDocument; path: Path } {
    const n = path[0] === 'floors' ? 4 : 3, head = path.slice(0, n), key = head.join('/');
    if (path.length < n || typeof head[n - 1] !== 'number') return { doc: this.file(), path };
    let p = this.pieces.get(key);
    if (!p) { const made = this.doc.piece(head); if (!made) return { doc: this.file(), path }; this.pieces.set(key, p = made); }
    return { doc: p.doc, path: ['x', 0, ...path.slice(n)] };
  }
  private file(): HouseDocument { if (this.dry) { this.doc = this.doc.clone(); this.dry = false; } return this.doc; }
  /** What stands at a place now, changes that are not in the file yet included. */
  get(path: Path): unknown {
    const n = path[0] === 'floors' ? 4 : 3, p = path.length >= n ? this.pieces.get(path.slice(0, n).join('/')) : undefined;
    return p ? p.doc.get(['x', 0, ...path.slice(n)]) : this.doc.get(path);
  }
  /** The changed entries go into the file, all at once. */
  put(): void {
    // looked up again: a change made in the file itself has moved them
    const all = [...this.pieces].map(([key, p]) => ({ text: p.doc.toString().slice(3), at: this.doc.piece(key.split('/').map((k) => (/^\d+$/.test(k) ? Number(k) : k)))! })).sort((a, b) => b.at.start - a.at.start);
    const was = this.doc.toString();
    let text = was;
    for (const p of all) text = text.slice(0, p.at.start) + p.text + text.slice(p.at.end);
    this.pieces.clear();
    if (text !== was) this.doc.rollback(text);
  }

  floor(fi: number) { return String(this.raw.floors[fi].id); }
  roomsAt(fi: number) { let r = this.rooms.get(fi); if (!r) this.rooms.set(fi, r = roomsOf(this.h, fi)); return r; }
  graph(fi: number) { let g = this.graphs.get(fi); if (!g) this.graphs.set(fi, g = analyzeWalls(this.h.floors[fi]!.walls)); return g; }
  /** The room at a place: inside its walls, else inside its outline. */
  roomAt(fi: number, p: P2): FloorRooms | undefined { const l = this.roomsAt(fi); return l.find((r) => r.faces(p)) ?? l.find((r) => r.contains(p)); }

  thing(path: Path, ref?: string): Thing {
    const raw = this.get(path) as Record<string, any>, sub = path.length > 4 || path[0] === 'site' && path.length > 3;
    const list = String(path[path.length - 2]);
    const head = path[0] === 'site' ? 'site' : this.floor(path[1] as number), own = path.slice(path[0] === 'site' ? 1 : 2);
    let place = head;
    for (let i = 0; i < own.length; i += 2) place += own[i + 1] === undefined ? `.${own[i]}` : `.${own[i]}[${own[i + 1]}]`;
    const uid = sub || !ITEMS.has(list) && list !== 'features' ? undefined : this.ids.get(uidKey(head, list, own[1] as number));
    return { ref: ref ?? uid ?? place, list: path[path.length - 1] === 'roof' ? 'roofs' : list, path, raw };
  }
  /** Every thing in the same kind of list, in the order of the file. */
  others(list: string): Thing[] {
    const out: Thing[] = [], each = (base: Path, l = list) => ((this.doc.get([...base, l]) ?? []) as unknown[]).forEach?.((e, i) => { if (isObj(e)) out.push(this.thing([...base, l, i])); });
    if (list === 'roofs' || list === 'dormers') {
      const base = this.roofs();
      for (const r of base) if (list === 'roofs') out.push(this.thing(r)); else each(r);
      return out;
    }
    const floors: Path[] = (this.raw.floors ?? []).map((_: unknown, fi: number) => ['floors', fi]);
    if (list === 'openings') { for (const f of floors) ((this.doc.get([...f, 'walls']) ?? []) as unknown[]).forEach((w, wi) => { if (isObj(w)) each([...f, 'walls', wi]); }); return out; }
    if (list === 'features' || list === 'ramps' || list === 'outdoor') { if (isObj(this.raw.site)) each(['site']); return out; }
    for (const f of floors) each(f);
    return out;
  }
  roofs(): Path[] {
    if (isObj(this.raw.site?.roof) && !this.raw.site.roofs?.length) return [['site', 'roof']];
    const base = roofsPath(this.raw);
    return roofsOf(this.raw).map((_, i) => [...base, i]);
  }
}

// ---- what a thing has -----------------------------------------------------------------------------------------------

function parts(s: Site, t: Thing): Part[] {
  const e = t.raw;
  const at = (key: string[]) => text(key.reduce<any>((o, k) => (isObj(o) ? o[k] : undefined), e));
  const of = (part: string, label: string, key: string[], now?: string): Part => ({ part, label, key, now: at(key) ?? now, own: at(key) !== undefined });
  if (ITEMS.has(t.list) || t.list === 'features')
    return paintParts(wholePiece(e, s.raw), { models: s.h.models, style: s.raw.defaults?.furniture, feature: t.list === 'features' })
      .map((p) => ({ part: p.part, label: p.label, key: [p.key], now: p.now, own: at([p.key]) !== undefined && !p.unseen?.some(([k]) => k === p.key), ...(p.also ? { also: p.also } : {}), ...(p.unseen ? { unseen: p.unseen } : {}) }));
  if (t.list === 'openings') {
    if (e.type === 'door') return [of('leaf', 'Door leaf', ['door', 'material'], outerDoor(s, t) ? 'door' : 'door_inner')];
    return isObj(e.covering) ? [of('covering', 'Blind or curtain', ['covering', 'material'])] : [];
  }
  if (t.list === 'stairs') {
    const w = wholePiece({ type: 'stair', ...e }, s.raw), rail = w.railing !== undefined && w.railing !== 'none', side = isObj(w.railing) ? text(w.railing.material) : undefined;
    return [of('steps', 'Steps', ['material'], text(w.material) ?? 'oak'), ...(rail ? [of('railing', 'Railing', ['railing_material'], text(w.railing_material) ?? side ?? 'steel')] : []),
      ...(w.under !== undefined && w.under !== null ? [of('under', 'Underside', ['under_material'], text(w.under_material) ?? 'white')] : [])];
  }
  if (t.list === 'walls') {
    const fl = s.h.floors[t.path[1] as number]!, w = Array.isArray(e) ? {} : e as Record<string, any>;
    if (!w.outer || !fl.facade) return [];
    // the façade of the lowest floor goes on down to the ground as a plinth (geom/floor.ts)
    const lowest = !!w.plinth || !stackOf(s.h.floors, fl).some((o) => o.z < fl.z - EPS && !!o.facade);
    return [...(lowest ? [of('plinth', 'Plinth', ['plinth'], 'plinth')] : []), of('facade', 'Façade', ['facade'], text(fl.facade) ?? 'brick')];
  }
  return (SURFACES[t.list]?.(e, s.h) ?? []).map(([part, label, key, now]) => of(part, label, key, t.list === 'dormers' && part === 'material' ? text((s.get(t.path.slice(0, -2)) as any)?.material) ?? 'roof_tiles' : now));
}
const outerDoor = (s: Site, t: Thing): boolean => !!(t.raw.door?.outer ?? (s.get(t.path.slice(0, -2)) as any)?.outer);

export interface ColourPart extends Part {
  /** what it is without a colour of its own, and where that comes from (null: the model's own, with no name) */
  back: { value: string | null; from: 'component' | 'model' | 'catalogue' | 'built-in'; component?: string };
}
/** The parts of a thing that take a colour, for a list of them (Properties, Paint). A wall's faces are not among them. */
export function partsOf(doc: HouseDocument, paths: Path[]): ColourPart[][] { const s = new Site(doc); return paths.map((p) => coloursOf(s, s.thing(p))); }
export const partsAt = (doc: HouseDocument, path: Path): ColourPart[] => partsOf(doc, [path])[0]!;
function coloursOf(s: Site, t: Thing): ColourPart[] {
  return parts(s, t).map((p) => {
    let raw = t.raw, q: Part | undefined = p;
    for (let i = 0; q?.own && i < 4; i++) { raw = without(raw, q.key); q = parts(s, { ...t, raw }).find((x) => x.part === p.part); }
    const back = q ?? p, from = typeof raw.component === 'string' ? wholePiece({ type: raw.type ?? (t.list === 'stairs' ? 'stair' : 'box'), component: raw.component }, s.raw) : undefined;
    if (from && text(back.key.reduce<any>((o, k) => (isObj(o) ? o[k] : undefined), from))) return { ...p, back: { value: back.now ?? null, from: 'component', component: raw.component } };
    const whole = ITEMS.has(t.list) ? wholePiece(raw, s.raw) : raw;
    return { ...p, back: { value: back.now ?? null, from: !ITEMS.has(t.list) ? 'built-in' : text(whole.model) ? 'model' : drawnFromModel(whole, s.raw.defaults?.furniture) ? 'catalogue' : 'built-in' } };
  });
}
function without(e: Record<string, any>, [k, ...rest]: string[]): Record<string, any> {
  const { [k!]: v, ...left } = e;
  return rest.length && isObj(v) ? { ...left, [k!]: without(v, rest) } : left;
}

const norm = (v: string) => v.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
function pickPart(list: Part[], want: string | undefined): Part | undefined {
  if (want === undefined) return list[0];
  const w = norm(want);
  return list.find((p) => norm(p.part) === w || norm(p.key.at(-1)!) === w && p.key.length === 1) ?? list.find((p) => norm(p.label) === w) ?? list.find((p) => norm(p.label).replace(/s$/, '') === w.replace(/s$/, ''));
}

/** Why a thing takes no colour at all. */
function noColour(t: Thing): string {
  if (t.list === 'lamps') return `${t.ref} is a lamp: its colour is the light's (lamp.set)`;
  if (t.list === 'plantings') return `the colours of ${t.ref} come from its plants`;
  if (t.list === 'openings') return t.raw.type === 'open' ? `${t.ref} is a passage: there is nothing in it to paint` : `${t.ref} is a window: window frames have one colour for the whole house, the material 'frame'`;
  return `${t.ref} has no colour to change`;
}

// ---- alike ---------------------------------------------------------------------------------------------------------

const unitKind = (u: unknown) => (typeof u === 'string' ? u.split('_')[0]! : 'base');
/** Are two things of one kind, for this part of them? The rules are at the top of the file. */
function alike(s: Site, a: Thing, pa: Part, b: Thing, pb: Part | undefined): boolean {
  if (a.list === 'openings') {
    if (a.raw.type !== b.raw.type) return false;
    if (a.raw.type === 'door') return outerDoor(s, a) === outerDoor(s, b) && String(a.raw.style ?? a.raw.door?.style ?? '') === String(b.raw.style ?? b.raw.door?.style ?? '');
    return isObj(b.raw.covering) && (a.raw.covering.type ?? '') === (b.raw.covering.type ?? '');
  }
  if (a.list in SURFACES || a.list === 'walls') return !!pb && same(pa.now, pb.now);
  if ((a.raw.component ?? '') !== (b.raw.component ?? '')) return false;
  const now = !!pb && same(pa.now, pb.now);
  if (a.list === 'features') return (a.raw.type ?? '') === (b.raw.type ?? '') && now;
  if (a.raw.component) return true;
  if (a.list === 'stairs') return (a.raw.shape ?? 'straight') === (b.raw.shape ?? 'straight');
  const type = String(a.raw.type ?? 'box'), eq = (k: string) => JSON.stringify(a.raw[k] ?? null) === JSON.stringify(b.raw[k] ?? null);
  if (type !== String(b.raw.type ?? 'box') || !eq('model')) return false;
  if (a.raw.model) return true;
  if (type === 'kitchen_unit') return unitKind(a.raw.unit) === unitKind(b.raw.unit) || now;
  if (type === 'box' || type === 'cylinder') return eq('size') && eq('r');
  if (type === 'parts') return eq('parts');
  return type === 'tree' || type === 'bush' ? eq('shape') : true;
}

// ---- where ---------------------------------------------------------------------------------------------------------

/** The rooms a thing stands in (a door: on either side of it), as indexes on its floor. */
function roomsWith(s: Site, t: Thing): FloorRooms[] {
  if (t.path[0] !== 'floors') return [];
  const fi = t.path[1] as number, f = s.h.floors[fi]!;
  if (t.list === 'openings') {
    const wi = t.path[3] as number, g = s.graph(fi).segments[wi], width = Number(t.raw.width ?? 0.9), u = Number(t.raw.offset ?? 0) + width / 2;
    if (!g) return [];
    return [1, -1].flatMap((k) => { const r = s.roomAt(fi, beside(g, u, k as 1 | -1)); return r ? [r] : []; }).filter((r, i, l) => l.findIndex((x) => x.ri === r.ri) === i);
  }
  const e: any = (ITEMS.has(t.list) ? (f as any)[t.list]?.find((x: any) => x.uid === t.ref) : undefined) ?? t.raw;
  const p: P2 | undefined = Array.isArray(e.at) ? [Number(e.at[0]), Number(e.at[1])] : Array.isArray(e.rect) ? [(e.rect[0] + e.rect[2]) / 2, (e.rect[1] + e.rect[3]) / 2]
    : Array.isArray(e.points) && e.points.length ? [0, 1].map((k) => e.points.reduce((n: number, q: number[]) => n + q[k]!, 0) / e.points.length) as P2 : undefined;
  const r = p && s.roomAt(fi, p);
  return r ? [r] : [];
}

type Segment = WallGraph['segments'][number];
/** A place just off a wall's face, `u` metres from its start: 1 to the left of it, -1 to the right. */
function beside(g: Segment, u: number, k: 1 | -1): P2 {
  const off = (g.thickness / 2 + 0.06) * k;
  if (g.arc) { const { p, left } = arcFrame(g.arc, u); return [p[0] + left[0] * off, p[1] + left[1] * off]; }
  return [g.a[0] + g.dir[0] * u - g.dir[1] * off, g.a[1] + g.dir[1] * u + g.dir[0] * off];
}

/** The one room among `list` the person means. */
function oneRoom(s: Site, fi: number, list: FloorRooms[], want: string | undefined, what: string): FloorRooms {
  if (want !== undefined) {
    const t = findRoom(s.raw, want, s.floor(fi)), r = list.find((x) => x.ri === t.ri);
    if (!r) throw new OpError(`${what} is not in ${want}${list.length ? `, but in ${list.map((x) => x.key).join(' and ')}` : ''}`, 'room');
    return r;
  }
  if (!list.length) throw new OpError(`${what} is in no room: use reach this or house`, 'reach');
  if (list.length > 1) throw new OpError(`${what} is in ${list.map((x) => x.key).join(' and ')}: say which with room`, 'room');
  return list[0]!;
}

// ---- wall faces ------------------------------------------------------------------------------------------------------

/** A stretch of one wall face with one colour, looking into one room (or none). */
interface Stretch { fi: number; wi: number; side: FaceSide; key: string; a: number; b: number; length: number; room?: FloorRooms; where: 'in' | 'out' | 'bare'; now: string }

const LEFT: Record<string, 1 | -1> = { left: 1, right: -1 };
function leftOf(g: Segment, side: string): 1 | -1 {
  if (LEFT[side]) return LEFT[side]!;
  const n = sideNormal(g.dir, side as FaceSide);
  return -g.dir[1] * n[0] + g.dir[0] * n[1] >= 0 ? 1 : -1;
}
/** What a wall's two faces are called: n, s, e or w along the axes, else left and right. */
function facesOf(w: Wall, g: Segment): FaceSide[] {
  if (w.angle !== undefined && w.angle !== null || g.arc) return ['left', 'right'];
  return w.horiz ? ['n', 's'] : ['e', 'w'];
}

function stretches(s: Site, fi: number, wi: number, side: FaceSide): Stretch[] {
  const fl = s.h.floors[fi]!, w = fl.walls[wi], g = s.graph(fi).segments[wi];
  if (!w || !g) return [];
  const raw = s.raw.floors[fi].walls[wi], fin: Record<string, unknown> = isObj(raw?.finish) ? raw.finish : {}, k = leftOf(g, side);
  const key = [side, k > 0 ? 'left' : 'right'].find((x) => fin[x] !== undefined) ?? side;
  const list = (fin[key] == null ? [] : Array.isArray(fin[key]) ? fin[key] : [fin[key]]) as unknown[];
  const base = list.filter((e) => text(e)).at(-1) as string | undefined;
  const out = w.outer && outerLeft(fl, w) === k, plain = out && fl.facade ? text(w.facade) ?? text(fl.facade) ?? 'brick' : w.material ?? 'wall';
  const res: Stretch[] = [];
  for (const seg of faceSegments(fl.walls, wi, side, fl, s.graph(fi))) {
    // which room it looks into, every 5 cm; places in the end of another wall count with what is beside them
    const n = Math.max(1, Math.ceil((seg.b - seg.a) / 0.05)), step = (seg.b - seg.a) / n;
    const seen: (FloorRooms | undefined)[] = Array.from({ length: n }, (_, i) => s.roomAt(fi, beside(g, seg.a + (i + 0.5) * step, k)));
    for (let i = 0; i < n;) {
      if (seen[i]) { i++; continue; }
      let j = i; while (j < n && !seen[j]) j++;
      if ((j - i) * step < 0.45) { const by = seen[i - 1] ?? seen[j]; for (let m = i; m < j; m++) seen[m] = by; }
      i = j;
    }
    const bands = list.flatMap((e) => (isObj(e) && e.z === undefined && text(e.material) ? [{ m: String(e.material), a: Number(e.offset ?? 0), b: e.width === undefined ? seg.length : Number(e.offset ?? 0) + Number(e.width) }] : []));
    for (let i = 0; i < n;) {
      let j = i; while (j < n && seen[j]?.ri === seen[i]?.ri) j++;
      const from = i ? seg.a + i * step : seg.a, to = j < n ? seg.a + j * step : seg.b, room = seen[i];
      const cuts = [from, ...bands.flatMap((x) => [x.a, x.b]).filter((u) => u > from + EPS && u < to - EPS).sort((x, y) => x - y), to];
      const inside = room && fl.rooms[room.ri]?.floor !== null;
      for (let c = 0; c + 1 < cuts.length; c++) {
        if (cuts[c + 1]! - cuts[c]! < EPS) continue;
        const mid = (cuts[c]! + cuts[c + 1]!) / 2;
        res.push({ fi, wi, side, key, a: cuts[c]!, b: cuts[c + 1]!, length: seg.length, room, where: inside ? 'in' : out ? 'out' : 'bare', now: bands.filter((x) => mid > x.a && mid < x.b).at(-1)?.m ?? base ?? plain });
      }
      i = j;
    }
  }
  return res;
}

/** The face's value without the paint on a stretch of it: the wall's own colour shows there again. */
export function clearFace(value: FaceValue, span: { a: number; b: number; length: number }): FaceValue {
  const GONE = '\0', v = paintFace(value, span, GONE, true);
  if (v === GONE || v == null) return undefined;
  const list = (Array.isArray(v) ? v : [v]).filter((e) => e !== GONE && !(isObj(e) && e.material === GONE));
  const base = list.find((e) => typeof e === 'string') as string | undefined;
  if (base === undefined || span.a <= EPS && span.b >= span.length - EPS) return list.length ? list : undefined;
  // the face's own colour stays on the rest of it, as bands between those that are there
  const taken = [{ a: span.a, b: span.b }, ...list.flatMap((e) => (isObj(e) && e.z === undefined ? [{ a: Number(e.offset ?? 0), b: e.width === undefined ? span.length : Number(e.offset ?? 0) + Number(e.width) }] : []))].sort((x, y) => x.a - y.a);
  const rest: Record<string, unknown>[] = [];
  let u = 0;
  for (const t of [...taken, { a: span.length, b: span.length }]) {
    if (t.a > u + EPS) rest.push({ material: base, ...(u > EPS ? { offset: r3(u) } : {}), ...(t.a < span.length - EPS ? { width: r3(t.a - u) } : {}) });
    u = Math.max(u, t.b);
  }
  const paint = [...rest, ...list.filter((e): e is Record<string, unknown> => isObj(e) && e.z === undefined)].sort((x, y) => Number(x.offset ?? 0) - Number(y.offset ?? 0));
  const all = [...paint, ...list.filter((e): e is Record<string, unknown> => isObj(e) && e.z !== undefined)];
  return all.length ? all : undefined;
}

interface Ask { material: string | null; reach: Reach; room?: string; side?: string; at?: number; held: (p: Path) => boolean }
interface Done { changes: PaintChange[]; skipped: Skipped[] }

/** Writes the colour on stretches of wall faces. */
function writeFaces(s: Site, list: Stretch[], ask: Ask, done: Done): void {
  const locked = new Set<string>();
  for (const x of list) {
    const path: Path = ['floors', x.fi, 'walls', x.wi], ref = `${s.floor(x.fi)}.walls[${x.wi}]`;
    if (ask.held(path)) { if (!locked.has(ref)) done.skipped.push({ ref, why: 'fixed' }); locked.add(ref); continue; }
    const raw = s.get(path) as any, was = isObj(raw?.finish) ? raw.finish[x.key] : undefined;
    const whole = x.a <= EPS && x.b >= x.length - EPS, span = { a: x.a, b: x.b, length: x.length, whole };
    const next = ask.material === null ? clearFace(was, span) : paintFace(was, span, ask.material, true);
    if (JSON.stringify(next ?? null) === JSON.stringify(was ?? null)) { done.skipped.push({ ref: `${ref} ${x.side}`, why: ask.material === null ? 'has no paint of its own' : 'has this colour already' }); continue; }
    const { doc, path: here } = s.at(path);
    if (Array.isArray(raw)) doc.set(here, { from: [raw[0], raw[1]], to: [raw[2], raw[3]] });
    const fin: Path = [...here, 'finish'], now = doc.get(fin);
    if (next === undefined) { if (Object.keys(now as object).length > 1) doc.remove([...fin, x.key]); else doc.remove(fin); }
    else if (isObj(now)) doc.set([...fin, x.key], next);
    else doc.set(fin, { [x.key]: next });
    done.changes.push({ ref, side: x.side, a: r3(x.a), b: r3(x.b), part: 'face', from: x.now, to: ask.material });
  }
}

/** Stretches that touch and look into one room as one: a wall painted in two colours is painted once. */
function joined(list: Stretch[]): Stretch[] {
  const out: Stretch[] = [];
  for (const x of list) {
    const l = out.at(-1);
    if (l && l.fi === x.fi && l.wi === x.wi && l.side === x.side && Math.abs(l.b - x.a) < EPS) out[out.length - 1] = { ...l, b: x.b, now: l.now };
    else out.push(x);
  }
  return out;
}
const everyFace = (s: Site, floors: number[]): Stretch[] => floors.flatMap((fi) => s.h.floors[fi]!.walls.flatMap((w, wi) => {
  const g = s.graph(fi).segments[wi];
  return g ? facesOf(w, g).flatMap((side) => stretches(s, fi, wi, side)) : [];
}));
const roomFaces = (s: Site, fi: number, ri: number) => joined(everyFace(s, [fi]).filter((x) => x.room?.ri === ri));

function paintWallFace(s: Site, t: Thing, ask: Ask, done: Done): void {
  const [, fi, , wi] = t.path as [string, number, string, number], w = s.h.floors[fi]!.walls[wi]!, g = s.graph(fi).segments[wi]!;
  const names = facesOf(w, g), side = ask.side === undefined ? undefined : names.find((n) => n === ask.side || leftOf(g, n) === LEFT[ask.side!]);
  if (!side) throw new OpError(`side is ${names.join(' or ')} on ${t.ref}: which face of the wall`, 'side');
  const all = stretches(s, fi, wi, side), here = ask.at === undefined ? all : all.filter((x) => ask.at! >= x.a - EPS && ask.at! <= x.b + EPS).slice(0, 1);
  if (!here.length) throw new OpError('There is no wall face at this offset', 'at');
  if (ask.reach === 'this') {
    if (ask.at === undefined) return writeFaces(s, [{ ...all[0]!, a: 0, b: all[0]!.length }], ask, done);
    const seg = faceSegments(s.h.floors[fi]!.walls, wi, side, s.h.floors[fi]!, s.graph(fi)).find((x) => ask.at! >= x.a - EPS && ask.at! <= x.b + EPS)!;
    return writeFaces(s, [{ ...here[0]!, a: seg.a, b: seg.b }], ask, done);
  }
  if (ask.reach === 'room') {
    const rooms = here.flatMap((x) => (x.room ? [x.room] : [])).filter((r, i, l) => l.findIndex((x) => x.ri === r.ri) === i);
    return writeFaces(s, roomFaces(s, fi, oneRoom(s, fi, rooms, ask.room, `the ${side} face of ${t.ref}`).ri), ask, done);
  }
  const from = here[0]!;
  if (here.some((x) => !same(x.now, from.now) || x.where !== from.where)) throw new OpError(`the ${side} face of ${t.ref} has more than one colour or place: say which part with at`, 'at');
  writeFaces(s, everyFace(s, s.h.floors.map((_, i) => i)).filter((x) => x.where === from.where && same(x.now, from.now)), ask, done);
}

// ---- rooms ----------------------------------------------------------------------------------------------------------

function paintRoom(s: Site, t: Thing, part: string, ask: Ask, done: Done): void {
  const fi = t.path[1] as number, ri = t.path[3] as number;
  if (part === 'walls') {
    if (ask.reach === 'house') throw new OpError('for every wall like one, name a wall and its side', 'reach');
    return writeFaces(s, roomFaces(s, fi, ri), ask, done);
  }
  const now = (f: number, r: number) => { const x = s.h.floors[f]!.rooms[r]!; return part === 'floor' ? x.floor : x.ceiling ?? 'ceiling'; };
  const mine = now(fi, ri);
  if (mine === null) throw new OpError(`${t.ref} is an outdoor area: it has no floor of its own`, 'part');
  for (const o of ask.reach === 'house' ? s.others('rooms') : [t]) {
    const f = o.path[1] as number, r = o.path[3] as number, was = now(f, r);
    if (was === null || !same(was ?? undefined, mine ?? undefined)) continue;
    const ref = `${s.floor(f)}/${o.raw.key}`;
    if (ask.held(o.path)) { done.skipped.push({ ref, why: 'fixed' }); continue; }
    write(s, { ...o, ref }, { part, label: part, key: [part], now: was, own: text(o.raw[part]) !== undefined }, ask, done);
  }
}

// ---- everything else ------------------------------------------------------------------------------------------------

/** Writes one part's colour on one thing, or takes it away. */
function write(s: Site, t: Thing, p: Part, ask: Ask, done: Done): void {
  const { doc, path } = s.at(t.path), at = (key: string[]): Path => [...path, ...key], keys: Path[] = [];
  if (ask.material !== null) {
    if (p.own && same(text(doc.get(at(p.key))), ask.material) && !p.also) { done.skipped.push({ ref: t.ref, why: 'has this colour already' }); return; }
    if (t.list === 'walls' && Array.isArray(t.raw)) { const [a, b, c, d] = t.raw as unknown as number[]; doc.set(path, { from: [a, b], to: [c, d] }); }
    if (p.key.length > 1 && !isObj(doc.get(at(p.key.slice(0, -1))))) doc.set(at(p.key.slice(0, -1)), { [p.key.at(-1)!]: ask.material });
    else doc.set(at(p.key), ask.material);
    for (const [k, v] of Object.entries(p.also ?? {})) doc.set(at([k]), v);
    for (const [k, colour] of p.unseen ?? []) {
      if (k === p.key[0]) continue;
      if (doc.get(at([k])) !== undefined) doc.remove(at([k]));
      if (colour && wholePiece(doc.get(path) as any, s.raw)[k] !== undefined) doc.set(at([k]), colour);       // its component's
    }
  } else {
    // a colour that lay unused under the one taken away would show now: it goes too
    for (let q: Part | undefined = p; q?.own && keys.length < 4; q = ITEMS.has(t.list) ? parts(s, { ...t, raw: doc.get(path) as any }).find((x) => x.part === p.part) : undefined) {
      keys.push(at(q.key));
      doc.remove(at(q.key));
      const holder = at(q.key.slice(0, -1));
      if (q.key.length > 1 && isObj(doc.get(holder)) && !Object.keys(doc.get(holder) as object).length) doc.remove(holder);
    }
    if (!keys.length) { done.skipped.push({ ref: t.ref, why: 'has no colour of its own here' }); return; }
    // the mark that goes with painted parts of a model in its own colours, when none is left
    const e = doc.get(path) as Record<string, any>;
    if (e.keep_materials === 'painted' && !parts(s, { ...t, raw: e }).some((x) => x.own)) doc.remove(at(['keep_materials']));
  }
  done.changes.push({ ref: t.ref, part: p.part, ...(p.now === undefined ? {} : { from: p.now }), to: ask.material });
}

function paintThing(s: Site, t: Thing, want: string | undefined, ask: Ask, done: Done): string {
  const list = parts(s, t);
  let p = pickPart(list, want);
  // a file of the house's own is not read here: the names of parts every model uses are taken as they are
  if (!p && want && list.length && want in ROLE_DEFAULT && /\.(glb|gltf)$/i.test(String(wholePiece(t.raw, s.raw).model ?? ''))) p = { part: want, label: want, key: [want], own: text(t.raw[want]) !== undefined, now: text(t.raw[want]) };
  if (!list.length) throw new OpError(noColour(t), 'target');
  if (!p) throw new OpError(`${t.ref} has no part '${want}': its parts are ${list.map((x) => (norm(x.label) === norm(x.part) ? x.part : `${x.part} (${x.label})`)).join(', ')}`, 'part');
  if (ask.reach === 'this') { if (ask.held(t.path)) done.skipped.push({ ref: t.ref, why: 'fixed' }); else write(s, t, p, ask, done); return p.part; }
  const fi = t.path[0] === 'floors' ? t.path[1] as number : -1;
  if (ask.reach === 'room' && (fi < 0 || t.list in SURFACES && t.list !== 'blocks' || t.list === 'walls')) throw new OpError(`${t.ref} is in no room: use reach this or house`, 'reach');
  const room = ask.reach === 'room' ? oneRoom(s, fi, roomsWith(s, t), ask.room, t.ref) : null;
  // all are found before the first is written: a colour that decides what is alike must not change on the way
  const hits = s.others(t.list).flatMap((o) => {
    const own = id(o.path) === id(t.path), theirs = own ? p : parts(s, o).find((x) => x.part === p.part && x.label === p.label);
    if (!own && !alike(s, t, p, o, theirs)) return [];
    if (room && !own && !(o.path[1] === fi && roomsWith(s, o).some((r) => r.ri === room.ri))) return [];
    return [{ o, theirs }];
  });
  for (const { o, theirs } of hits) {
    if (ask.held(o.path)) done.skipped.push({ ref: o.ref, why: 'fixed' });
    else if (!theirs) done.skipped.push({ ref: o.ref, why: `has no ${p.label.toLowerCase()}` });
    else write(s, o, theirs, ask, done);
  }
  return p.part;
}

// ---- the target -----------------------------------------------------------------------------------------------------

/** What a name, id or place means. A name that means two things is an error, never a guess. */
function find(s: Site, ref: string): Thing {
  const roof = /^(.+?)\.dormers\[(\d+)\]$/.exec(ref), named = roof?.[1] ?? ref;
  const roofs = s.roofs(), list = roofsOf(s.raw);
  const m = /^(?:site|.+)\.roofs\[(\d+)\]$/.exec(named), i = named === 'site.roof' ? 0 : m ? Number(m[1]) : list.findIndex((_, k) => roofNameAt(list, k) === named);
  if (roofs[i] && (m || named === 'site.roof' || roof)) {
    if (!roof) return s.thing(roofs[i]!, ref);
    const path = [...roofs[i]!, 'dormers', Number(roof[2])];
    if (!isObj(s.get(path))) throw new OpError(`there is no ${ref}`, 'target');
    return s.thing(path, ref);
  }
  const hits: Thing[] = [];
  const planting = /^site\.plantings\[(\d+)\]$/.exec(ref);
  if (planting && s.raw.site?.plantings?.[Number(planting[1])]) return s.thing(['site', 'plantings', Number(planting[1])], ref);
  try { hits.push(s.thing(groupTarget(s.raw, ref).path)); } catch (e) {
    if (/^[^.\s]+\.\w+\[\d+\]/.test(ref) && !/openings\[\d+\]$/.test(ref) || / things: ambiguous$/.test((e as Error).message)) throw new OpError((e as Error).message, 'target');
  }
  const wall = /^(.+)\.openings\[(\d+)\]$/.exec(ref);
  if (!hits.length) try { const w = parseWallRef(s.raw, wall?.[1] ?? ref, 'target'); hits.push(s.thing(['floors', w.fi, 'walls', w.wi, ...(wall ? ['openings', Number(wall[2])] : [])])); } catch { /* not a wall */ }
  if (wall && hits[0] && !isObj(hits[0].raw)) throw new OpError(`there is no ${ref}`, 'target');
  if (roofs[i]) hits.push(s.thing(roofs[i]!, ref));
  const slash = ref.indexOf('/');
  try {
    const r = slash > 0 ? findRoom(s.raw, ref.slice(slash + 1), ref.slice(0, slash)) : findRoom(s.raw, ref), path: Path = ['floors', r.fi, 'rooms', r.ri];
    if (!hits.some((h) => id(h.path) === id(path))) hits.push(s.thing(path));
  } catch (e) { if (!hits.length && /is on floors/.test((e as Error).message)) throw new OpError(`room '${ref}' is on more than one floor: write it as floor/${ref}`, 'target'); }
  if (!hits.length) for (const l of ['features', 'outdoor', 'furniture', 'devices', 'balconies', 'ramps', 'chimneys']) for (const t of s.others(l)) if (t.raw.name === ref) hits.push(t);
  if (hits.length > 1) throw new OpError(`'${ref}' names ${hits.length} things (${hits.map((h) => h.ref).join(', ')}): give an id or a place`, 'target');
  if (!hits.length) throw new OpError(`there is no '${ref}'. Inspect the current revision for ids`, 'target');
  return hits[0]!;
}

/** May this name be used without the revision it was read from? A thing's own id and a room's key may, a place may not. */
function lasting(s: Site, ref: string): boolean {
  try { return !groupTarget(s.raw, ref).derived; } catch { return !/\[\d+\]/.test(ref); }
}

export function paint(doc: HouseDocument, c: Record<string, unknown>, opts: { explicit?: boolean; len?: (v: unknown, field: string) => number } = {}): PaintResult {
  const preview = c.preview === true;
  const s = new Site(doc, preview);
  if (c.material === undefined) throw new OpError('material is a material id or "#rrggbb"; null takes the colour away', 'material');
  let material: string | null = null;
  if (c.material !== null) {
    if (typeof c.material !== 'string' || !c.material) throw new OpError('material is a material id or "#rrggbb"; null takes the colour away', 'material');
    material = low(c.material)!;
    if (!HEX.test(material) && !Object.hasOwn(LIBRARY, material) && !(isObj(s.raw.materials) && Object.hasOwn(s.raw.materials, material))) throw new OpError(`no material '${material}' (a builder id, one of the house's, or #rrggbb)`, 'material');
  }
  const reach = (c.reach ?? 'this') as Reach;
  if (!['this', 'room', 'house'].includes(reach)) throw new OpError('reach is this, room or house', 'reach');
  const word = (k: string) => { if (c[k] !== undefined && typeof c[k] !== 'string') throw new OpError(`${k} must be text`, k); return c[k] as string | undefined; };
  const refs = Array.isArray(c.target) ? c.target : [c.target];
  if (!refs.length || !refs.every((r) => typeof r === 'string' && r)) throw new OpError('target is the id, name or place of a thing, or a list of them', 'target');
  if (c.fixed !== undefined && !(Array.isArray(c.fixed) && c.fixed.every((r) => typeof r === 'string'))) throw new OpError('fixed is a list of ids', 'fixed');
  const fixed = ((c.fixed ?? []) as string[]).map((r) => id(find(s, r).path));
  if (opts.explicit) for (const r of refs) if (!lasting(s, r)) throw new OpError(`derived ID '${r}' requires --expect from inspect`, 'target');
  const ask: Ask = { material, reach, room: word('room'), side: word('side'), at: c.at === undefined ? undefined : opts.len ? opts.len(c.at, 'at') : Number(c.at),
    // a locked wall holds its doors, a locked door its wall
    held: (p) => { const k = id(p); return fixed.some((f) => f === k || k.startsWith(f + '/') && p.includes('openings') || p[2] === 'walls' && f.startsWith(k + '/openings/')); } };
  const want = word('part'), done: Done = { changes: [], skipped: [] };
  let part = want ?? '';
  for (const ref of refs as string[]) {
    const t = find(s, ref);
    if (t.list === 'rooms') {
      const w = norm(want ?? 'floor'), known = ['floor', 'ceiling', 'walls'].find((k) => k === w || k === w + 's');
      if (!known) throw new OpError(`a room's parts are floor, ceiling and walls, not '${want}'`, 'part');
      paintRoom(s, t, part = known, ask, done);
    } else if (t.list === 'walls' && (want === undefined || ['face', 'wall'].includes(norm(want)))) { part = 'face'; paintWallFace(s, t, ask, done); }
    else if (t.list === 'walls' && !parts(s, t).length) throw new OpError(`${t.ref} is an inner wall or has no façade: its part is face`, 'part');
    else part = paintThing(s, t, want, ask, done);
  }
  const seen = new Set<string>(), key = (x: Skipped) => `${x.ref} ${x.why}`;
  const skipped = done.skipped.filter((x) => !seen.has(key(x)) && !!seen.add(key(x)));
  if (!preview && done.changes.length) try { s.put(); doc.house(); } catch (e) { throw new OpError((e as Error).message); }
  return { op: 'paint', part, material, reach, ...(preview ? { preview: true as const } : {}), changed: done.changes.length, changes: done.changes, skipped };
}

/** For who asks before use: in a page (paint-later.ts) the command is fetched first; here it is already. */
export const paintReady = (): boolean => true;
export const loadPaint = async () => ({ paint, partsOf });
