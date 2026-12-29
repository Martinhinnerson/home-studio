// Renovation feasibility assistant (#394): the checks a layout must pass, run on a loaded house. Pure: house in,
// findings with evidence (ids, measured depths) out. Used by `feasible --compare` (one run per alternative) and by
// `checkWidenDoor` (the wider leaf's swing).
//   doors      a door's swing or passage blocked by furniture, its swing by another wall or another door's swing
//   seating    chairs and stools at a table/desk/island/counter need pull-out room behind them
//   appliances fridge, dishwasher, oven, washer and dryer doors need opening room in front, and a fire free floor
//   windows    tall furniture in front of a window; habitable rooms without any window
import type { Floor, House, P2 } from './spec.ts';
import { CATALOGUE } from '../app/catalogue.ts';
import { floorScene, footprint, overlapArea, penetration, rotatedRect, TOL, type Body, type DoorZone, type FloorScene, type Poly } from '../geom/clearance.ts';
import { roomGeometry, type RoomGeometry } from '../geom/room-geometry.ts';
import { openingSpan, pointAt, resolveOpening, wallFrame } from '../geom/openings.ts';
import { wallIndexOf } from '../geom/clearance.ts';
import { wallId } from '../geom/wall-graph.ts';

const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const nominal = (type: string) => CATALOGUE.find(c => c.type === type)?.size;

export interface Hit { id: string; kind: string; /** how far it reaches into the zone, metres */ depth: number }
export interface DoorConflict { door: string; name: string; zone: 'swing' | 'passage'; by: Hit }
export interface SeatConflict { seat: string; at: string; /** pull-out room needed from the surface's edge, metres */ need: number; /** about how much is free */ free: number; by: Hit[] }
export interface ApplianceConflict { item: string; type: string; need: number; free: number; by: Hit[] }
export interface WindowBlock { window: string; room: string; by: string; /** share of the window's width covered */ covers: number; height: number; /** the window's width and its middle in plan */ width: number; at: P2 }
export interface DarkRoom { room: string; name: string }
export interface Assessment {
  doors: DoorConflict[];
  seating: SeatConflict[];
  appliances: ApplianceConflict[];
  windows: { blocked: WindowBlock[]; dark: DarkRoom[]; perRoom: Record<string, number> };
  /** furniture by id: where it stands (for "moves" between layouts) */
  items: Record<string, { type: string; at: P2; rot: number }>;
}
export interface CheckOptions { pullOut?: number; habitable?: (key: string, name: string) => boolean }

export const SEAT = /^(chair|stool|bar_?stool|dining_?chair|office_?chair)/i;
export const SURFACE = /^(table|round_table|dining_?table|desk|island|kitchen|counter|bar)/i;
/** Appliance door reach in front of it (m): a side-hinged fridge door reaches its own width. */
const APPLIANCE: [RegExp, (w: number) => number][] = [
  [/^(fridge|refrigerator|freezer)/i, w => Math.max(0.6, w)],
  [/^(dishwasher|oven|range|stove|cooker)/i, () => 0.6],
  [/^(washer|washing_?machine|dryer|tumble_?dryer)/i, () => 0.6],
  // a fire's door: about 1 m clear of anything that burns, in front of it, is what installers ask for
  [/^(wood_stove|tiled_stove|fireplace)$/i, () => 1.0],
];
/** Rooms nobody lives in: no window required. English and Swedish words. */
const NOT_HABITABLE = /bath|wc|toilet|shower|hall|corridor|entr|lobby|stor|closet|wardrobe|utility|laundry|garage|cellar|basement|boiler|pantry|stair|sauna|porch|balcon|terrace|tech|badrum|dusch|förråd|tvätt|klädkammare|kapprum|pannrum|trapp|groventr|garderob/i;
export const isHabitable = (key: string, name: string) => !NOT_HABITABLE.test(key) && !NOT_HABITABLE.test(name);

/** Room to pull a chair out, metres; the strip in front of a window and the share of it that may be covered. */
export const PULL_OUT = 0.75, WINDOW_REACH = 0.3, WINDOW_COVER = 0.25;

interface Ob { id: string; kind: string; poly: Poly; z0?: number }
/** What reaches into the zone, deepest first: one hit per obstacle id (a U-shaped sofa is several pieces, #529). */
const hitsOf = (zone: Poly, obs: Ob[], skip: (o: Ob) => boolean = () => false): Hit[] => {
  const best = new Map<string, Hit>();
  for (const o of obs) {
    if (skip(o)) continue;
    const d = penetration(zone, o.poly);
    if (d != null && d > TOL && !((best.get(o.id)?.depth ?? -1) >= r3(d))) best.set(o.id, { id: o.id, kind: o.kind, depth: r3(d) });
  }
  return [...best.values()].sort((a, b) => b.depth - a.depth || (a.id < b.id ? -1 : 1));
};
/** A body as obstacles: one per piece of its footprint. */
const piecesOf = (b: Body, z0?: boolean): Ob[] => footprint(b).map(poly => ({ id: b.id, kind: b.kind, poly, ...(z0 ? { z0: b.z0 } : {}) }));

function closestOn(poly: Poly, p: P2): P2 {
  let best: P2 = poly[0], bd = Infinity;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    const q: P2 = [a[0] + dx * t, a[1] + dy * t], d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < bd) { bd = d; best = q; }
  });
  return best;
}
const insidePoly = (poly: Poly, v: P2) => poly.every((a, i) => { const b = poly[(i + 1) % poly.length]; return (b[0] - a[0]) * (v[1] - a[1]) - (b[1] - a[1]) * (v[0] - a[0]) >= 0; });
/** A w x depth strip starting at `from` and running along unit `dir`. */
const strip = (from: P2, dir: P2, w: number, depth: number): Poly =>
  rotatedRect([from[0] + dir[0] * depth / 2, from[1] + dir[1] * depth / 2], w, depth, Math.atan2(dir[1], dir[0]) * 180 / Math.PI - 90);

/** How far from `from` along `dir` the nearest of the hit obstacles starts: the room actually free. */
const freeAlong = (zone: Poly, from: P2, dir: P2, need: number, by: Hit[], obs: Ob[]) => r3(Math.max(0, Math.min(need, ...obs
  .filter(o => by.some(h => h.id === o.id) && (penetration(zone, o.poly) ?? 0) > TOL)
  .map(o => Math.min(...o.poly.map(v => (v[0] - from[0]) * dir[0] + (v[1] - from[1]) * dir[1]))))));

const standing = (b: Body) => !b.covering && b.kind !== 'lamp';
const walls = (sc: FloorScene): Ob[] => sc.pieces.map(p => ({ id: p.wall.id, kind: 'wall', poly: p.body }));

/** Doors on a floor whose swing or passage is blocked. `only` limits it to those door sources. */
export function doorConflicts(floor: Floor, sc: FloorScene = floorScene(floor, { nominal }), only?: Set<string>): DoorConflict[] {
  const out: DoorConflict[] = [];
  const pieces = walls(sc);
  // an overhead garage door and a sliding door have no swing: only the way through counts, and never the lift
  // device that drives a garage door (#551). A double door has two zones, one for each leaf, under one id (#357).
  const swings = (z: DoorZone) => z.swing.length > 0;
  sc.doors.forEach((z, i) => {
    if (only && !only.has(z.id)) return;
    const own = wallIndexOf(z.id);
    for (const b of sc.bodies) {
      if (!standing(b) || b.z0 >= z.height || z.drivenBy?.has(b.uid)) continue;
      for (const zone of ['swing', 'passage'] as const) {
        if (zone === 'swing' && !swings(z)) continue;
        const d = footprint(b).reduce<number | null>((m, sh) => { const k = penetration(sh, z[zone]); return k != null && (m == null || k > m) ? k : m; }, null);
        if (d != null && d > TOL) out.push({ door: z.id, name: z.name, zone, by: { id: b.id, kind: b.kind, depth: r3(d) } });
      }
    }
    if (swings(z)) for (const h of hitsOf(z.swing, pieces, o => sc.pieces.find(p => p.wall.id === o.id)?.wall.index === own))
      out.push({ door: z.id, name: z.name, zone: 'swing', by: h });
    sc.doors.forEach((o: DoorZone, j) => {
      if (j === i || o.id === z.id || !swings(z) || !swings(o)) return;
      const d = penetration(z.swing, o.swing);
      if (d != null && d > TOL) out.push({ door: z.id, name: z.name, zone: 'swing', by: { id: o.id, kind: 'door-swing', depth: r3(d) } });
    });
  });
  // one entry per door, zone and thing: the deepest of a double door's two leaves
  const best = new Map<string, DoorConflict>();
  for (const c of out) {
    const key = `${c.door}|${c.zone}|${c.by.kind}|${c.by.id}`, had = best.get(key);
    if (!had || c.by.depth > had.by.depth) best.set(key, c);
  }
  return [...best.values()];
}

/** A strip of floor that must stay free: behind a seat at a table, or in front of an appliance's door. */
export interface KeepClear { id: string; /** the table or desk a seat is at */ at?: string; type: string; zone: Poly; from: P2; dir: P2; need: number }

/** The room each seat at a table, desk, island or counter needs to be pulled out. */
export function seatZones(bodies: readonly Body[], pullOut = PULL_OUT): KeepClear[] {
  const out: KeepClear[] = [];
  const seats = bodies.filter(b => standing(b) && SEAT.test(b.type)), surfaces = bodies.filter(b => standing(b) && SURFACE.test(b.type));
  for (const s of seats) {
    // the surface it belongs to: the nearest one within 0.35 m
    let at: Body | undefined, edge: P2 | undefined, gap = Infinity, piece: Poly | undefined;
    for (const t of surfaces) for (const p of footprint(t)) {      // an L-shaped counter: the piece the seat is at
      const inside = insidePoly(p, s.at), q = inside ? t.at : closestOn(p, s.at);
      const d = inside ? 0 : Math.hypot(s.at[0] - q[0], s.at[1] - q[1]) - Math.min(s.size[0], s.size[1]) / 2;
      if (d < gap) { gap = d; at = t; edge = q; piece = p; }
    }
    if (!at || !edge || !piece || gap > 0.35) continue;
    let dir: P2 = [s.at[0] - edge[0], s.at[1] - edge[1]];
    const len = Math.hypot(dir[0], dir[1]);
    if (len < 1e-6) continue;
    dir = [dir[0] / len, dir[1] / len];
    const from: P2 = insidePoly(piece, s.at) ? s.at : [s.at[0] - dir[0] * len, s.at[1] - dir[1] * len];   // the table edge in line with the seat
    out.push({ id: s.id, at: at.id, type: s.type, zone: strip(from, dir, Math.min(s.size[0], s.size[1]), pullOut), from, dir, need: pullOut });
  }
  return out;
}
/** Whether a body can be in a seat's way: other seats are pushed aside, and what starts at 0.5 m is above a knee. */
export const blocksSeat = (b: Body): boolean => standing(b) && b.z0 < 0.5 && !SEAT.test(b.type);

function seatConflicts(sc: FloorScene, pullOut: number): SeatConflict[] {
  const obs: Ob[] = [...walls(sc), ...sc.bodies.filter(blocksSeat).flatMap(b => piecesOf(b)),
    ...sc.doors.map(z => ({ id: `${z.id}:swing`, kind: 'door-swing', poly: z.swing }))];
  return seatZones(sc.bodies, pullOut).flatMap(z => {
    const by = hitsOf(z.zone, obs, o => o.id === z.at);
    return by.length ? [{ seat: z.id, at: z.at!, need: pullOut, free: freeAlong(z.zone, z.from, z.dir, pullOut, by, obs), by }] : [];
  });
}

/** The room each appliance's door needs in front of it. */
export function applianceZones(bodies: readonly Body[]): KeepClear[] {
  return bodies.flatMap(b => {
    const rule = APPLIANCE.find(([re]) => re.test(b.type));
    if (!rule || !standing(b)) return [];
    const need = r3(rule[1](b.size[0])), a = b.rot * Math.PI / 180, dir: P2 = [-Math.sin(a), Math.cos(a)];   // front: +y at rot 0
    const from: P2 = [b.at[0] + dir[0] * b.size[1] / 2, b.at[1] + dir[1] * b.size[1] / 2];
    return [{ id: b.id, type: b.type, zone: strip(from, dir, b.size[0], need), from, dir, need }];
  });
}

function applianceConflicts(sc: FloorScene): ApplianceConflict[] {
  const obs: Ob[] = [...walls(sc), ...sc.bodies.filter(standing).flatMap(b => piecesOf(b, true)),
    ...sc.doors.map(z => ({ id: `${z.id}:swing`, kind: 'door-swing', poly: z.swing }))];
  return applianceZones(sc.bodies).flatMap(z => {
    const b = sc.bodies.find(x => x.id === z.id)!, by = hitsOf(z.zone, obs, o => o.id === b.id || (o.z0 != null && o.z0 >= b.z1));
    return by.length ? [{ item: z.id, type: z.type, need: z.need, free: freeAlong(z.zone, z.from, z.dir, z.need, by, obs), by }] : [];
  });
}

/** The strip of floor in front of a window on one side, for what stands there. */
export interface WindowZone { wall: number; from: number; width: number; at: P2; zone: Poly; sill: number; head: number; room: string }
export function windowZones(floor: Floor, rooms: readonly { key: string; g: Pick<RoomGeometry, 'contains'> }[]): WindowZone[] {
  const out: WindowZone[] = [];
  floor.walls.forEach((w, wi) => {
    const f = wallFrame(w, wi), t = f.seg.thickness, n: P2 = [-f.seg.dir[1], f.seg.dir[0]];
    for (const op of w.ops) {
      if (op.kind !== 'window') continue;
      const s = openingSpan(f, op), mid = pointAt(f, (s.from + s.to) / 2), ro = resolveOpening(op, floor);
      for (const sg of [1, -1]) {
        const dir: P2 = [n[0] * sg, n[1] * sg], probe: P2 = [mid[0] + dir[0] * (t / 2 + 0.15), mid[1] + dir[1] * (t / 2 + 0.15)];
        const room = rooms.find(r => r.g.contains(probe));
        if (room) out.push({ wall: wi, from: s.from, width: s.width, at: mid, zone: strip([mid[0] + dir[0] * t / 2, mid[1] + dir[1] * t / 2], dir, s.width, WINDOW_REACH), sill: ro.sill, head: ro.head, room: room.key });
      }
    }
  });
  return out;
}
/** The share of a window a body covers: 0 for what is too low, too high or no furniture. From WINDOW_COVER it blocks it. */
export function windowCover(b: Body, w: WindowZone): number {
  if (!standing(b) || b.kind !== 'furniture' || b.z1 <= w.sill + 0.05 || b.z0 >= w.head) return 0;
  return footprint(b).reduce((t, p) => t + overlapArea(p, w.zone), 0) / (w.width * WINDOW_REACH);
}

export function windowChecks(floor: Floor, sc: FloorScene, habitable: (k: string, n: string) => boolean, most = WINDOW_COVER) {
  const rooms: { key: string; name: string; g: RoomGeometry }[] = [];
  for (const r of floor.rooms) try { rooms.push({ key: r.key, name: r.name, g: roomGeometry(r) }); } catch { /* invalid outline */ }
  const perRoom: Record<string, number> = Object.fromEntries(rooms.map(r => [`${floor.id}/${r.key}`, 0]));
  const blocked: WindowBlock[] = [];
  for (const w of windowZones(floor, rooms)) {
    const rid = `${floor.id}/${w.room}`;
    perRoom[rid]++;
    for (const b of sc.bodies) {
      const cover = windowCover(b, w);
      if (cover >= most) blocked.push({ window: `${wallId(floor.walls[w.wall])}:window@${r3(w.from)}`, room: rid, by: b.id, covers: r3(Math.min(1, cover)), height: r3(b.z1), width: r3(w.width), at: [r3(w.at[0]), r3(w.at[1])] });
    }
  }
  const dark = rooms.filter(r => habitable(r.key, r.name) && !perRoom[`${floor.id}/${r.key}`]).map(r => ({ room: `${floor.id}/${r.key}`, name: r.name }));
  return { blocked, dark, perRoom };
}

/** Every check on every floor of a house. */
export function assess(house: House, o: CheckOptions = {}): Assessment {
  const a: Assessment = { doors: [], seating: [], appliances: [], windows: { blocked: [], dark: [], perRoom: {} }, items: {} };
  for (const f of house.floors) {
    const sc = floorScene(f, { nominal, models: house.models });
    a.doors.push(...doorConflicts(f, sc));
    a.seating.push(...seatConflicts(sc, o.pullOut ?? PULL_OUT));
    a.appliances.push(...applianceConflicts(sc));
    const w = windowChecks(f, sc, o.habitable ?? isHabitable);
    a.windows.blocked.push(...w.blocked); a.windows.dark.push(...w.dark); Object.assign(a.windows.perRoom, w.perRoom);
    for (const b of sc.bodies) if (b.kind === 'furniture' || b.kind === 'device') a.items[b.id] = { type: b.type, at: [r3(b.at[0]), r3(b.at[1])], rot: b.rot };
  }
  return a;
}

/** Each failed check as one line of evidence. */
export function findingLines(a: Assessment): { check: string; text: string }[] {
  return [
    ...a.doors.map(d => ({ check: 'doors', text: `${d.door} ${d.zone} hits ${d.by.id} (${d.by.kind}, ${d.by.depth} m)` })),
    ...a.seating.map(s => ({ check: 'seating', text: `${s.seat} at ${s.at}: ${s.free} of ${s.need} m pull-out free, blocked by ${s.by.map(h => h.id).join(', ')}` })),
    ...a.appliances.map(s => ({ check: 'appliances', text: `${s.item} (${s.type}) door: ${s.free} of ${s.need} m free, blocked by ${s.by.map(h => h.id).join(', ')}` })),
    ...a.windows.blocked.map(w => ({ check: 'windows', text: `${w.window} in ${w.room} blocked by ${w.by} (${w.height} m tall, ${Math.round(w.covers * 100)}% of its width)` })),
    ...a.windows.dark.map(d => ({ check: 'windows', text: `${d.room} (${d.name}) has no window` })),
  ];
}
