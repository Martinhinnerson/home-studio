// Furniture-reuse layouts for one room (#394, H7): up to three ways to stand the furniture that is already there, made
// of `move` and `turn` operations only. Nothing is added, resized or deleted; what cannot be placed is reported as left
// over and stays where it stands in the file. Pure and deterministic: the house's text in, proposals out.
//
// How: the room's things are sorted into what stays (built in, plumbed, hung on a wall, connected, confirmed or tied by a
// rule) and units that move as one piece (a table with its chairs, a bed with its bedside tables, a sofa with its coffee
// table and rug, and whatever stands on them). A beam search stands the units along the walls and out on the floor.
// Each result is then staged as ordinary operations and must pass the checks of feasibility-checks.ts and
// geom/violations.ts, the same ones "Check the house" and `feasible --compare` use. Measurements only: neither
// load-bearing walls nor building rules.
import type { Floor, House, P2 } from './spec.ts';
import { loadHouse, problemText } from './index.ts';
import { CommandError, type EditCommand } from '../app/commands.ts';
import { CATALOGUE } from '../app/catalogue.ts';
import { certaintyCheck, markedElements } from './certainty.ts';
import { readConstraints } from './constraints.ts';
import { stageWithConstraints } from './constraints-stage.ts';
import { applianceZones, assess, blocksSeat, findingLines, SEAT, seatZones, SURFACE, WINDOW_COVER, windowCover, windowZones, type Assessment } from './feasibility-checks.ts';
import { FeasibilityError, findRoomRef } from './feasibility.ts';
import { uids } from './normalize.ts';
import { standingOn } from './ops/rest.ts';
import { comparePair, floorScene, footprint, overlapArea, penetration, polyDistance, TOL, type Body, type FloorScene, type Poly } from '../geom/clearance.ts';
import { roomGeometry, type RoomGeometry } from '../geom/room-geometry.ts';
import { insideOrNull } from '../geom/room-inside.ts';
import { facesInRoom, openPassages } from '../geom/spatial.ts';
import { floorViolations } from '../geom/violations.ts';

export const MAX_LAYOUTS = 3;
/** More operations than one request may hold: a full room's, made here (CommandHooks.maxOps). */
export const LAYOUT_OPS = 400;

export interface LayoutOptions {
  /** room key, `floor/key`, or name */
  room: string;
  floor?: string;
  /** suggestions returned, 1 to 3. Default 3 */
  limit?: number;
}
/** Why a thing stays where it is. */
export type StayWhy = 'built-in' | 'plumbing' | 'hung' | 'connected' | 'confirmed' | 'rule' | 'covering';
export interface Named { id: string; name?: string; type: string }
export interface Staying extends Named { why: StayWhy }
/** One thing, or a group that moves as one piece. */
export interface LayoutMove extends Named {
  /** what goes along: its chairs, what stands on it */
  with: Named[];
  from: { at: P2; rot: number };
  to: { at: P2; rot: number };
  /** metres, and degrees counter-clockwise */
  by: number;
  turn: number;
  /** outlines in plan, before and after, flat rugs included */
  was: Poly[];
  is: Poly[];
}
export interface LeftOver extends Named { with: Named[]; outline: Poly[] }
export type LayoutNote = 'tv' | 'wall' | 'tight' | 'way';
/** `id`: the thing it is about; `ids`: every thing in it, for telling one problem from another. */
export interface RoomProblem { check: 'doors' | 'seating' | 'appliances' | 'windows' | 'overlap' | 'wall' | 'outside'; id: string; ids: string[]; text: string }
export interface LayoutSuggestion {
  /** `move` and `turn` only: proposed, not applied */
  ops: EditCommand[];
  moves: LayoutMove[];
  /** things that find no place in this layout: they stay where they stand */
  left: LeftOver[];
  /** how many of the room's movable things are used, of how many */
  reused: { used: number; of: number };
  /** things standing where they stood */
  unmoved: number;
  /** the longest move, metres */
  longest: number;
  /** what is wrong now and not in this layout */
  solves: RoomProblem[];
  /** what is less good: the sofa no longer faces the TV, a piece left its wall, less room in front, a narrow way */
  notes: { note: LayoutNote; id?: string; name?: string; type?: string }[];
  reason: string;
}
export interface LayoutResult {
  check: 'layouts';
  feasible: boolean;
  room: { floor: string; key: string; name: string; area: number };
  summary: string;
  /** no suggestion: nothing in the room may be moved, nothing fits, or there is no other way than the one it has */
  why?: 'nothing-to-move' | 'no-room' | 'no-other';
  /** what the checks find in the room now, that moving furniture may solve */
  problems: RoomProblem[];
  /** what they find among the things that stay: moving furniture cannot solve it */
  remaining: RoomProblem[];
  stays: Staying[];
  suggestions: LayoutSuggestion[];
  assumptions: string[];
}

const r3 = (v: number) => Math.round(v * 1e3) / 1e3 + 0;
const nominal = (type: string) => CATALOGUE.find(c => c.type === type)?.size;
const turnOf = (d: number) => { let v = ((d % 360) + 360) % 360; if (v > 180) v -= 360; return r3(v); };
const add = (p: P2, q: P2, k = 1): P2 => [p[0] + q[0] * k, p[1] + q[1] * k];
const dot = (p: P2, q: P2) => p[0] * q[0] + p[1] * q[1];
const dist = (p: P2, q: P2) => Math.hypot(p[0] - q[0], p[1] - q[1]);

// ---- what a thing is ------------------------------------------------------------------------------------------

export const PLUMBED = /toilet|\bwc\b|basin|bathtub|\bbath\b|shower|\bsink\b|washer|washing|dryer|boiler|water.?heater|bathroom.?(sink|cabinet)/i;
export const BUILT_IN = /^(kitchen|island|counter|closet|fridge|refrigerator|freezer|oven|range|stove|cooker|fireplace|radiator|stairs?|steps|column|pillar|sauna|import|car|wood stove|tiled stove|water heater|wall heat pump|dishwasher)\b|kitchen.?(cabinet|bar|fridge|stove|sink)|fireplace|cooker.?hood|oven.?cabinet|electrical.?panel|ev.?charger|heat.?pump|car.?electric|radiator/i;
/** Things that belong with their back to a wall. */
const WALLISH = /sofa|bed|sideboard|book|shelf|ward|cabinet|desk|piano|dresser|drawer|bench|storage/i;
const TV = /\btv\b|television|screen/i;
export const wordsOf = (type: string, model: unknown) => `${type} ${typeof model === 'string' ? model.replace(/^(lib|house):/, '').replace(/([a-z])([A-Z])/g, '$1 $2') : ''}`.replace(/[_-]/g, ' ');

/** The front of a thing: +y at rot 0. */
const frontOf = (rot: number): P2 => { const a = rot * Math.PI / 180; return [-Math.sin(a), Math.cos(a)]; };
const rotFacing = (d: P2) => Math.atan2(-d[0], d[1]) * 180 / Math.PI;

// ---- units and their places -----------------------------------------------------------------------------------

interface Shape { poly: Poly; box: Box; z0: number; z1: number; body: Body }
type Box = [number, number, number, number];
interface Unit {
  key: string; main: Body; members: Body[]; riders: Body[]; riderIds: string[];
  area: number; home: Place | null; places: Place[]; wall: boolean; plain: boolean; quarterOnly: boolean; tvAbove: boolean;
}
/** A unit somewhere: its own shapes, what must stay free round it, and what is good to have free. */
interface Place {
  at: P2; rot: number; cost: number; home: boolean; host: string; wallless: boolean; tight: boolean; tvLost: boolean;
  shapes: Shape[]; zones: { poly: Poly; box: Box; seat: boolean; z1: number }[]; soft: { poly: Poly; box: Box }[];
}
const boxOf = (p: Poly): Box => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const [x, y] of p) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; } return [a, b, c, d]; };
const apart = (a: Box, b: Box) => a[0] >= b[2] || b[0] >= a[2] || a[1] >= b[3] || b[1] >= a[3];
const meets = (a: Poly, ab: Box, b: Poly, bb: Box) => { if (apart(ab, bb)) return false; const d = penetration(a, b); return d != null && d > TOL; };

/** Turning by `deg` about `from` and moving to `to`. */
function carrier(from: P2, to: P2, deg: number) {
  const q = ((deg % 360) + 360) % 360, a = q * Math.PI / 180;
  const c = q % 180 === 90 ? 0 : q === 0 ? 1 : q === 180 ? -1 : Math.cos(a), s = q % 180 === 0 ? 0 : q === 90 ? 1 : q === 270 ? -1 : Math.sin(a);
  const point = (p: P2): P2 => { const x = p[0] - from[0], y = p[1] - from[1]; return [to[0] + x * c - y * s, to[1] + x * s + y * c]; };
  return { point, poly: (p: Poly): Poly => p.map(point) };
}
const strip = (b: Body, depth: number, side: 0 | 1 | -1 = 0): Poly => {
  // in front (side 0), or along its right or left long side
  const f = frontOf(b.rot), l: P2 = [-f[1], f[0]], dir: P2 = side === 0 ? f : [l[0] * side, l[1] * side], across: P2 = [-dir[1], dir[0]];
  const half = (side === 0 ? b.size[1] : b.size[0]) / 2, w = (side === 0 ? b.size[0] : b.size[1]) / 2, a = add(b.at, dir, half);
  return [add(a, across, w), add(a, across, -w), add(add(a, across, -w), dir, depth), add(add(a, across, w), dir, depth)];
};
const ccw = (p: Poly): Poly => { let s = 0; p.forEach((v, i) => { const w = p[(i + 1) % p.length]; s += v[0] * w[1] - w[0] * v[1]; }); return s < 0 ? [...p].reverse() : p; };
const inPoly = (poly: Poly, p: P2) => poly.every((a, i) => { const b = poly[(i + 1) % poly.length]; return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-9; });

// ---- the checks, for one room ----------------------------------------------------------------------------------

/** What the layout checks find that concerns `ids`. The same functions as "Check the house" and `query violations`. */
export function roomProblems(house: House, floor: Floor, ids: ReadonlySet<string>, sc: FloorScene = floorScene(floor, { nominal, models: house.models })): RoomProblem[] {
  const a = assess({ ...house, floors: [floor] }), out: RoomProblem[] = [];
  const one = (check: RoomProblem['check'], part: Partial<Assessment>, things: string[]) => {
    if (!things.some(i => ids.has(i))) return;
    const [line] = findingLines({ doors: [], seating: [], appliances: [], windows: { blocked: [], dark: [], perRoom: {} }, items: {}, ...part });
    out.push({ check, id: things[0]!, ids: [...new Set(things)].sort(), text: line!.text });
  };
  for (const d of a.doors) one('doors', { doors: [d] }, [d.by.id]);
  for (const s of a.seating) one('seating', { seating: [s] }, [s.seat, s.at, ...s.by.map(h => h.id)]);
  for (const s of a.appliances) one('appliances', { appliances: [s] }, [s.item, ...s.by.map(h => h.id)]);
  for (const w of a.windows.blocked) one('windows', { windows: { blocked: [w], dark: [], perRoom: {} } }, [w.by]);
  const rooms = floor.rooms.map(r => { try { return { geom: roomGeometry(r) }; } catch { return { geom: null }; } });
  const items = [...floor.furniture.map(item => ({ item, kind: 'furniture' as const })), ...floor.devices.map(item => ({ item, kind: 'device' as const }))];
  const v = floorViolations(sc, floor, items, rooms);
  const push = (check: RoomProblem['check'], things: string[], text: string) => { if (things.some(i => ids.has(i))) out.push({ check, id: things[0]!, ids: [...new Set(things)].sort(), text }); };
  for (const o of v.overlaps) push('overlap', [o.a, o.b], `${o.a} and ${o.b} overlap by ${o.depth} m`);
  for (const w of v.inWalls) push('wall', [w.id], `${w.id} stands ${w.depth} m into ${w.wall}`);
  for (const o of v.outside) push('outside', [o.id], `${o.id} stands outside every room`);
  return out;
}
const keyOf = (p: RoomProblem) => `${p.check}|${p.ids.join('|')}`;

// ---- suggesting --------------------------------------------------------------------------------------------------

const BEAM = 14, BRANCH = 7, LEFT = 1000;
const ASSUMPTIONS = [
  'only moves and turns: nothing is added, resized or removed; what finds no place is listed as left over and stays where it stands',
  'built-in, plumbed, wall-hung and connected things, and those with a confirmed place or a rule, stay put',
  'checked: door swings and the way through doors, blocked windows, room to pull out chairs, appliance doors, overlaps; also 0.6 m to walk between the doors, marked when it is missing',
  'measurements only: not load-bearing walls, not building rules',
];

export function suggestLayouts(source: string, o: LayoutOptions): LayoutResult {
  const limit = o.limit ?? MAX_LAYOUTS;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LAYOUTS) throw new FeasibilityError('invalid_input', `limit is 1 to ${MAX_LAYOUTS}`);
  const loaded = loadHouse(source, { lenient: true });
  if (loaded.problems.length) throw new FeasibilityError('invalid_input', `the house does not load: ${problemText(loaded.problems)}`);
  const { house } = loaded, raw: any = loaded.document.raw();
  const ref = findRoomRef(house, o.room, o.floor), { floor, geom: room } = ref;
  const sc = floorScene(floor, { nominal, models: house.models });
  const info = { floor: floor.id, key: ref.key, name: ref.roomName, area: r3(insideOrNull(floor, floor.rooms.find((r) => r.key === ref.key)!)?.area ?? room.area) };

  const items = new Map([...floor.furniture, ...floor.devices, ...floor.lamps].map(i => [i.uid, i]));
  const named = (b: Body): Named => { const n = items.get(b.uid)?.name; return { id: b.id, ...(n ? { name: String(n) } : {}), type: b.type }; };
  const label = (n: Named) => n.name ?? n.id;

  // --- the room's things: those whose middle is in it, and those a moved wall left outside every room but touching it
  const rooms = floor.rooms.flatMap(r => { try { return [{ key: r.key, g: roomGeometry(r) }]; } catch { return []; } });
  const touches = (b: Body) => footprint(b).some(p => p.some((v, i) => { const u = p[(i + 1) % p.length]; return [0, 0.25, 0.5, 0.75].some(k => room.contains([v[0] + (u[0] - v[0]) * k, v[1] + (u[1] - v[1]) * k])); }));
  const mine = sc.bodies.filter(b => room.contains(b.at) ? rooms.find(r => r.g.contains(b.at))?.key === ref.key : !rooms.some(r => r.g.contains(b.at)) && touches(b));

  // --- what stands on or in what: it goes along
  const byUid = new Map(sc.bodies.map(b => [b.uid, b])), carries = new Map<string, string[]>(), carriedBy = new Map<string, Body>();
  for (const b of mine) {
    if (b.covering) continue;
    const on = new Set(standingOn(raw, [b.uid]));
    for (const x of mine) if (x !== b && x.z0 > 0.05 && x.z0 >= b.z0 + 0.05 && x.z0 <= b.z1 + 0.03 && x.size[0] * x.size[1] <= b.size[0] * b.size[1] && footprint(b).some(p => inPoly(p, x.at))) on.add(x.uid);
    carries.set(b.uid, [...on]);
    for (const u of on) { const x = byUid.get(u); if (x && !carriedBy.has(u)) carriedBy.set(u, b); }
  }
  const rider = (b: Body) => carriedBy.has(b.uid);

  // --- what stays, and why
  const ruled = new Set(readConstraints(raw).flatMap(c => (c.kind === 'gap' ? [c.a, c.b] : [])));
  const marked = new Map(markedElements(raw).filter(e => e.kind === 'item' && e.confirmed.size).map(e => [e.id, e.confirmed]));
  const confirmed = (uid: string) => { const m = marked.get(uid); return !!m && (m.has('position') || m.has('rot')); };
  const whyStays = (b: Body): StayWhy | null => {
    const it: any = items.get(b.uid), words = wordsOf(b.type, it?.model);
    if (confirmed(b.uid) || (Array.isArray(it?.rect) && !Array.isArray(it?.at) && marked.has(b.uid))) return 'confirmed';
    if (ruled.has(b.id) || ruled.has(b.uid)) return 'rule';
    if (!SEAT.test(b.type)) {
      if (PLUMBED.test(words)) return 'plumbing';
      if (BUILT_IN.test(words)) return 'built-in';
    }
    if (b.kind !== 'furniture') return b.z0 > 0.05 ? 'hung' : 'connected';
    if (b.z0 > 0.05) return 'hung';
    return null;
  };
  const stays = new Map<string, Staying>();
  const keep = (b: Body, why: StayWhy) => stays.set(b.uid, { ...named(b), why });
  for (const b of mine) if (!rider(b)) { const why = whyStays(b); if (why) keep(b, why); }
  // something confirmed or ruled on top of a thing keeps the thing in its place too
  for (const b of mine) if (!stays.has(b.uid) && !rider(b)) {
    const held = (carries.get(b.uid) ?? []).map(u => (confirmed(u) ? 'confirmed' : ruled.has(u) ? 'rule' : null)).find(Boolean) as StayWhy | undefined;
    if (held) keep(b, held);
  }
  const loose = mine.filter(b => !stays.has(b.uid) && !rider(b)), covers = loose.filter(b => b.covering), pieces = loose.filter(b => !b.covering);

  // --- units: what moves as one piece
  const gapOf = (a: Body, b: Body) => Math.min(...footprint(a).flatMap(p => footprint(b).map(q => polyDistance(p, q))));
  const areaOf = (b: Body) => b.size[0] * b.size[1];
  const parent = new Map<Body, Body>();
  const order = [...pieces].sort((a, b) => areaOf(b) - areaOf(a) || (a.uid < b.uid ? -1 : 1));
  const seats = new Map(seatZones(sc.bodies).map(z => [z.id, z]));
  for (const b of order) {
    const at = SEAT.test(b.type) ? seats.get(b.id)?.at : undefined;
    const table = at !== undefined ? pieces.find(x => x.id === at) : undefined;
    if (table) { parent.set(b, table); continue; }
    if (SEAT.test(b.type)) continue;
    const host = order.find(x => {
      if (x === b || parent.has(x) || areaOf(x) <= areaOf(b) || !/sofa|\bbed\b/i.test(wordsOf(x.type, items.get(x.uid)?.model))) return false;
      const sofa = /sofa/i.test(wordsOf(x.type, items.get(x.uid)?.model)), g = gapOf(x, b), ahead = dot([b.at[0] - x.at[0], b.at[1] - x.at[1]], frontOf(x.rot));
      if (areaOf(b) <= 0.35 && b.size[2] <= 1 && !/plant|chair/i.test(b.type) && g <= 0.3) return true;                 // a bedside or side table
      return sofa && SURFACE.test(b.type) && b.size[2] < 0.6 && g <= 1 && ahead > 0;                                       // a coffee table
    });
    if (host) parent.set(b, host);
  }
  const rugOf = new Map<Body, Body>();
  for (const r of covers) {
    let best: Body | undefined, most = 0.1 * areaOf(r);
    for (const b of pieces) { const s = footprint(b).reduce((t, p) => t + footprint(r).reduce((u, q) => u + overlapArea(p, q), 0), 0); if (s > most) { most = s; best = b; } }
    if (best) rugOf.set(r, parent.get(best) ?? best); else keep(r, 'covering');
  }

  const now = roomProblems(house, floor, new Set(mine.map(b => b.id)), sc);
  const riderIds = (bs: Body[]) => [...new Set(bs.flatMap(b => carries.get(b.uid) ?? []))].filter(u => !bs.some(b => b.uid === u));

  const pieceBox = sc.pieces.map(p => boxOf(p.body)), windows = windowZones(floor, rooms);
  const [bx0, by0, bx1, by1] = room.bounds, near: Box = [bx0 - 1.5, by0 - 1.5, bx1 + 1.5, by1 + 1.5];
  const walls = sc.pieces.map((p, i) => ({ poly: ccw(p.body), box: pieceBox[i]! })).filter(w => !apart(w.box, near));
  const shapeOf = (b: Body): Shape[] => footprint(b).map(poly => ({ poly, box: boxOf(poly), z0: b.z0, z1: b.z1, body: b }));
  const movable = new Set(loose.map(b => b.uid));
  const carried = new Set([...movable].flatMap(u => carries.get(u) ?? []));
  const fixed = sc.bodies.filter(b => !movable.has(b.uid) && !carried.has(b.uid) && !b.covering);
  const fixedShapes = fixed.flatMap(shapeOf).filter(s => !apart(s.box, near));
  const zone = (poly: Poly) => { const p = ccw(poly); return { poly: p, box: boxOf(p) }; };
  const swings = sc.doors.flatMap(z => [z.swing, z.passage].filter(p => p.length).map(p => ({ ...zone(p), height: z.height })));
  const passages = openPassages(floor).map(p => zone(p.poly));
  const applianceOf = (b: Body) => applianceZones([b]).map(z => ({ ...zone(z.zone), z1: b.z1 }));
  const fixedAppliances = fixed.flatMap(applianceOf);
  const fixedSeats = seatZones(sc.bodies).filter(z => !movable.has(sc.bodies.find(b => b.id === z.id)?.uid ?? '')).map(z => ({ ...zone(z.zone), at: z.at }));
  const tvs = mine.filter(b => TV.test(wordsOf(b.type, items.get(b.uid)?.model)) && !TV.test(items.get(carriedBy.get(b.uid)?.uid ?? '')?.type ?? ''));
  const faces = facesInRoom(floor, room);
  const innerFaces = sc.pieces.flatMap(p => p.faces.filter(f => faces.some(x => x.wall === p.wall.index && x.side === f.side)).map(f => ({ ...f, wall: p.wall })));

  const contained = (poly: Poly) => poly.every((v, i) => {
    const u = poly[(i + 1) % poly.length], n = Math.max(1, Math.ceil(dist(u, v) / 0.15));
    for (let j = 0; j < n; j++) if (!room.contains([v[0] + (u[0] - v[0]) * j / n, v[1] + (u[1] - v[1]) * j / n])) return false;
    return true;
  });
  const overlapsZ = (a: { z0: number; z1: number }, b: { z0: number; z1: number }) => Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > TOL;

  /** Which TV a sofa looks at: the nearest one ahead of it. */
  const looksAt = (b: Body, at: P2 = b.at, rot = b.rot, who = tvs) => who.filter(tv => { const d = dist(tv.at, at); return d > 0.5 && d < 8 && dot([(tv.at[0] - at[0]) / d, (tv.at[1] - at[1]) / d], frontOf(rot)) > 0.8; }).sort((p, q) => dist(p.at, at) - dist(q.at, at))[0];

  // --- the places of one unit
  function buildUnit(main: Body, members: Body[]): Unit {
    const all = [main, ...members], rideIds = riderIds(all), riders = rideIds.flatMap(u => { const b = byUid.get(u); return b ? [b] : []; });
    const it: any = items.get(main.uid), words = wordsOf(main.type, it?.model);
    const onlyRect = all.some(b => { const x: any = items.get(b.uid); return Array.isArray(x?.rect) && !Array.isArray(x?.at); }), round = all.length === 1 && typeof it?.r === 'number' && !riders.length;
    const back = (b: Body) => innerFaces.some(f => { const n = normalOf(f); return dot(n, frontOf(b.rot)) > 0.95 && Math.abs(Math.min(...b.shape.map(v => dot([v[0] - f.a[0], v[1] - f.a[1]], n)))) < 0.25 && onFace(f, b.at); });
    const atWall = back(main), wall = atWall || (WALLISH.test(words) && !SEAT.test(main.type));
    const u: Unit = { key: main.uid, main, members, riders, riderIds: rideIds, area: all.filter(b => !b.covering).reduce((s, b) => s + areaOf(b), 0), home: null, places: [], wall, plain: round, quarterOnly: onlyRect,
      tvAbove: !riders.some(r => tvs.includes(r)) && tvs.some(tv => !movable.has(tv.uid) && tv.z0 >= main.z1 - 0.02 && tv.z0 > 0.3 && polyDistance(tv.shape, main.shape) < 0.3) };
    // shapes and zones where it stands; a place carries them along
    const shapes = [...all, ...riders].flatMap(shapeOf);
    const own = seatZones(all).map(z => ({ ...zone(z.zone), seat: true, z1: 0 })).concat(all.flatMap(applianceOf).map(z => ({ ...z, seat: false })));
    const tableMates = members.some(b => SEAT.test(b.type));
    const softs = tableMates || round ? [] : /\bbed\b/i.test(words) ? [strip(main, 0.6, 1), strip(main, 0.6, -1)] : /sofa/i.test(words) ? [strip(main, 0.4)] : wall ? [strip(main, 0.6)] : [];
    const bed = /\bbed\b/i.test(words), watches = /sofa/i.test(words) || (/chair/i.test(main.type) && !SEAT.test(main.type)) ? looksAt(main) : undefined;
    const fixedTv = watches && !movable.has(watches.uid) && !carried.has(watches.uid) ? watches : undefined;

    const placeAt = (at: P2, rot: number, home: boolean, host = '', wallless = false): Place | null => {
      const go = carrier(main.at, at, rot - main.rot), box = (p: Poly) => boxOf(p);
      if (!home && !all.every(b => b.shape.every(v => room.contains(go.point(v))))) return null;      // cheap, and most end here
      const moved = home ? shapes : shapes.map(s => { const poly = go.poly(s.poly); return { ...s, poly, box: box(poly) }; });
      if (!home) {
        for (const s of moved) if (s.z0 < 0.05 && !contained(s.poly)) return null;
      }
      let cover = 0;
      for (const s of moved) {
        if (s.body.covering) { if (walls.some(w => meets(s.poly, s.box, w.poly, w.box))) return null; continue; }
        if (s.z0 < 2 && walls.some(w => meets(s.poly, s.box, w.poly, w.box))) return null;
        for (const f of fixedShapes) if (overlapsZ(s, f) && meets(s.poly, s.box, f.poly, f.box)) { if (!home || comparePair(s.body, f.body)?.kind === 'collision') return null; }
        for (const z of swings) if (s.z0 < z.height && s.body.kind !== 'lamp' && meets(s.poly, s.box, z.poly, z.box)) return null;
        if (!home && s.z0 < 0.9) for (const z of passages) if (meets(s.poly, s.box, z.poly, z.box)) return null;
        for (const z of fixedAppliances) if (s.z0 < z.z1 && meets(s.poly, s.box, z.poly, z.box)) return null;
        if (blocksSeat(s.body)) for (const z of fixedSeats) if (z.at !== s.body.id && meets(s.poly, s.box, z.poly, z.box)) return null;
      }
      for (const w of windows) for (const b of [...all, ...riders]) {
        const c = windowCover(home ? b : { ...b, shape: go.poly(b.shape), ...(b.parts ? { parts: b.parts.map(go.poly) } : {}) }, w);
        if (c >= WINDOW_COVER) return null;
        cover = Math.max(cover, c);
      }
      const zones = own.map(z => { const poly = home ? z.poly : go.poly(z.poly); return { ...z, poly, box: box(poly) }; });
      for (const z of zones) {
        if (walls.some(w => meets(z.poly, z.box, w.poly, w.box)) || sc.doors.some(d => d.swing.length && (penetration(z.poly, ccw(d.swing)) ?? 0) > TOL)) return null;
        if (fixedShapes.some(f => (z.seat ? blocksSeat(f.body) : f.z0 < z.z1) && f.body.kind !== 'lamp' && meets(z.poly, z.box, f.poly, f.box))) return null;
      }
      const soft = softs.map(p => { const q = zone(home ? p : go.poly(p)); return q; });
      const blocked = soft.map(z => walls.some(w => meets(z.poly, z.box, w.poly, w.box)) || fixedShapes.some(f => f.z0 < 0.9 && meets(z.poly, z.box, f.poly, f.box)));
      const tight = bed ? blocked.length > 0 && blocked.every(Boolean) : blocked.some(Boolean);
      const tvLost = !!fixedTv && looksAt(main, at, rot, [fixedTv]) !== fixedTv;
      let cost = 0;
      if (!home) {
        cost = 1 + Math.min(1.5, u.area / 2) + 0.35 * dist(at, main.at) + (Math.abs(turnOf(rot - main.rot)) > 1 ? 0.4 : 0) + cover;
        if (wallless) cost += atWall || wall ? 1.5 + 2 * Math.min(1.5, Math.min(...walls.map(w => polyDistance(go.poly(main.shape), w.poly)))) : u.area < 0.6 && !SEAT.test(main.type) ? 0.6 : 0;
        if (tight) cost += 1.5;
        if (tvLost) cost += 5;
        if (u.tvAbove) cost += 2;
        if (SEAT.test(main.type) && !members.length) cost += 1;                 // a single chair belongs where it was
      }
      return { at: home ? main.at : [r3(at[0]), r3(at[1])], rot, cost, home, host, wallless, tight: !home && tight, tvLost: !home && tvLost, shapes: moved, zones, soft: bed && blocked.some(Boolean) ? soft.filter((_, i) => !blocked[i]) : soft };
    };

    u.home = placeAt(main.at, main.rot, true);
    const found: Place[] = [], seen = new Set<string>();
    const tryAt = (at: P2, rot: number, host: string, wallless: boolean) => {
      const deg = turnOf(rot - main.rot), k = `${r3(at[0])},${r3(at[1])},${Math.round(deg)}`;
      if (seen.has(k) || (u.quarterOnly && Math.abs(deg / 90 - Math.round(deg / 90)) > 1e-3)) return;
      seen.add(k);
      if (dist(at, main.at) < 0.01 && Math.abs(deg) < 0.1) return;
      const p = placeAt([r3(at[0]), r3(at[1])], main.rot + deg, false, host, wallless);
      if (p) found.push(p);
    };
    const flat = all.filter(b => !b.covering).flatMap(footprint), wide = all.flatMap(footprint);
    // with its back to a wall
    for (const f of innerFaces) {
      const n = normalOf(f), len = dist(f.a, f.b), t: P2 = [(f.b[0] - f.a[0]) / len, (f.b[1] - f.a[1]) / len];
      for (const extra of wall || u.area > 0.8 ? [0] : [0, 90, 180, 270]) {
        const deg = turnOf(rotFacing(n) + extra - main.rot), go = carrier(main.at, [0, 0], deg), pts = flat.flatMap(go.poly), out = wide.flatMap(go.poly);
        const behind = Math.min(...pts.map(p => dot(p, n))), lo = Math.min(...out.map(p => dot(p, t))), hi = Math.max(...out.map(p => dot(p, t)));
        const from = 0.02 - lo, to = len - 0.02 - hi, base = add(f.a, n, 0.02 - behind);
        const step = Math.max(0.1, (to - from) / 60), was = dot([main.at[0] - f.a[0], main.at[1] - f.a[1]], t), slots = [from, to, (from + to) / 2, was];
        for (let x = from + step; x < to; x += step) slots.push(x);
        // past the wall's end too: a sofa may reach in front of an opening's edge, the checks decide
        for (const x of slots) if (x >= from - 0.4 && x <= to + 0.4) tryAt(add(base, t, x), main.rot + deg, `${f.wall.id}${f.side}`, false);
      }
    }
    // out on the floor
    const step = Math.min(0.4, Math.max(0.15, Math.sqrt(room.area / 260)));
    const square = innerFaces.length ? rotFacing(normalOf(innerFaces.reduce((a, b) => (dist(b.a, b.b) > dist(a.a, a.b) + 1e-6 ? b : a)))) : main.rot;
    const rots = u.plain ? [main.rot] : [main.rot, ...[0, 90, 180, 270].map(q => square + q)].filter((q, i, l) => l.findIndex(x => Math.abs(turnOf(x - q)) < 1) === i);
    for (const rot of rots) for (let x = bx0 + step / 2; x < bx1; x += step) for (let y = by0 + step / 2; y < by1; y += step) if (room.contains([x, y])) tryAt([x, y], rot, 'floor', true);
    // one per spot: the cheapest, and always those tight in a corner
    found.sort((a, b) => a.cost - b.cost || a.at[0] - b.at[0] || a.at[1] - b.at[1] || a.rot - b.rot);
    const spots = new Set<string>();
    u.places = found.filter(p => { const k = `${Math.round(p.at[0] / 0.25)},${Math.round(p.at[1] / 0.25)},${Math.round(p.rot)}`; if (spots.has(k)) return false; spots.add(k); return true; });
    return u;
  }
  function normalOf(f: { a: P2; b: P2; side: 'left' | 'right' }): P2 {
    const l = dist(f.a, f.b) || 1, d: P2 = [(f.b[0] - f.a[0]) / l, (f.b[1] - f.a[1]) / l];
    return f.side === 'left' ? [-d[1], d[0]] : [d[1], -d[0]];
  }
  function onFace(f: { a: P2; b: P2 }, p: P2) { const l = dist(f.a, f.b) || 1, x = dot([p[0] - f.a[0], p[1] - f.a[1]], [(f.b[0] - f.a[0]) / l, (f.b[1] - f.a[1]) / l]); return x > -0.1 && x < l + 0.1; }

  /** Whether a problem lies inside one unit: moving the whole unit would take it along. */
  const inside = (p: RoomProblem, bs: Body[]) => { const ids = new Set([...bs.map(b => b.id), ...riderIds(bs).map(u => byUid.get(u)?.id ?? u)]); return p.ids.filter(i => sc.bodies.some(b => b.id === i)).length > 1 && p.ids.every(i => ids.has(i)); };
  /** A group as it is, or in fewer things together when it has no other place whole, or something in it is in the way. */
  function groupUnits(main: Body, split = false): Unit[] {
    const mates = order.filter(b => parent.get(b) === main), rugs = covers.filter(r => rugOf.get(r) === main);
    const apartNow = split || now.some(p => inside(p, [main, ...mates]));
    if (!apartNow) for (const members of rugs.length ? [[...mates, ...rugs], mates] : [mates]) {
      const u = buildUnit(main, members);
      if (u.places.length || (members === mates && u.home && !mates.length)) { for (const r of rugs) if (!members.includes(r)) keep(r, 'covering'); return [u]; }
    }
    for (const r of rugs) keep(r, 'covering');
    if (!mates.length) return [buildUnit(main, [])];
    return [main, ...mates].map(b => buildUnit(b, []));
  }

  const mains = order.filter(b => !parent.has(b));
  let units = mains.flatMap(m => groupUnits(m)).sort((a, b) => b.area - a.area || (a.key < b.key ? -1 : 1));
  const inUnits = () => new Set(units.flatMap(u => [u.main, ...u.members, ...u.riders].map(b => b.id)));
  const sameUnit = (p: RoomProblem) => units.some(u => p.ids.every(i => [u.main, ...u.members, ...u.riders].some(b => b.id === i)) && p.ids.length > 1);
  const split = () => { const mov = inUnits(); return { problems: now.filter(p => p.ids.some(i => mov.has(i)) && !sameUnit(p)), remaining: now.filter(p => !p.ids.some(i => mov.has(i)) || sameUnit(p)) }; };
  const result = (suggestions: LayoutSuggestion[], why?: LayoutResult['why']): LayoutResult => {
    const { problems, remaining } = split(), at = `${floor.id}/${ref.key}`;
    const summary = suggestions.length ? `${suggestions.length === 1 ? 'one layout' : `${suggestions.length} layouts`} for ${at}${problems.length ? `, where ${problems.length} thing${problems.length > 1 ? 's are' : ' is'} in the way now` : ', which passes the checks as it is'}`
      : why === 'nothing-to-move' ? `nothing in ${at} may be moved${stays.size ? ': everything in it is built in, connected, hung up or confirmed' : ': it has no furniture'}`
        : why === 'no-room' ? `no layout for ${at}: what stands there finds no other place that passes the checks`
          : `no other layout for ${at} passes the checks; the one it has does`;
    return { check: 'layouts', feasible: suggestions.length > 0, room: info, summary, ...(why ? { why } : {}), problems, remaining, stays: [...stays.values()], suggestions, assumptions: ASSUMPTIONS };
  };
  if (!units.length) return result([], 'nothing-to-move');

  // --- the search: units largest first, the best few partial layouts kept
  interface State { places: (Place | null)[]; cost: number }
  const clash = (u: Unit, a: Place, v: Unit, b: Place): boolean => {
    for (const s of a.shapes) if (!s.body.covering) for (const t of b.shapes) if (!t.body.covering && overlapsZ(s, t) && meets(s.poly, s.box, t.poly, t.box)) {
      if (!a.home || !b.home || comparePair(s.body, t.body)?.kind === 'collision') return true;
    }
    const inZone = (p: Place, q: Place) => p.zones.some(z => q.shapes.some(s => !s.body.covering && s.body.kind !== 'lamp' && (z.seat ? blocksSeat(s.body) : s.z0 < z.z1) && meets(z.poly, z.box, s.poly, s.box)));
    return inZone(a, b) || inZone(b, a);
  };
  const softCost = (a: Place, b: Place): number => {
    if (a.home && b.home) return 0;
    const hit = (p: Place, q: Place) => p.soft.length > 0 && (p.soft.length > 1 ? p.soft.every(z => q.shapes.some(s => !s.body.covering && s.z0 < 0.9 && meets(z.poly, z.box, s.poly, s.box))) : q.shapes.some(s => !s.body.covering && s.z0 < 0.9 && meets(p.soft[0]!.poly, p.soft[0]!.box, s.poly, s.box)));
    return (hit(a, b) ? 1.5 : 0) + (hit(b, a) ? 1.5 : 0);
  };
  /** A sofa and a TV that both move: whether it still looks at it. */
  const watchers = () => units.flatMap((u, i) => {
    if (!/sofa/i.test(wordsOf(u.main.type, items.get(u.main.uid)?.model))) return [];
    const tv = looksAt(u.main), j = tv ? units.findIndex(v => v !== u && [v.main, ...v.members, ...v.riders].includes(tv)) : -1;
    return tv && j >= 0 ? [{ i, j, tv }] : [];
  });
  const middleOf = (p: Place, b: Body): P2 => { const s = p.shapes.find(x => x.body === b)!; const n = s.poly.length; return [s.poly.reduce((t, v) => t + v[0], 0) / n, s.poly.reduce((t, v) => t + v[1], 0) / n]; };
  const lostTv = (w: { i: number; j: number; tv: Body }, ps: (Place | null)[]) => {
    const a = ps[w.i], b = ps[w.j];
    if (!a || !b || (a.home && b.home)) return false;
    const sofa = units[w.i]!.main, bench = units[w.j]!, at = middleOf(b, w.tv);
    if (!looksAt(sofa, a.at, a.rot, [{ ...w.tv, at }])) return true;
    // and the TV looks back at it, if it did
    const back = (from: P2, to: P2, rot: number) => dot([(to[0] - from[0]) / dist(from, to), (to[1] - from[1]) / dist(from, to)], frontOf(rot)) > 0.6;
    return back(w.tv.at, sofa.at, w.tv.rot) && !back(at, a.at, w.tv.rot + b.rot - bench.main.rot);
  };

  function search(forced?: { unit: number; place: Place }): State[] {
    const watch = watchers();
    const turnOrder = units.map((_, i) => i);
    if (forced) { turnOrder.splice(forced.unit, 1); turnOrder.unshift(forced.unit); }
    let states: State[] = [{ places: units.map(() => null), cost: 0 }];
    const done: number[] = [];
    for (const i of turnOrder) {
      const u = units[i]!, next: State[] = [];
      const options = forced?.unit === i ? [forced.place] : [...(u.home ? [u.home] : []), ...u.places];
      for (const s of states) {
        const taken: Place[] = [], tried: State[] = [], many = watch.some(w => w.i === i || w.j === i) ? 4 * BRANCH : BRANCH;   // a sofa and its TV find each other
        for (const p of options) {
          if (taken.length >= many) break;
          if (taken.some(q => dist(q.at, p.at) < 0.5 && Math.abs(turnOf(q.rot - p.rot)) < 1)) continue;
          if (done.some(j => s.places[j] && clash(u, p, units[j]!, s.places[j]!))) continue;
          taken.push(p);
          const places = s.places.slice();
          places[i] = p;
          let cost = s.cost + p.cost;
          for (const j of done) if (s.places[j]) cost += softCost(p, s.places[j]!);
          for (const w of watch) if ((w.i === i && done.includes(w.j)) || (w.j === i && done.includes(w.i))) if (lostTv(w, places)) cost += 5;
          tried.push({ places, cost });
        }
        next.push(...tried.sort((a, b) => a.cost - b.cost).slice(0, BRANCH));
        if (forced?.unit !== i) next.push({ places: s.places, cost: s.cost + LEFT + 100 * u.area });      // left over
      }
      done.push(i);
      states = next.sort((a, b) => a.cost - b.cost).slice(0, BEAM);
      if (!states.length) return [];
    }
    return states;
  }
  /** How far a unit is turned to the eye: a table looks the same the other way round, and a chair turned on the spot is no other layout. */
  const looksTurned = (u: Unit, a: number, b: number) => { if (u.area < 1) return 0; const d = Math.abs(turnOf(a - b)); return SURFACE.test(u.main.type) && !u.wall ? Math.min(d, 180 - d) : d; };
  const leftIn = (s: State) => s.places.reduce<number>((n, p) => n + (p ? 0 : 1), 0);

  let first = search();
  // a group that finds no place whole is tried as single things, once
  for (let round = 0; round < 2; round++) {
    const stuck = units.filter((u, i) => !first[0]?.places[i] && u.members.some(b => !b.covering));
    if (!stuck.length) break;
    const before = { units, first };
    units = units.flatMap(u => (stuck.includes(u) ? groupUnits(u.main, true) : [u])).sort((a, b) => b.area - a.area || (a.key < b.key ? -1 : 1));
    first = search();
    const area = (us: Unit[], s?: State) => (s ? us.reduce((n, u, i) => n + (s.places[i] ? 0 : u.area), 0) : Infinity);
    if (area(units, first[0]) >= area(before.units, before.first[0])) { ({ units, first } = before); break; }
  }

  const { problems, remaining } = split();
  const pool: State[] = problems.length ? [...first] : [];
  // other ways: the largest thing that has somewhere to go, against each wall and out on the floor
  const seedsOf = (u: Unit): Place[] => {
    const hosts = new Map<string, Place[]>();
    for (const p of u.places) {
      if (u.wall && p.wallless) continue;
      if (dist(p.at, u.main.at) < 0.75 && looksTurned(u, p.rot, u.main.rot) < 30) continue;
      const k = `${p.host}|${Math.round(p.rot)}`, l = hosts.get(k) ?? [];
      if (!l.length || (l.length < 2 && dist(l[0]!.at, p.at) > 1)) hosts.set(k, [...l, p]);
    }
    return [...hosts.values()].flat().sort((a, b) => a.cost - b.cost || a.at[0] - b.at[0] || a.at[1] - b.at[1] || a.rot - b.rot).slice(0, 6);
  };
  const anchors = units.map((u, i) => ({ i, seeds: u.area >= 0.3 ? seedsOf(u) : [] })).filter(x => x.seeds.length).slice(0, 2);
  for (const { i, seeds } of anchors) for (const place of seeds) pool.push(...search({ unit: i, place }).slice(0, 4));

  // --- the way between the doors: 0.6 m to walk
  const RADIUS = 0.3, cell = Math.max(0.1, Math.sqrt(room.area / 2500)), cols = Math.max(1, Math.ceil((bx1 - bx0) / cell)), rowsN = Math.max(1, Math.ceil((by1 - by0) / cell));
  const centre = (k: number): P2 => [bx0 + (k % cols + 0.5) * cell, by0 + (Math.floor(k / cols) + 0.5) * cell];
  const nearPoly = (p: P2, poly: Poly, b: Box) => p[0] > b[0] - RADIUS && p[0] < b[2] + RADIUS && p[1] > b[1] - RADIUS && p[1] < b[3] + RADIUS && (inPoly(poly, p) || poly.some((a, i) => { const c = poly[(i + 1) % poly.length], dx = c[0] - a[0], dy = c[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t) < RADIUS; }));
  const open = Array.from({ length: cols * rowsN }, (_, k) => { const p = centre(k); return room.contains(p) && !walls.some(w => nearPoly(p, w.poly, w.box)) && !fixedShapes.some(f => f.z0 < 1.9 && nearPoly(p, ccw(f.poly), f.box)); });
  const exits = [...sc.doors.map(z => zone(z.passage)), ...passages].flatMap(z => {
    const c: P2 = [(z.box[0] + z.box[2]) / 2, (z.box[1] + z.box[3]) / 2], cells = open.flatMap((ok, k) => (ok && dist(centre(k), c) < 0.9 ? [k] : []));
    return cells.length ? [cells] : [];
  });
  /** The exits as groups that can walk to each other. */
  const reach = (free: boolean[]): number[] => {
    const mark = new Int32Array(free.length).fill(-1);
    return exits.map((cells, n) => {
      const start = cells.filter(k => free[k]), known = start.find(k => mark[k]! >= 0);
      if (known !== undefined) return mark[known]!;
      const queue = [...start];
      for (const k of queue) mark[k] = n;
      for (let q = 0; q < queue.length; q++) { const k = queue[q]!, x = k % cols; for (const m of [x ? k - 1 : -1, x < cols - 1 ? k + 1 : -1, k - cols, k + cols]) if (m >= 0 && m < free.length && free[m] && mark[m] === -1) { mark[m] = n; queue.push(m); } }
      return start.length ? n : -1 - n;
    });
  };
  const possible = exits.length > 1 ? reach(open) : [];
  const blocksWay = (s: State): boolean => {
    if (exits.length < 2) return false;
    const shapes = units.flatMap((u, i) => (s.places[i]?.shapes ?? []).filter(x => !x.body.covering && x.z0 < 1.9));
    const got = reach(open.map((ok, k) => ok && !shapes.some(x => nearPoly(centre(k), x.poly, x.box))));
    return got.some((g, i) => got.some((h, j) => j > i && possible[i] === possible[j] && g !== h));
  };

  // --- the best few that differ, each staged and checked for real
  const ranked = pool.filter(s => s.places.some(p => p && !p.home)).map(s => ({ s, way: false })).sort((a, b) => a.s.cost - b.s.cost).slice(0, 40)
    .map(x => ({ s: x.s, way: blocksWay(x.s) })).sort((a, b) => leftIn(a.s) - leftIn(b.s) || (a.s.cost + (a.way ? 6 : 0)) - (b.s.cost + (b.way ? 6 : 0)));
  // it differs when one of the largest movable things stands somewhere else, not when a chair does
  const large = new Set(anchors.length ? anchors.map(x => x.i) : units.slice(0, 2).map((_, i) => i));
  const differs = (a: State, b: State) => units.some((_, i) => { const p = a.places[i], q = b.places[i]; if (!large.has(i)) return false; if (!p || !q) return p !== q; return dist(p.at, q.at) >= 0.75 || looksTurned(units[i]!, p.rot, q.rot) >= 30; });
  const settled = new Set(remaining.map(keyOf)), suggestions: LayoutSuggestion[] = [], picked: State[] = [];
  let tries = 0;
  for (const { s, way } of ranked) {
    if (suggestions.length >= limit || tries >= 8) break;
    if (picked.length && leftIn(s) > leftIn(picked[0]!)) break;           // the first already uses more of it
    if (picked.some(p => !differs(p, s))) continue;
    tries++;
    const x = propose(s, way);
    if (x) { suggestions.push(x); picked.push(s); }
  }
  return suggestions.length ? result(suggestions) : result([], problems.length ? 'no-room' : 'no-other');

  function propose(s: State, way: boolean): LayoutSuggestion | null {
    const ops: EditCommand[] = [], moves: LayoutMove[] = [], left: LeftOver[] = [], notes: LayoutSuggestion['notes'] = [];
    const lights = new Map((floor.lamps as any[]).map(l => [l.uid as string, l]));
    units.forEach((u, i) => {
      const p = s.places[i], all = [u.main, ...u.members, ...u.riders], mates = all.slice(1).map(named), was = [u.main, ...u.members].flatMap(footprint);
      if (!p) { left.push({ ...named(u.main), with: mates, outline: was }); return; }
      if (p.home) return;
      const deg = turnOf(p.rot - u.main.rot), go = carrier(u.main.at, p.at, deg);
      const one = (id: string, at: P2, turns: boolean) => {
        const to = go.point(at).map(r3) as P2;
        if (dist(to, at) >= 5e-4) ops.push({ op: 'move', id, at: to });
        if (turns && Math.abs(deg) >= 0.05) ops.push({ op: 'turn', id, deg });
      };
      for (const b of [u.main, ...u.members]) one(b.uid, b.at, !(typeof (items.get(b.uid) as any)?.r === 'number' && all.length === 1));
      for (const id of u.riderIds) {
        const b = byUid.get(id), lamp = lights.get(id), pts = lamp?.points as number[][] | undefined;
        const at: P2 | undefined = b && !lamp ? b.at : Array.isArray(lamp?.at) ? [lamp.at[0], lamp.at[1]] : pts?.length ? [pts.reduce((t, q) => t + q[0]!, 0) / pts.length, pts.reduce((t, q) => t + q[1]!, 0) / pts.length] : undefined;
        if (at) one(id, at, !lamp);
      }
      moves.push({ ...named(u.main), with: mates, from: { at: u.main.at.map(r3) as P2, rot: r3(u.main.rot) }, to: { at: p.at, rot: turnOf(p.rot) }, by: r3(dist(p.at, u.main.at)), turn: deg, was, is: was.map(go.poly) });
      if (p.wallless && u.wall) notes.push({ note: 'wall', ...named(u.main) });
      if (p.tvLost) notes.push({ note: 'tv', ...named(u.main) });
      if (p.tight || units.some((_, j) => j !== i && s.places[j] && p.soft.length > 0 && softCost({ ...p, home: false }, { ...s.places[j]!, soft: [] }) > 0)) notes.push({ note: 'tight', ...named(u.main) });
    });
    for (const w of watchers()) if (lostTv(w, s.places) && !notes.some(n => n.note === 'tv' && n.id === units[w.i]!.main.id)) notes.push({ note: 'tv', ...named(units[w.i]!.main) });
    if (way) notes.push({ note: 'way' });
    if (!ops.length) return null;

    // for real: the operations on the house as it is, with its rules and its confirmed measurements, and every check again
    let staged: ReturnType<typeof stageWithConstraints>['document'];
    try { staged = stageWithConstraints(source, ops, false, { maxOps: LAYOUT_OPS }).document; }
    catch (e) { if (e instanceof CommandError) return null; throw e; }        // a rule or a mark refuses it: another layout, then
    if (certaintyCheck(raw, staged.raw()).violations.length) return null;
    const l = loadHouse(staged.toString(), { lenient: true });               // a document that lost track of the file throws here: let it
    if (l.problems.length) return null;
    const after = l.house;
    const f = after.floors.find(x => x.id === floor.id)!, gone = new Set(left.flatMap(l => [l.id, ...l.with.map(w => w.id)]));
    const without = <T extends { uid: string }>(l: T[]) => l.filter(x => !gone.has(((x as any).id as string) || x.uid) && !gone.has(x.uid));
    const rest: Floor = gone.size ? { ...f, furniture: without(f.furniture), devices: without(f.devices), lamps: without(f.lamps as any) as any } : f;
    const wrong = roomProblems(after, rest, new Set(mine.map(b => b.id))).filter(p => !settled.has(keyOf(p)));
    if (wrong.length) return null;

    const of = units.reduce((n, u) => n + 1 + u.members.length, 0), used = of - left.reduce((n, l) => n + 1 + units.find(u => u.main.id === l.id)!.members.length, 0);
    const movedThings = units.reduce((n, u, i) => n + (s.places[i] && !s.places[i]!.home ? 1 + u.members.length : 0), 0);
    const longest = Math.max(0, ...moves.map(m => m.by)), solves = problems.filter(p => !p.ids.some(i => gone.has(i)));
    const reason = [
      solves.length ? `clears ${solves.length} of ${problems.length} problem${problems.length > 1 ? 's' : ''}` : problems.length ? 'passes with what it uses' : 'passes every check, as the room does now',
      `uses ${used} of ${of} things`, `moves ${movedThings}, the farthest ${longest} m`,
      ...(left.length ? [`left over: ${left.map(label).join(', ')}`] : []),
      ...notes.map(n => (n.note === 'tv' ? `${label(n as Named)} no longer faces the TV` : n.note === 'wall' ? `${label(n as Named)} stands out from the wall` : n.note === 'tight' ? `little room in front of ${label(n as Named)}` : 'less than 0.6 m to walk between the doors')),
    ].join('; ');
    return { ops, moves, left, reused: { used, of }, unmoved: used - movedThings, longest, solves, notes, reason };
  }
}

export function layoutsText(r: LayoutResult): string {
  const label = (n: Named) => (n.name && n.name !== n.id ? `${n.id} (${n.name})` : n.id), lines = [r.summary];
  for (const p of r.problems) lines.push(`  now: ${p.text}`);
  r.suggestions.forEach((s, i) => {
    lines.push(`${i + 1}. ${s.reason}`);
    for (const m of s.moves) lines.push(`   ${label(m)}: ${m.from.at.join(',')} -> ${m.to.at.join(',')} (${m.by} m${m.turn ? `, turned ${m.turn}°` : ''})${m.with.length ? ` with ${m.with.map(w => w.id).join(', ')}` : ''}`);
    for (const l of s.left) lines.push(`   LEFT OVER ${label(l)}${l.with.length ? ` with ${l.with.map(w => w.id).join(', ')}` : ''}: no place passes; it stays where it stands`);
  });
  if (r.stays.length) lines.push(`  stay put: ${r.stays.map(s => `${s.id} (${s.why})`).join(', ')}`);
  for (const p of r.remaining) lines.push(`  not solved by moving furniture: ${p.text}`);
  lines.push('  assumptions: ' + r.assumptions.join('; '));
  return lines.join('\n');
}
