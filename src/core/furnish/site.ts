// One room as the furnishing planner sees it (#977): its wall faces with their windows, what stands there, what must stay
// free (door swings and the ways through, the floor in front of an appliance, behind a chair) and whether one can still
// walk. The planner asks `fits` for one piece at a time and `ways` for the room; both use the same measures as "Check the
// house" (feasibility-checks.ts, geom/clearance.ts). Pure: no clock and no randomness, the same calls give the same answers.
import type { Floor, House, Item, P2 } from '../spec.ts';
import { applianceZones, blocksSeat, SEAT, seatZones, WINDOW_COVER, windowCover, windowZones, type WindowZone } from '../feasibility-checks.ts';
import { bodyOf, bodyPenetration, comparePair, footprint, penetration, polyDistance, rotatedRect, TOL, type Body, type FloorScene, type Poly } from '../../geom/clearance.ts';
import { roomGeometry, type RoomGeometry } from '../../geom/room-geometry.ts';
import { ceilingOf } from '../../geom/site.ts';
import { openPassages } from '../../geom/spatial.ts';

/** The free width people walk in, metres, and how close to a piece they must get. */
export const WALK = 0.8;
const REACH = 0.9;

export const add = (p: P2, q: P2, k = 1): P2 => [p[0] + q[0] * k, p[1] + q[1] * k];
export const sub = (p: P2, q: P2): P2 => [p[0] - q[0], p[1] - q[1]];
export const dot = (p: P2, q: P2) => p[0] * q[0] + p[1] * q[1];
export const dist = (p: P2, q: P2) => Math.hypot(p[0] - q[0], p[1] - q[1]);
export const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
/** The front of a thing: +y at rot 0; and the turn whose front is `d`. */
export const frontOf = (rot: number): P2 => { const a = rot * Math.PI / 180; return [-Math.sin(a), Math.cos(a)]; };
export const rotFacing = (d: P2) => turn(Math.atan2(-d[0], d[1]) * 180 / Math.PI);
export const turn = (deg: number) => { let v = ((deg % 360) + 360) % 360; if (v > 180) v -= 360; return Math.round(v * 10) / 10 + 0; };
/** A point given in a thing's own frame (x to its right seen in plan at rot 0, y to its front). */
export const local = (at: P2, rot: number, x: number, y: number): P2 => { const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [at[0] + x * c - y * s, at[1] + x * s + y * c]; };

type Box = [number, number, number, number];
const boxOf = (p: Poly): Box => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const [x, y] of p) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; } return [a, b, c, d]; };
const apart = (a: Box, b: Box) => a[0] >= b[2] || b[0] >= a[2] || a[1] >= b[3] || b[1] >= a[3];
const ccw = (p: Poly): Poly => { let s = 0; p.forEach((v, i) => { const w = p[(i + 1) % p.length]!; s += v[0] * w[1] - w[0] * v[1]; }); return s < 0 ? [...p].reverse() : p; };
const inPoly = (poly: Poly, p: P2) => poly.every((a, i) => { const b = poly[(i + 1) % poly.length]!; return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-9; });
const distTo = (poly: Poly, p: P2) => poly.length > 2 && inPoly(poly, p) ? 0 : Math.min(...poly.map((a, i) => { const c = poly[(i + 1) % poly.length]!, dx = c[0] - a[0], dy = c[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t); }));

/** A stretch of wall face that looks into the room, from `a` along `t` for `len` metres; `n` points into the room. */
export interface Face { a: P2; t: P2; n: P2; len: number; rot: number; wall: number; outer: boolean; top?: number; windows: { from: number; to: number; sill: number; head: number; ref: WindowZone }[]; radiators: { from: number; to: number; out: number }[] }
interface Zone { poly: Poly; box: Box; z1: number; why: Why; seat?: boolean; of?: string; /** only what is taller than this is in the way: a view */ over?: number }
/** Why a piece does not fit somewhere. */
export type Why = 'outside' | 'wall' | 'overlap' | 'door' | 'window' | 'clearance' | 'ceiling';
export interface Mark { solids: number; zones: number; access: number }
interface Solid { body: Body; box: Box; cells: number[] }

export interface Placing { type: string; model?: string; size: [number, number, number]; at: P2; rot: number; z?: number }

export class RoomSite {
  readonly geom: RoomGeometry;
  readonly faces: Face[] = [];
  readonly windows: WindowZone[];
  readonly doors: { at: P2; into: P2; outer: boolean; width: number }[] = [];
  readonly centre: P2;
  readonly area: number;
  private solids: Solid[] = [];
  private zones: Zone[] = [];
  private edges: [P2, P2][];
  private access: { polys: Poly[] }[] = [];
  private walls: { poly: Poly; box: Box; top?: number }[];
  private ceil: ((x: number, y: number) => number) | null;
  private cell: number; private cols: number; private rows: number;
  private open: boolean[]; private count: Uint16Array;
  private exits: number[][] = [];
  private together: number[] = [];
  private n = 0;

  /** `keep`: the bodies that stay in the room (or beside it); what is to be replaced is not among them. */
  constructor(readonly house: House, readonly floor: Floor, readonly key: string, private sc: FloorScene, keep: readonly Body[]) {
    const room = floor.rooms.find((r) => r.key === key)!;
    this.geom = roomGeometry(room);
    this.area = this.geom.area;
    const [x0, y0, x1, y1] = this.geom.bounds, near: Box = [x0 - 1.5, y0 - 1.5, x1 + 1.5, y1 + 1.5];
    this.centre = [(x0 + x1) / 2, (y0 + y1) / 2];
    const ring = (p: readonly P2[]): [P2, P2][] => p.map((a, i) => [a, p[(i + 1) % p.length]!]);
    this.edges = room.points ? ring(room.points as P2[]) : (room.rects ?? []).flatMap(([a, b, c, d]) => ring([[a, b], [c, b], [c, d], [a, d]]));
    if (!this.geom.contains(this.centre)) this.centre = this.inner();
    this.ceil = ceilingOf(floor, house)?.ceil ?? null;
    this.walls = sc.pieces.map((p) => ({ poly: ccw(p.body), box: boxOf(p.body), top: p.top })).filter((w) => !apart(w.box, near));
    this.windows = windowZones(floor, [{ key, g: this.geom }]);

    // --- walking: a grid of points one can stand on with WALK to spare
    this.cell = Math.max(0.1, Math.sqrt(this.area / 3000));
    this.cols = Math.max(1, Math.ceil((x1 - x0) / this.cell)); this.rows = Math.max(1, Math.ceil((y1 - y0) / this.cell));
    this.count = new Uint16Array(this.cols * this.rows);
    this.open = Array.from({ length: this.cols * this.rows }, (_, k) => { const p = this.at(k); return this.geom.contains(p) && !this.walls.some((w) => (w.top ?? 9) > 0.4 && p[0] > w.box[0] - WALK / 2 && p[0] < w.box[2] + WALK / 2 && p[1] > w.box[1] - WALK / 2 && p[1] < w.box[3] + WALK / 2 && distTo(w.poly, p) < WALK / 2 - 1e-6); });

    // --- what is built in and does not come as a body: stairs, openings in the floor, solid blocks
    const rect = ([a, b, c, d]: readonly number[]): Poly => [[a!, b!], [c!, b!], [c!, d!], [a!, d!]];
    const masses: Poly[] = [...floor.stairs.map((s) => rect(s.rect.map(Number))), ...(floor.wells ?? []).filter((w) => w.kind !== 'hatch').flatMap((w) => w.rects.map((r) => rect(r))), ...(floor.blocks ?? []).map((b) => ccw(b.points as Poly))];
    for (const poly of masses) { const b = boxOf(poly); if (!apart(b, near)) this.push({ id: `mass${this.n++}`, uid: '', src: '', kind: 'furniture', type: 'mass', floor: floor.id, at: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], rot: 0, size: [b[2] - b[0], b[3] - b[1], 2.2], shape: poly, z0: 0, z1: 2.2, covering: false, flags: [] }); }

    // --- doors, open passages, appliances and the seats that are here
    for (const z of sc.doors) for (const p of [z.swing, z.passage]) if (p.length && !apart(boxOf(p), near)) this.zone(p, z.height, 'door');
    const passages = openPassages(floor, WALK).filter((p) => !apart(boxOf(p.poly), near));
    for (const p of passages) this.zone(p.poly, 2, 'door');
    for (const b of keep) if (!apart(boxOf(b.shape), near)) this.push(b);
    for (const z of applianceZones(keep)) this.zone(z.zone, keep.find((b) => b.id === z.id)?.z1 ?? 2, 'clearance');
    for (const z of seatZones(sc.bodies)) if (keep.some((b) => b.id === z.id)) this.zone(z.zone, 0.5, 'clearance', { seat: true, of: z.at });

    const mid = (p: Poly): P2 => { const b = boxOf(p); return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; };
    const way = (poly: Poly, outer: boolean) => {
      const c = mid(poly), cells = this.open.flatMap((ok, k) => (ok && dist(this.at(k), c) < 1.1 ? [k] : []));
      const dirs: P2[] = [[1, 0], [-1, 0], [0, 1], [0, -1]], into = dirs.find((d) => this.geom.contains(add(c, d, 0.45)) && !this.walls.some((w) => distTo(w.poly, add(c, d, 0.45)) < 0.05));
      if (cells.length) { this.exits.push(cells); this.doors.push({ at: c, into: into ?? [0, 0], outer, width: Math.min(boxOf(poly)[2] - boxOf(poly)[0], boxOf(poly)[3] - boxOf(poly)[1]) }); }
    };
    const outerDoor = (src: string) => { const m = /walls\[(\d+)\]/.exec(src); return !!(m && floor.walls[Number(m[1])]?.outer); };
    for (const z of sc.doors) if (z.passage.length && !apart(boxOf(z.passage), near)) way(ccw(z.passage), outerDoor(z.id));
    for (const p of passages) way(ccw(p.poly), false);
    // where the room goes on into another with no wall between: one can walk there too, along the whole edge
    const others = floor.rooms.filter((r) => r.key !== key).flatMap((r) => { try { return [roomGeometry(r)]; } catch { return []; } });
    this.edges.forEach(([a, b]) => {
      const l = dist(a, b), steps = Math.max(1, Math.round(l / 0.2)), cells = new Set<number>();
      for (let s = 0; s < steps; s++) {
        const p: P2 = [a[0] + (b[0] - a[0]) * (s + 0.5) / steps, a[1] + (b[1] - a[1]) * (s + 0.5) / steps];
        if (this.walls.some((w) => distTo(w.poly, p) < 0.02) || !others.some((g) => [[0.1, 0], [-0.1, 0], [0, 0.1], [0, -0.1]].some(([x, y]) => g.contains([p[0] + x!, p[1] + y!])))) continue;
        this.open.forEach((ok, k) => { if (ok && dist(this.at(k), p) < 0.5) cells.add(k); });
      }
      if (cells.size) this.exits.push([...cells]);
    });
    this.together = this.reach();
    this.buildFaces(keep);
    // light switches and thermostats are not to be covered
    for (const e of floor.electrical ?? []) if (e.type === 'switch' || e.type === 'thermostat') {
      const p = rotatedRect(add([e.at[0], e.at[1]], e.normal, 0.06), 0.12, 0.1, rotFacing(e.normal));
      if (this.geom.contains(add([e.at[0], e.at[1]], e.normal, 0.1))) this.switches.push({ poly: p, box: boxOf(p), z: e.height });
    }
  }
  private switches: { poly: Poly; box: Box; z: number }[] = [];

  private inner(): P2 {
    // the middle of an L-shaped room lies outside it: the point farthest from the walls instead
    const [x0, y0, x1, y1] = this.geom.bounds;
    let best: P2 = this.geom.label, far = -1;
    for (let x = x0 + 0.1; x < x1; x += 0.2) for (let y = y0 + 0.1; y < y1; y += 0.2) if (this.geom.contains([x, y])) {
      const d = Math.min(...this.edges.map((e) => distTo(e, [x, y])));
      if (d > far + 1e-9) { far = d; best = [x, y]; }
    }
    return best;
  }

  private buildFaces(keep: readonly Body[]): void {
    for (const p of this.sc.pieces) for (const f of p.faces) {
      const l = dist(f.a, f.b);
      if (l < 0.3) continue;
      const t: P2 = [(f.b[0] - f.a[0]) / l, (f.b[1] - f.a[1]) / l], n: P2 = f.side === 'left' ? [-t[1], t[0]] : [t[1], -t[0]];
      const steps = Math.ceil(l / 0.05), free = Array.from({ length: steps }, (_, i) => { const q = add(add(f.a, t, (i + 0.5) * l / steps), n, 0.04); return this.geom.contains(q) && !this.walls.some((w) => inPoly(w.poly, q)); });
      for (let i = 0; i < steps;) {
        if (!free[i]) { i++; continue; }
        let j = i;
        while (j < steps && free[j]) j++;
        const from = i * l / steps, len = (j - i) * l / steps;
        i = j;
        if (len < 0.3) continue;
        const a = add(f.a, t, from), wall = this.floor.walls[p.wall.index];
        const along = (q: P2) => dot(sub(q, a), t);
        const windows = this.windows.filter((w) => w.wall === p.wall.index && Math.sign(dot(sub(mean(w.zone), a), n)) > 0).map((w) => { const m = along(w.at); return { from: m - w.width / 2, to: m + w.width / 2, sill: w.sill, head: w.head, ref: w }; }).filter((w) => w.to > 0 && w.from < len);
        const radiators = keep.filter((b) => /radiator/i.test(b.type) && b.z0 < 1 && polyDistance([a, add(a, t, len), add(add(a, t, len), n, 0.01), add(a, n, 0.01)], b.shape) < 0.25).map((b) => { const u = b.shape.map(along), v = b.shape.map((q) => dot(sub(q, a), n)); return { from: Math.min(...u), to: Math.max(...u), out: Math.max(...v) }; });
        this.faces.push({ a, t, n, len, rot: rotFacing(n), wall: p.wall.index, outer: !!wall?.outer, ...(p.top !== undefined ? { top: p.top } : {}), windows, radiators });
      }
    }
  }

  private at(k: number): P2 { return [this.geom.bounds[0] + (k % this.cols + 0.5) * this.cell, this.geom.bounds[1] + (Math.floor(k / this.cols) + 0.5) * this.cell]; }
  ceilingAt(p: P2): number { return this.ceil ? Math.min(this.floor.height, this.ceil(p[0], p[1])) : this.floor.height; }

  // ---- what stands here --------------------------------------------------------------------------------------------
  body(p: Placing, id = `new${this.n++}`): Body { return bodyOf({ ...p, uid: id, id, src: '' } as unknown as Item, 'furniture', this.floor.id)!; }
  bodies(): Body[] { return this.solids.map((s) => s.body); }
  mark(): Mark { return { solids: this.solids.length, zones: this.zones.length, access: this.access.length }; }
  rewind(m: Mark): void {
    for (const s of this.solids.splice(m.solids)) for (const k of s.cells) this.count[k]!--;
    this.zones.length = m.zones; this.access.length = m.access;
  }
  private push(b: Body): void {
    const cells: number[] = [], R = WALK / 2, [bx, by] = this.geom.bounds;
    if (!b.covering && b.z0 < 1.9 && b.kind !== 'lamp') for (const poly of footprint(b)) {
      const q = ccw(poly), x = boxOf(q);
      for (let j = Math.max(0, Math.floor((x[1] - R - by) / this.cell)); j <= Math.min(this.rows - 1, Math.floor((x[3] + R - by) / this.cell)); j++)
        for (let i = Math.max(0, Math.floor((x[0] - R - bx) / this.cell)); i <= Math.min(this.cols - 1, Math.floor((x[2] + R - bx) / this.cell)); i++) {
          const k = j * this.cols + i;
          if (this.open[k] && !cells.includes(k) && distTo(q, this.at(k)) < R - 1e-6) cells.push(k);
        }
    }
    for (const k of cells) this.count[k]!++;
    this.solids.push({ body: b, box: boxOf(b.shape), cells });
  }
  place(b: Body): void {
    this.push(b);
  }
  /** Floor that must stay free from now on. */
  zone(poly: Poly, z1: number, why: Why = 'clearance', o: { seat?: boolean; of?: string; over?: number } = {}): void { if (poly.length > 2) { const p = ccw(poly); this.zones.push({ poly: p, box: boxOf(p), z1, why, ...o }); } }
  /** One must be able to walk up to one of these. */
  needWay(polys: Poly[]): void { this.access.push({ polys: polys.map(ccw) }); }

  // ---- does it fit ---------------------------------------------------------------------------------------------------
  private inside(poly: Poly): boolean {
    return poly.every((v, i) => {
      const u = poly[(i + 1) % poly.length]!, n = Math.max(1, Math.ceil(dist(u, v) / 0.2));
      for (let j = 0; j < n; j++) if (!this.geom.contains([v[0] + (u[0] - v[0]) * j / n, v[1] + (u[1] - v[1]) * j / n])) return false;
      return true;
    });
  }
  /** Why `b` cannot stand there, or null. `on`: what it stands on or against (its own sofa, table), which it may meet. */
  fits(b: Body, on: readonly Body[] = []): Why | null {
    const box = boxOf(b.shape);
    for (const p of footprint(b)) if (!this.inside(p)) return 'outside';
    for (const w of this.walls) if (b.z0 < (w.top ?? 9) && !apart(box, w.box)) for (const p of footprint(b)) if ((penetration(p, w.poly) ?? 0) > TOL) return 'wall';
    for (const c of b.shape) if (this.ceilingAt(c) < b.z1 + 0.01) return 'ceiling';
    for (const z of this.zones) {
      if (z.why === 'door' ? b.z0 >= z.z1 : b.z0 >= z.z1 || b.covering) continue;
      if (z.seat && (SEAT.test(b.type) || on.some((o) => o.id === z.of))) continue;
      if (apart(box, z.box) || (z.over !== undefined && b.z1 <= z.over)) continue;
      for (const p of footprint(b)) if ((penetration(p, z.poly) ?? 0) > TOL) return z.why;
    }
    // a rug lies under furniture, not across a stair or a hole in the floor
    if (b.covering) return this.solids.some((s) => s.body.type === 'mass' && !apart(box, s.box) && bodyPenetration(b, s.body)! > TOL) ? 'overlap' : null;
    for (const s of this.solids) {
      if (on.includes(s.body) || apart(box, s.box)) continue;
      const pair = comparePair(b, s.body);
      if (pair?.kind === 'collision') return 'overlap';
      if (pair && pair.kind !== 'covering' && pair.kind !== 'contact' && b.z0 < 0.05 && s.body.z0 < 1.9 && s.body.z0 > 0.05 && !on.length && pair.kind === 'stacked' && s.body.z0 < b.z1 + 0.05) return 'overlap';
    }
    for (const w of this.windows) if (windowCover(b, w) >= (b.z1 > 1.5 ? 0.08 : WINDOW_COVER - 0.03)) return 'window';
    for (const s of this.switches) if (b.z0 < s.z + 0.05 && b.z1 > s.z - 0.05 && !apart(box, s.box)) return 'clearance';
    return null;
  }
  /** Whether a strip of floor is free of walls and of what stands on it. */
  clear(poly: Poly, but: readonly Body[] = [], z1 = 0.9): boolean {
    const p = ccw(poly), box = boxOf(p);
    return this.inside(p) && !this.walls.some((w) => !apart(box, w.box) && (penetration(p, w.poly) ?? 0) > TOL)
      && !this.solids.some((s) => !s.body.covering && s.body.z0 < z1 && !but.includes(s.body) && !apart(box, s.box) && footprint(s.body).some((q) => (penetration(p, q) ?? 0) > TOL));
  }
  meets(a: Body, b: Body): boolean { return (bodyPenetration(a, b) ?? 0) > TOL; }
  seatsFree(seats: readonly Body[], table: Body): boolean {
    return seatZones([...seats, table]).every((z) => {
      const p = ccw(z.zone), box = boxOf(p);
      return !this.walls.some((w) => !apart(box, w.box) && (penetration(p, w.poly) ?? 0) > TOL) && !this.zones.some((q) => q.why === 'door' && !apart(box, q.box) && (penetration(p, q.poly) ?? 0) > TOL)
        && !this.solids.some((s) => blocksSeat(s.body) && s.body !== table && !apart(box, s.box) && footprint(s.body).some((q) => (penetration(p, q) ?? 0) > TOL));
    });
  }

  // ---- can one walk ----------------------------------------------------------------------------------------------------
  private flood(): Int32Array {
    const mark = new Int32Array(this.open.length).fill(-1), free = (k: number) => this.open[k] && !this.count[k];
    let n = 0;
    for (let s = 0; s < mark.length; s++) {
      if (!free(s) || mark[s] !== -1) continue;
      const queue = [s];
      mark[s] = n;
      for (let q = 0; q < queue.length; q++) { const k = queue[q]!, x = k % this.cols; for (const m of [x ? k - 1 : -1, x < this.cols - 1 ? k + 1 : -1, k - this.cols, k + this.cols]) if (m >= 0 && m < mark.length && free(m) && mark[m] === -1) { mark[m] = n; queue.push(m); } }
      n++;
    }
    return mark;
  }
  private reach(mark = this.flood()): number[] {
    const main = this.exits.map((cells) => new Set(cells.filter((k) => mark[k]! >= 0).map((k) => mark[k]!)));
    return main.map((s, i) => (s.size ? Math.min(...s) : -1 - i));
  }
  /** Whether every way there was before is still WALK wide, and one comes up to every piece that needs it. */
  ways(): boolean {
    const mark = this.flood();
    const groups = this.exits.map((cells) => new Set(cells.flatMap((k) => (mark[k]! >= 0 ? [mark[k]!] : []))));
    const joined = (a: Set<number>, b: Set<number>) => [...a].some((x) => b.has(x));
    for (let i = 0; i < groups.length; i++) for (let j = i; j < groups.length; j++) if (this.together[i]! >= 0 && this.together[i] === this.together[j] && !joined(groups[i]!, groups[j]!)) return false;
    let home: Set<number> | null = null;
    const usable = groups.filter((_, i) => this.together[i]! >= 0);
    if (usable.length) home = usable[0]!;
    else { const n = new Map<number, number>(); for (const m of mark) if (m >= 0) n.set(m, (n.get(m) ?? 0) + 1); const top = [...n].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]; home = top ? new Set([top[0]]) : null; }
    if (!home) return true;      // too small to walk in at all: one stands at the door
    const cells: P2[] = [];
    mark.forEach((m, k) => { if (m >= 0 && home!.has(m)) cells.push(this.at(k)); });
    return this.access.every((a) => a.polys.some((p) => { const b = boxOf(p); return cells.some((c) => c[0] > b[0] - REACH && c[0] < b[2] + REACH && c[1] > b[1] - REACH && c[1] < b[3] + REACH && distTo(p, c) < REACH); }));
  }
  /** Share of the room's walkable floor that is still free. */
  roomLeft(): number { let a = 0, b = 0; this.open.forEach((ok, k) => { if (ok) { a++; if (!this.count[k]) b++; } }); return a ? b / a : 0; }

  /** The distance from a point to the nearest wall face. */
  toWall(p: P2): number { return Math.min(9, ...this.walls.map((w) => distTo(w.poly, p))); }
  toWindow(p: P2): number { return Math.min(9, ...this.windows.map((w) => dist(p, w.at))); }
  toDoor(p: P2): number { return Math.min(9, ...this.doors.map((d) => dist(p, d.at))); }
  toOutlet(p: P2): number { return Math.min(9, ...(this.floor.electrical ?? []).filter((e) => e.type === 'outlet' && this.geom.contains(add([e.at[0], e.at[1]], e.normal, 0.1))).map((e) => dist(p, [e.at[0], e.at[1]]))); }
}
const mean = (p: Poly): P2 => [p.reduce((s, v) => s + v[0], 0) / p.length, p.reduce((s, v) => s + v[1], 0) / p.length];

/** A strip of floor beside a body: in front of it, or along its right (1) or left (-1) side. */
export function strip(b: Body, depth: number, side: 0 | 1 | -1 = 0, inset = 0.02): Poly {
  const [w, d] = b.size;
  return side === 0
    ? [local(b.at, b.rot, -w / 2 + inset, d / 2 + inset), local(b.at, b.rot, w / 2 - inset, d / 2 + inset), local(b.at, b.rot, w / 2 - inset, d / 2 + depth), local(b.at, b.rot, -w / 2 + inset, d / 2 + depth)]
    : [local(b.at, b.rot, side * (w / 2 + inset), -d / 2 + inset), local(b.at, b.rot, side * (w / 2 + inset), d / 2 - inset), local(b.at, b.rot, side * (w / 2 + depth), d / 2 - inset), local(b.at, b.rot, side * (w / 2 + depth), -d / 2 + inset)];
}
