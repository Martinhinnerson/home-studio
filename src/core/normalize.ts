// The house file -> the normalized house (src/core/spec.ts): every default filled in, walls as
// rectangles with their openings along the wall, door leaves, rooms, stable uids for movable things.
// A port of ha-house3d's builder/house3d_builder/spec.py (normalize, _wall, _diagonal_wall, _finish,
// uids, slug): the same uids, the same `src` strings, the same defaults. Runs in Bun and the browser.

import type {
  Defaults, Door, Floor, House, Item, Opening, P2, Rect, Roof, Room, Side, Site, Stair, Wall,
} from './spec.ts';
import type { MaterialSpec } from '../geom/materials.ts';

export class HouseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HouseError';
  }
}

export const DEFAULTS: Defaults = {
  wall: 0.12,
  outer_wall: 0.3,
  sill: 0.9,
  head: 2.1,
  door_height: 2.05,
  cut: 1.25,
  height: 2.5,
  door_width: 0.9,
  window_width: 1.2,
  furniture: 'library',
};

/** Roof defaults when the house file leaves them out. */
export const ROOF_DEFAULTS = { type: 'gable', pitch: { gable: 35, hip: 35, shed: 10, flat: 0 }, overhang: 0.4, material: 'roof_tiles', gutters: 'roof_metal', chimney: { size: [0.6, 0.6] as P2, material: 'chimney' } } as const;

const DIRS: Record<Side, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
const SIDES: Side[] = ['n', 's', 'e', 'w'];
export const LISTS = ['furniture', 'devices', 'lamps'] as const;   // a floor's movable things; the garden's are site.outdoor

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const has = (o: Record<string, any>, k: string) => Object.prototype.hasOwnProperty.call(o, k);
/** Python's `d.get(k, dflt)`: the default only when the key is missing (null stays null). */
const get = (o: Record<string, any>, k: string, dflt: any) => (has(o, k) ? o[k] : dflt);
const truthy = (v: unknown) => !(v === undefined || v === null || v === false || v === 0 || v === '' || (Array.isArray(v) && v.length === 0) || (isObj(v) && Object.keys(v).length === 0));
const pyStr = (v: unknown) => (v === true ? 'True' : v === false ? 'False' : v === null || v === undefined ? 'None' : String(v));
/** Python's str.capitalize(): the first letter upper case, the rest lower case. */
const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);

/** Python's round(v, n) (to within ties of exactly representable halves). */
export function round(v: number, n = 4): number {
  const r = Number(v.toFixed(n));
  return Object.is(r, -0) ? 0 : r;
}

function num(v: unknown, where: string): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  throw new HouseError(`${where}: expected a number, got ${JSON.stringify(v)}`);
}

function pt(v: unknown, where: string, n = 2): number[] {
  if (!Array.isArray(v) || v.length !== n || !v.every((c) => typeof c === 'number' && Number.isFinite(c))) {
    throw new HouseError(`${where}: expected ${n} numbers, got ${JSON.stringify(v)}`);
  }
  return v.map(Number);
}

function rect(v: unknown, where: string): Rect {
  const [x0, y0, x1, y1] = pt(v, where, 4);
  return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
}

/** Python's slug: lower case, å/ä/ö/é/ü/ø/æ folded, anything else not a-z0-9 a single dash. */
export function slug(s: unknown): string {
  let t = pyStr(s).toLowerCase();
  for (const [a, b] of [['å', 'a'], ['ä', 'a'], ['ö', 'o'], ['é', 'e'], ['ü', 'u'], ['ø', 'o'], ['æ', 'ae']]) t = t.split(a).join(b);
  return t.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function defaultName(entry: Record<string, any>, lst: string): string {
  if (lst === 'lamps') {
    const e = pyStr(truthy(entry.entity) ? entry.entity : 'lamp');
    if (truthy(entry.name)) return entry.name;
    const dot = e.indexOf('.');
    return dot >= 0 ? e.slice(dot + 1) : e;
  }
  if (truthy(entry.name)) return entry.name;
  return capitalize(pyStr(get(entry, 'type', 'box')).replace(/_/g, ' '));
}

/** The key of one movable thing in uids(): "<section>|<list>|<index>". */
export const uidKey = (sec: string, lst: string, i: number) => `${sec}|${lst}|${i}`;

/** {"<section>|<list>|<index>": uid} for every movable thing in a (raw or normalized) house: furniture,
 *  devices and lamps per floor (section: the floor's id) and the garden (section: site, list: outdoor).
 *  An entry's own `id:` wins; else `<section>:<type>:<slug of name>` (a lamp's type is `lamp`), with
 *  `-2`, `-3` ... for a second, third ... entry of that type and name. Same as ha-house3d's spec.uids. */
export function uids(house: any): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  const explicit = new Map<string, string>();
  const secs: [string, Record<string, any>, readonly string[]][] = [];
  for (const fl of (isObj(house) && Array.isArray(house.floors) ? house.floors : [])) {
    if (isObj(fl)) secs.push([pyStr(fl.id), fl, LISTS]);
  }
  secs.push(['site', isObj(house?.site) ? house.site : {}, ['outdoor']]);
  for (const [sec, holder, lists] of secs) {
    for (const lst of lists) {
      (Array.isArray(holder[lst]) ? holder[lst] : []).forEach((e: any, i: number) => {
        if (isObj(e) && e.id !== undefined && e.id !== null && e.id !== '') {
          const uid = pyStr(e.id);
          if (explicit.has(uid)) throw new HouseError(`id '${uid}' is given twice (${explicit.get(uid)} and ${sec}.${lst}[${i}])`);
          explicit.set(uid, `${sec}.${lst}[${i}]`);
          out.set(uidKey(sec, lst, i), uid);
          taken.add(uid);
        }
      });
    }
  }
  for (const [sec, holder, lists] of secs) {
    for (const lst of lists) {
      (Array.isArray(holder[lst]) ? holder[lst] : []).forEach((e: any, i: number) => {
        if (!isObj(e) || out.has(uidKey(sec, lst, i))) return;
        const kind = lst === 'lamps' ? 'lamp' : slug(get(e, 'type', 'box')) || 'box';
        const base = `${sec}:${kind}:${slug(defaultName(e, lst)) || 'x'}`;
        let uid = base;
        let n = 1;
        while (taken.has(uid)) uid = `${base}-${++n}`;
        taken.add(uid);
        out.set(uidKey(sec, lst, i), uid);
      });
    }
  }
  return out;
}

/** The uid of one object in an imported model (Blender's "Sofa.001" is "Sofa" again). */
export function uidOfObject(entryUid: string, name: string): string {
  const s = String(name);
  const dot = s.lastIndexOf('.');
  const head = dot >= 0 ? s.slice(0, dot) : '';
  const tail = dot >= 0 ? s.slice(dot + 1) : s;
  return `${entryUid}/${slug(head && /^\d+$/.test(tail) ? head : s)}`;
}

type FloorDefaults = Defaults & Record<string, any>;

function opening(o: any, ow: string, d: FloorDefaults): { kind: Opening['kind']; width: number; off: number } {
  if (!isObj(o)) throw new HouseError(`${ow}: an opening is a mapping ({type, offset, width ...})`);
  const kind = get(o, 'type', 'window');
  if (!['window', 'door', 'open'].includes(kind)) throw new HouseError(`${ow}: type must be window, door or open`);
  const width = num(get(o, 'width', kind === 'door' ? d.door_width : d.window_width), `${ow} width`);
  if (!has(o, 'offset')) throw new HouseError(`${ow}: needs offset (metres from the wall's \`from\` point to the opening's near edge)`);
  return { kind, width, off: num(o.offset, `${ow} offset`) };
}

function openings(w: Record<string, any>, where: string): unknown[] {
  if (!truthy(w.openings)) return [];
  if (!Array.isArray(w.openings)) throw new HouseError(`${where}: openings must be a list`);
  return w.openings;
}

function windowExtra(op: Opening, o: Record<string, any>, ow: string) {
  if (op.kind !== 'window') return;
  for (const k of ['sill', 'head'] as const) if (has(o, k)) op[k] = num(o[k], `${ow} ${k}`);
  if (o.frame === false) op.frame = false;                 // the window itself is in an imported model
}

function doorCommon(dd: Record<string, any>, o: Record<string, any>, outer: boolean, width: number, d: FloorDefaults, ow: string, flId: string, i: number, j: number) {
  const entity = truthy(dd.entity) ? dd.entity : truthy(o.entity) ? o.entity : null;
  return {
    name: truthy(dd.name) ? String(dd.name) : truthy(o.name) ? String(o.name) : `Door ${flId} ${i + 1}.${j + 1}`,
    width,
    entity,
    swing: num(get(dd, 'swing', 80), `${ow} swing`),
    outer: truthy(get(dd, 'outer', outer)),
    material: get(dd, 'material', outer ? 'door' : 'door_inner'),
    glass: dd.glass ?? null,
    height: num(get(dd, 'height', d.door_height), `${ow} height`),
    open: num(get(dd, 'open', 0), `${ow} open`),
    src: `${flId}.walls[${i}].openings[${j}]`,
  };
}

/** A wall's finish per face: {side: material or "#rrggbb"}, the side n/s/e/w or left/right seen from
 *  `from` towards `to`. A property of the wall, never a part of its own. */
export function finish(w: Record<string, any>, a: number[], b: number[], horiz: boolean, where: string): Partial<Record<Side, string>> {
  const f = w.finish;
  if (!isObj(f)) throw new HouseError(`${where}: finish must be a mapping of a side (n, s, e, w, left, right) to a material or colour`);
  const fwd = horiz ? b[0] - a[0] > 0 : b[1] - a[1] > 0;
  const lr: Record<string, Side> = {
    left: horiz ? (fwd ? 'n' : 's') : (fwd ? 'w' : 'e'),
    right: horiz ? (fwd ? 's' : 'n') : (fwd ? 'e' : 'w'),
  };
  const out: Partial<Record<Side, string>> = {};
  for (const [k, v] of Object.entries(f)) {
    const side = (lr[k] ?? k) as Side;
    if (!SIDES.includes(side) || (side === 'n' || side === 's') !== horiz) {
      throw new HouseError(`${where}: finish side '${k}': a wall running ${horiz ? 'east-west' : 'north-south'} has the sides ${horiz ? 'n/s (left/right)' : 'e/w (left/right)'}`);
    }
    if (v === null || v === undefined || !String(v).trim()) continue;
    out[side] = String(v);
  }
  return out;
}

function wall(w0: unknown, i: number, flId: string, d: FloorDefaults): [Wall, Door[]] {
  const where = `floor ${flId}, wall ${i + 1}`;
  let w: Record<string, any>;
  if (Array.isArray(w0)) w = { from: w0.slice(0, 2), to: w0.slice(2, 4) };
  else if (isObj(w0)) w = w0;
  else throw new HouseError(`${where}: a wall is {from, to, ...} or [x0, y0, x1, y1]`);
  const a = pt(w.from, `${where} from`);
  const b = pt(w.to, `${where} to`);
  if (Math.abs(a[0] - b[0]) > 1e-6 && Math.abs(a[1] - b[1]) > 1e-6) return diagonalWall(w, i, flId, d, a, b, where);
  const horiz = Math.abs(a[1] - b[1]) < 1e-6;
  const outer = truthy(get(w, 'outer', false));
  const t = num(get(w, 'thickness', outer ? d.outer_wall : d.wall), `${where} thickness`);
  const ext = truthy(get(w, 'extend', true)) ? t / 2 : 0;          // walls run on by half their thickness, so corners close
  let r: number[];
  if (horiz) {
    const [x0, x1] = [a[0], b[0]].sort((p, q) => p - q);
    r = [x0 - ext, a[1] - t / 2, x1 + ext, a[1] + t / 2];
  } else {
    const [y0, y1] = [a[1], b[1]].sort((p, q) => p - q);
    r = [a[0] - t / 2, y0 - ext, a[0] + t / 2, y1 + ext];
  }
  const axis = horiz ? 0 : 1;
  const sign = b[axis] >= a[axis] ? 1 : -1;
  const ops: Opening[] = [];
  const doors: Door[] = [];
  openings(w, where).forEach((o: any, j: number) => {
    const ow = `${where}, opening ${j + 1}`;
    const { kind, width, off } = opening(o, ow, d);
    const lo = sign > 0 ? a[axis] + off : a[axis] - off - width;
    const hi = lo + width;
    const length = Math.abs(b[axis] - a[axis]);
    if (off < -1e-6 || off + width > length + t + 1e-6) {
      throw new HouseError(`${ow}: does not fit in the wall (offset ${off.toFixed(2)} + width ${width.toFixed(2)} > length ${length.toFixed(2)})`);
    }
    const op: Opening = { a: round(lo, 4), b: round(hi, 4), kind };
    windowExtra(op, o, ow);
    ops.push(op);
    if (kind === 'door' && truthy(get(o, 'leaf', true))) {
      const dd: Record<string, any> = isObj(o.door) ? o.door : {};
      const hingeEnd = get(dd, 'hinge', 'start');
      const [near, far] = sign > 0 ? [lo, hi] : [hi, lo];         // the opening's end nearer the wall's `from` point, and the other
      const hu = hingeEnd === 'start' ? near : far;
      const fu = hingeEnd === 'start' ? far : near;
      const c = horiz ? a[1] : a[0];
      let opens = dd.opens;
      if (opens === undefined || opens === null) opens = horiz ? 'n' : 'e';
      if (!(opens in DIRS) || (horiz && 'ew'.includes(opens)) || (!horiz && 'ns'.includes(opens))) {
        throw new HouseError(`${ow}: opens must be ${horiz ? 'n or s' : 'e or w'} for this wall`);
      }
      doors.push({
        ...doorCommon(dd, o, outer, width, d, ow, flId, i, j),
        hinge: horiz ? [hu, c] : [c, hu],
        free: horiz ? [fu, c] : [c, fu],
        opens,
      });
    }
  });
  const out: Wall = {
    rect: r.map((v) => round(v, 4)) as Rect,
    horiz,
    ops: ops.sort((p, q) => p.a - q.a),
    outer,
    material: get(w, 'material', 'wall'),
    facade: w.facade ?? null,
    plinth: w.plinth ?? null,
    top: w.top ?? null,
    src: `${flId}.walls[${i}]`,
    line: [[round(a[0], 4), round(a[1], 4)], [round(b[0], 4), round(b[1], 4)], round(t, 4)],   // the centre line (wall editing)
  };
  if (truthy(w.finish)) out.finish = finish(w, a, b, horiz, where);
  if (truthy(w.out)) out.out = w.out;
  return [out, doors];
}

/** A wall at an angle: built along its own axis (local x from `from`, 0 .. length) and turned into
 *  place. Its rect is the bounding box. */
function diagonalWall(w: Record<string, any>, i: number, flId: string, d: FloorDefaults, a: number[], b: number[], where: string): [Wall, Door[]] {
  const outer = truthy(get(w, 'outer', false));
  const t = num(get(w, 'thickness', outer ? d.outer_wall : d.wall), `${where} thickness`);
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  const ux = dx / length;
  const uy = dy / length;
  const nx = -uy;                                                 // the wall's left side (local +y)
  const ny = ux;
  const corners: P2[] = [];
  for (const s of [0, length]) for (const v of [-t / 2, t / 2]) corners.push([a[0] + ux * s + nx * v, a[1] + uy * s + ny * v]);
  const r = [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))];
  const ops: Opening[] = [];
  const doors: Door[] = [];
  openings(w, where).forEach((o: any, j: number) => {
    const ow = `${where}, opening ${j + 1}`;
    const { kind, width, off } = opening(o, ow, d);
    const lo = off;
    const hi = lo + width;
    if (lo < -1e-6 || hi > length + 1e-6) {
      throw new HouseError(`${ow}: does not fit in the wall (offset ${lo.toFixed(2)} + width ${width.toFixed(2)} > length ${length.toFixed(2)})`);
    }
    const op: Opening = { a: round(lo, 4), b: round(hi, 4), kind };
    windowExtra(op, o, ow);
    ops.push(op);
    if (kind === 'door' && truthy(get(o, 'leaf', true))) {
      const dd: Record<string, any> = isObj(o.door) ? o.door : {};
      const [hu, fu] = get(dd, 'hinge', 'start') === 'start' ? [lo, hi] : [hi, lo];
      const at = (u: number): P2 => [round(a[0] + ux * u, 4), round(a[1] + uy * u, 4)];
      const opens = get(dd, 'opens', 'left');
      let vx: number;
      let vy: number;
      if (opens === 'left' || opens === 'right') [vx, vy] = opens === 'left' ? [nx, ny] : [-nx, -ny];
      else if (opens in DIRS) [vx, vy] = DIRS[opens as Side];
      else throw new HouseError(`${ow}: opens must be left or right (seen from \`from\` towards \`to\`), or n/s/e/w`);
      if (Math.abs(vx * nx + vy * ny) < 0.2) throw new HouseError(`${ow}: opens '${opens}' runs along the wall`);
      doors.push({
        ...doorCommon(dd, o, outer, width, d, ow, flId, i, j),
        hinge: at(hu),
        free: at(fu),
        opens_vec: [vx, vy],
        opens: 'n',
      });
    }
  });
  return [{
    rect: r.map((v) => round(v, 4)) as Rect,
    horiz: true,
    ops: ops.sort((p, q) => p.a - q.a),
    outer,
    material: get(w, 'material', 'wall'),
    facade: w.facade ?? null,
    plinth: w.plinth ?? null,
    top: w.top ?? null,
    src: `${flId}.walls[${i}]`,
    angle: round(ang, 4),
    origin: [a[0], a[1]],
    length: round(length, 4),
    thickness: t,
    ...(truthy(w.finish) ? { finish: finishAngled(w, where) } : {}),
    ...(truthy(w.out) ? { out: w.out } : {}),
  }, doors];
}

/** An angled wall's finish: ha-house3d ignores it; here left/right are kept as they are (n/s/e/w too). */
function finishAngled(w: Record<string, any>, where: string): Partial<Record<Side, string>> {
  if (!isObj(w.finish)) throw new HouseError(`${where}: finish must be a mapping of a side (n, s, e, w, left, right) to a material or colour`);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(w.finish)) if (v !== null && v !== undefined && String(v).trim()) out[k] = String(v);
  return out as Partial<Record<Side, string>>;
}

function room(r: any, i: number, flId: string): Room {
  if (!isObj(r) || !has(r, 'key') || (!has(r, 'rects') && !has(r, 'points'))) {
    throw new HouseError(`floor ${flId}, room ${i + 1} needs key and rects (or points)`);
  }
  let rr: Record<string, any> = r;
  if (truthy(r.points)) {                                       // an outline: counter-clockwise, its bounding box as the rect
    if (!Array.isArray(r.points)) throw new HouseError(`floor ${flId}, room ${r.key}: points must be a list of [x, y]`);
    const pts: P2[] = r.points.map((p: any, k: number) => pt(p, `floor ${flId}, room ${r.key} point ${k + 1}`) as P2);
    let area = 0;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k];
      const q = pts[(k + 1) % pts.length];
      area += p[0] * q[1] - q[0] * p[1];
    }
    if (area < 0) pts.reverse();
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    rr = { ...r, points: pts, rects: [[Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]] };
  }
  if (!Array.isArray(rr.rects)) throw new HouseError(`floor ${flId}, room ${r.key}: rects must be a list of [x0, y0, x1, y1]`);
  return {
    ...rr,
    key: String(rr.key),
    rects: rr.rects.map((x: unknown) => rect(x, `floor ${flId}, room ${rr.key}`)),
    name: truthy(rr.name) ? String(rr.name) : capitalize(String(rr.key).replace(/_/g, ' ')),
    src: `${flId}.rooms[${i}]`,
  } as Room;
}

function stair(s: any, i: number, flId: string): Stair {
  const where = `floor ${flId}, stairs ${i + 1}`;
  if (!isObj(s)) throw new HouseError(`${where}: stairs are {rect, up, rise, steps}`);
  const up = get(s, 'up', 'n');
  if (!SIDES.includes(up)) throw new HouseError(`${where}: up must be n, s, e or w`);
  return { ...s, rect: rect(s.rect, `${where} rect`), up, src: `${flId}.stairs[${i}]` } as Stair;
}

function items(list: unknown, sec: string, lst: string, ids: Map<string, string>, where: string): Item[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new HouseError(`${where}: must be a list`);
  return list.map((e, i) => {
    if (!isObj(e)) throw new HouseError(`${where}[${i}]: must be a mapping`);
    const type = lst === 'lamps' ? String(get(e, 'type', 'lamp')) : String(get(e, 'type', 'box'));
    return { ...e, type, uid: ids.get(uidKey(sec, lst, i))!, src: `${sec}.${lst}[${i}]` } as Item;
  });
}

function roof(r: any, src: string, floorIds: string[]): Roof {
  if (!isObj(r)) throw new HouseError(`${src}: a roof is a mapping ({type, pitch, overhang, material ...})`);
  const type = get(r, 'type', ROOF_DEFAULTS.type);
  if (!['gable', 'hip', 'flat', 'shed'].includes(type)) throw new HouseError(`${src}: type must be gable, hip, flat or shed`);
  const t = type as Roof['type'];
  if (r.floor !== undefined && r.floor !== null && !floorIds.includes(String(r.floor))) {
    throw new HouseError(`${src}: floor '${r.floor}' is not one of the floors (${floorIds.join(', ')})`);
  }
  if (r.ridge !== undefined && r.ridge !== null && r.ridge !== 'x' && r.ridge !== 'y') throw new HouseError(`${src}: ridge must be x or y`);
  if (r.low !== undefined && r.low !== null && !SIDES.includes(r.low)) throw new HouseError(`${src}: low must be n, s, e or w`);
  let chimney: Roof['chimney'] = null;
  if (truthy(r.chimney)) {
    if (!isObj(r.chimney)) throw new HouseError(`${src}.chimney: a chimney is {at: [x, y], size: [w, d], material}`);
    chimney = {
      at: pt(r.chimney.at, `${src}.chimney at`) as P2,
      size: truthy(r.chimney.size) ? (pt(r.chimney.size, `${src}.chimney size`) as P2) : [...ROOF_DEFAULTS.chimney.size],
      material: String(get(r.chimney, 'material', ROOF_DEFAULTS.chimney.material)),
    };
  }
  const out: Roof = {
    ...r,
    name: truthy(r.name) ? String(r.name) : '',
    type: t,
    rect: truthy(r.rect) ? rect(r.rect, `${src}.rect`) : null,
    floor: r.floor === undefined || r.floor === null ? null : String(r.floor),
    eave: r.eave === undefined || r.eave === null ? null : num(r.eave, `${src}.eave`),
    pitch: num(get(r, 'pitch', ROOF_DEFAULTS.pitch[t]), `${src}.pitch`),
    overhang: num(get(r, 'overhang', ROOF_DEFAULTS.overhang), `${src}.overhang`),
    material: String(get(r, 'material', ROOF_DEFAULTS.material)),
    gables: r.gables === undefined || r.gables === null ? null : String(r.gables),
    gutters: r.gutters === undefined ? ROOF_DEFAULTS.gutters : r.gutters === null || r.gutters === false ? null : String(r.gutters),
    chimney,
    src,
  };
  if (r.ridge === 'x' || r.ridge === 'y') out.ridge = r.ridge;
  else delete out.ridge;
  if (t === 'shed') out.low = r.low ?? 's';
  else if (r.low) out.low = r.low;
  else delete out.low;
  return out;
}

export interface NormalizeOptions {
  /** The house file's folder (models are relative to it); kept for callers, the normalized house does not hold it. */
  dir?: string;
  /** Collects warnings (keys that are read no more, such as site.card). */
  warnings?: string[];
}

/** The normalized house (src/core/spec.ts) from a house file read as plain data. Throws HouseError. */
export function normalize(raw: unknown, opts: NormalizeOptions = {}): House {
  if (!isObj(raw)) throw new HouseError('the house file must be a mapping');
  const house = raw;
  const warn = (m: string) => opts.warnings?.push(m);
  if (has(house, 'format') && house.format !== 1) throw new HouseError(`format ${JSON.stringify(house.format)} is not known here (this program reads format 1)`);
  if (has(house, 'defaults') && house.defaults !== null && !isObj(house.defaults)) throw new HouseError('defaults must be a mapping');
  const d: FloorDefaults = { ...DEFAULTS, ...(house.defaults || {}) };
  const site0: Record<string, any> = isObj(house.site) ? { ...house.site } : {};
  const floors = house.floors;
  if (!Array.isArray(floors) || floors.length === 0) throw new HouseError('the house needs at least one floor');
  const ids = uids(house);

  const outFloors: Floor[] = floors.map((fl: any, k: number) => {
    if (!isObj(fl)) throw new HouseError(`floor ${k + 1} must be a mapping`);
    if (!has(fl, 'id')) throw new HouseError(`floor ${k + 1} needs an id (basement, ground, upper ...)`);
    const id = pyStr(fl.id);
    const fd: FloorDefaults = { ...d };
    for (const x of ['wall', 'outer_wall', 'sill', 'head', 'door_height', 'cut', 'height'] as const) if (has(fl, x)) (fd as any)[x] = fl[x];
    const built = (Array.isArray(fl.walls) ? fl.walls : []).map((w: unknown, i: number) => wall(w, i, id, fd));
    const z = num(get(fl, 'z', 0), `floor ${id} z`);
    let facade = has(fl, 'facade') ? fl.facade : z >= 0 ? get(house, 'facade', 'brick') : false;
    if (facade === null || facade === undefined) facade = false;
    return {
      id,
      name: truthy(fl.name) ? String(fl.name) : capitalize(id),
      z,
      height: num(fd.height, `floor ${id} height`),
      cut: num(fd.cut, `floor ${id} cut`),
      sill: num(fd.sill, `floor ${id} sill`),
      head: num(fd.head, `floor ${id} head`),
      door_height: num(fd.door_height, `floor ${id} door_height`),
      ceiling: fl.ceiling ?? null,
      facade,
      facade_from: fl.facade_from !== undefined && fl.facade_from !== null ? num(fl.facade_from, `floor ${id} facade_from`) : null,
      walls: built.map((b: [Wall, Door[]]) => b[0]),
      doors: built.flatMap((b: [Wall, Door[]]) => b[1]),
      rooms: (Array.isArray(fl.rooms) ? fl.rooms : []).map((r: unknown, i: number) => room(r, i, id)),
      stairs: (Array.isArray(fl.stairs) ? fl.stairs : []).map((s: unknown, i: number) => stair(s, i, id)),
      furniture: items(fl.furniture, id, 'furniture', ids, `${id}.furniture`),
      devices: items(fl.devices, id, 'devices', ids, `${id}.devices`),
      lamps: items(fl.lamps, id, 'lamps', ids, `${id}.lamps`),
      motion: Array.isArray(fl.motion) ? fl.motion : [],
      leaks: Array.isArray(fl.leaks) ? fl.leaks : [],
      power: Array.isArray(fl.power) ? fl.power : [],
    } as Floor;
  });
  const floorIds = outFloors.map((f) => f.id);
  if (new Set(floorIds).size !== floorIds.length) throw new HouseError('floor ids must be different');

  // the house's footprint: the outer walls of the lowest floor at or above ground
  const above = outFloors.filter((f) => f.z >= -1e-6);
  const pool = above.length ? above : outFloors;
  const base = pool.reduce((m, f) => (f.z < m.z ? f : m), pool[0]);
  let outer = base.walls.filter((w) => w.outer).map((w) => w.rect);
  if (!outer.length) outer = base.walls.map((w) => w.rect);
  if (!outer.length) throw new HouseError(`floor ${base.id} has no walls`);
  const fp: Rect = [Math.min(...outer.map((r) => r[0])), Math.min(...outer.map((r) => r[1])), Math.max(...outer.map((r) => r[2])), Math.max(...outer.map((r) => r[3]))];

  // roofs: site.roofs, or the old single site.roof
  if (has(site0, 'roof') && has(site0, 'roofs') && truthy(site0.roof) && truthy(site0.roofs)) {
    throw new HouseError('site: give site.roofs (a list) or the old site.roof, not both');
  }
  let roofs: Roof[] = [];
  if (truthy(site0.roofs)) {
    if (!Array.isArray(site0.roofs)) throw new HouseError('site.roofs must be a list of roofs');
    roofs = site0.roofs.map((r: unknown, i: number) => roof(r, `site.roofs[${i}]`, floorIds));
  } else if (truthy(site0.roof)) {
    roofs = [roof(site0.roof, 'site.roof', floorIds)];
  }
  const names = new Set<string>();
  roofs.forEach((r, i) => {
    if (!r.name) r.name = roofs.length > 1 ? `Roof ${i + 1}` : 'Roof';
    if (names.has(r.name)) throw new HouseError(`${r.src}: the roof name '${r.name}' is given twice`);
    names.add(r.name);
  });
  if (has(site0, 'card')) warn('site.card is not read any more (home-studio works the site values out itself); it is ignored');

  const site: Site = {
    ...site0,
    grade: num(get(site0, 'grade', 0), 'site.grade'),
    plot: has(site0, 'plot') ? rect(site0.plot, 'site.plot') : [fp[0] - 10, fp[1] - 10, fp[2] + 10, fp[3] + 10],
    footprint: fp.map((v) => round(v, 3)) as Rect,
    ground: site0.ground === false ? false : site0.ground === undefined || site0.ground === null ? 'ground' : String(site0.ground),
    roofs,
    outdoor: items(site0.outdoor, 'site', 'outdoor', ids, 'site.outdoor'),
  };
  delete (site as any).roof;
  delete (site as any).card;
  for (const k of ['center', 'outdoor_center'] as const) if (has(site0, k)) site[k] = pt(site0[k], `site.${k}`) as P2;
  for (const k of ['latitude', 'longitude', 'lift'] as const) if (has(site0, k)) site[k] = num(site0[k], `site.${k}`);
  if (has(site0, 'rain')) {
    const r = site0.rain;
    if (!isObj(r)) throw new HouseError('site.rain must be a mapping {axis, ridge, half, eave, slope, low}');
    const out: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(r)) out[k] = k === 'axis' ? String(v) : num(v, `site.rain.${k}`);
    site.rain = out;
  }

  const mats: Record<string, MaterialSpec> = {};
  if (house.materials !== undefined && house.materials !== null && !isObj(house.materials)) throw new HouseError('materials must be a mapping of id to {color ...}');
  for (const [k, v] of Object.entries(house.materials || {})) {
    if (!isObj(v) || !has(v, 'color')) throw new HouseError(`material ${k} needs a color (#rrggbb)`);
    mats[k] = v as MaterialSpec;
  }
  const language = get(house, 'language', 'en');
  return {
    format: 1,
    name: truthy(house.house) ? String(house.house) : truthy(house.name) ? String(house.name) : 'House',
    language: language === null ? 'en' : String(language),
    defaults: d,
    site,
    materials: mats,
    floors: outFloors,
    grid: house.grid ?? null,
    car: house.car ?? null,
    extra: house.extra ?? house.twin ?? null,
  };
}
