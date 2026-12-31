// A kitchen planner project as a new house (#1031, after #1025): when no house is open, the room the kitchen was drawn
// in becomes one, as a Live Home 3D project does (#504). Its walls from their centre lines with their thickness and
// height, the windows and doors (the planner's bays) in their walls with their size, the rooms from the planner's own
// (by the walls and separators round them) or else from the areas the walls close in; then the kitchen as drawn
// (kitchenOps). The house's 0, 0 is the south-west corner of the walls' centre lines. Pure: a read project in, house text
// and a report out.
import { parse } from 'yaml';
import { applyCommands, type EditCommand } from '../app/commands.ts';
import { flowString, HouseDocument } from '../core/document.ts';
import { normalize, slug } from '../core/normalize.ts';
import { facesOut, outsideOf } from '../core/outer-walls.ts';
import { kitchenOps, PlannerError, type PlannerKitchen, type PlannerPart, type PlannerUnit } from './kitchen-planner.ts';

type P2 = [number, number];

/** Every line of the report, for one and for several; the editor shows them in its own language (src/app/kitchen-room-open.ts). */
export const KITCHEN_ROOM_TEXT = {
  walls: ['{n} wall', '{n} walls'],
  doors: ['{n} door', '{n} doors'],
  windows: ['{n} window', '{n} windows'],
  rooms: ['{n} room', '{n} rooms'],
  pieces: ['{n} kitchen piece', '{n} kitchen pieces'],
  plainDoors: ['Every door is a plain door on hinges. Change sliding and double doors by hand.', 'Every door is a plain door on hinges. Change sliding and double doors by hand.'],
  fitted: ['{n} door or window was made smaller to fit its wall.', '{n} doors or windows were made smaller to fit their walls.'],
  numbered: ['{n} room had no name and got a number.', '{n} rooms had no name and got numbers.'],
  noRoom: ['The walls close in no room: draw the room by hand.', 'The walls close in no room: draw the room by hand.'],
  lostOpenings: ['{n} door, window or passage that has no place in a wall', '{n} doors, windows or passages that have no place in a wall'],
  covered: ['{n} door or window on top of another', '{n} doors or windows on top of others'],
  badRooms: ['{n} room with an outline that cannot be used', '{n} rooms with outlines that cannot be used'],
} as const satisfies Record<string, readonly [string, string]>;
export type RoomLineKey = keyof typeof KITCHEN_ROOM_TEXT;
export interface RoomLine { part: 'in' | 'changed' | 'out'; key: RoomLineKey; n: number }
export interface KitchenHouse { text: string; name: string; report: RoomLine[]; /** what the kitchen's reader left out, in its own words */ left: string[] }

const fill = (s: string, n: number) => s.replace(/\{n\}/g, String(n));
/** A line of the report in English (the CLI). */
export const roomLineText = (l: RoomLine): string => fill(KITCHEN_ROOM_TEXT[l.key][l.n === 1 ? 0 : 1], l.n);

export interface KitchenHouseOptions {
  /** the house's name */
  name?: string;
  /** names for what has none in the file, in the house's language; {n} is a number */
  words?: { house?: string; ground?: string; room?: string };
  /** each kitchen piece's name and each new material's (src/app/tool-kitchen.ts gives them in the editor's language) */
  names?: (u: PlannerUnit, n: number) => string;
  materialName?: (part: PlannerPart) => string;
  /** for what the file does not say (as import --into) */
  material?: string; worktop?: string; handle?: string;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const area = (p: P2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]!; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2;

/** The house the planner's room makes, with its kitchen in. Throws PlannerError when the project has no walls. */
export function kitchenHouse(k: PlannerKitchen, opts: KitchenHouseOptions = {}): KitchenHouse {
  const walls = k.walls.filter((w) => dist(w.from, w.to) >= 0.05 && w.thickness > 0 && [...w.from, ...w.to].every((v) => Math.abs(v) < 1e4));
  if (!walls.length) throw new PlannerError('the project has no walls: open a house and put the kitchen into it');
  const count = new Map<RoomLineKey, number>(), tally = (key: RoomLineKey, n = 1) => count.set(key, (count.get(key) ?? 0) + n);
  const off: P2 = [Math.min(...walls.flatMap((w) => [w.from[0], w.to[0]])), Math.min(...walls.flatMap((w) => [w.from[1], w.to[1]]))];
  const plan = (p: P2): P2 => [r3(p[0] - off[0]), r3(p[1] - off[1])];
  const tops = walls.map((w) => w.height ?? 0).filter((h) => h >= 1.5 && h <= 10);
  const height = r3(k.height && k.height >= 1.5 && k.height <= 10 ? k.height : tops.length ? Math.max(...tops) : 2.5);

  // walls, outer where the outside is on one side
  const made = walls.map((w, i) => ({ id: `wall-${i + 1}`, src: w.id, a: plan(w.from), b: plan(w.to), t: r3(Math.min(Math.max(w.thickness, 0.02), 1)),
    h: w.height, openings: [] as { type: string; offset: number; width: number; sill?: number; head: number }[] }));
  const out = outsideOf(made);
  const outer = (w: (typeof made)[number]) => (out.closed ? facesOut(out, w) : w.t >= 0.2);

  // windows and doors: in the wall whose centre line they stand on, along it
  for (const b of k.bays) {
    const at = plan(b.at);
    let best: { w: (typeof made)[number]; u: number; d: number } | null = null;
    for (const w of made) {
      const L = dist(w.a, w.b), ux = (w.b[0] - w.a[0]) / L, uy = (w.b[1] - w.a[1]) / L;
      const u = (at[0] - w.a[0]) * ux + (at[1] - w.a[1]) * uy, d = Math.abs((at[0] - w.a[0]) * uy - (at[1] - w.a[1]) * ux);
      if (Math.abs(b.along[0] * uy - b.along[1] * ux) > 0.1 || d > w.t / 2 + 0.05 || u < 0 || u > L) continue;
      if (!best || d < best.d) best = { w, u, d };
    }
    if (!best) { tally('lostOpenings'); continue; }
    const L = dist(best.w.a, best.w.b), width = r3(Math.min(b.width, Math.floor(L * 100) / 100));
    const offset = r3(Math.min(Math.max(0, best.u - width / 2), L - width)), head = r3(Math.min(height, b.sill + b.height)), sill = b.door ? 0 : r3(Math.min(b.sill, head - 0.1));
    if (width < b.width - 0.005 || b.sill + b.height > height + 0.005) tally('fitted');
    if (width < 0.2 || head - sill < 0.1) { tally('lostOpenings'); continue; }
    if (best.w.openings.some((o) => offset < o.offset + o.width - 0.001 && o.offset < offset + width - 0.001 && sill < o.head && (o.sill ?? 0) < head)) { tally('covered'); continue; }
    best.w.openings.push(b.door ? { type: 'door', offset, width, head } : { type: 'window', offset, width, sill, head });
    tally(b.door ? 'doors' : 'windows');
  }

  // rooms: the areas the walls and separators close in, each named by the planner's room round it
  const lines = [...walls.map((w, i) => ({ id: w.id ?? `#${i}`, a: plan(w.from), b: plan(w.to) })), ...k.separators.map((s) => ({ id: s.id, a: plan(s.from), b: plan(s.to) }))];
  const areas = closedAreas(lines), taken = new Set<string>(), used = new Set<number>(), rooms: Record<string, unknown>[] = [];
  const key = (name: string, n: number) => { const s = slug(name), want = /^[a-z][a-z0-9_-]*$/.test(s) ? s : `room-${n}`; let id = want; for (let i = 2; taken.has(id); i++) id = `${want}-${i}`; taken.add(id); return id; };
  const roomWord = opts.words?.room ?? 'Room {n}';
  const add = (points: P2[], name: string) => {
    const n = rooms.length + 1, label = name || roomWord.replace('{n}', String(n));
    if (!name) tally('numbered');
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const rect = points.length === 4 && points.every((p) => (p[0] === box[0] || p[0] === box[2]) && (p[1] === box[1] || p[1] === box[3]));
    rooms.push({ key: key(name, n), name: label, ...(rect ? { rects: [box] } : { points }), floor: 'wood_floor' });
  };
  for (const r of k.rooms) {
    const ids = new Set(r.edges);
    let best = -1, score = 0.5;
    areas.forEach((a, i) => {
      if (used.has(i)) return;
      const total = a.sides.reduce((s, x) => s + x.len, 0), on = a.sides.reduce((s, x) => s + (ids.has(x.id) ? x.len : 0), 0);
      if (total && on / total >= score) { best = i; score = on / total; }
    });
    if (best < 0) { tally('badRooms'); continue; }
    used.add(best);
    add(areas[best]!.points, r.name);
  }
  areas.forEach((a, i) => { if (!used.has(i)) add(a.points, ''); });
  if (!rooms.length) tally('noRoom');

  // the file
  const name = (opts.name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) || opts.words?.house || 'House', y = flowString;
  const wallSpec = (w: (typeof made)[number]) => ({ id: w.id, from: w.a, to: w.b, thickness: w.t, ...(outer(w) ? { outer: true } : w.h && w.h < height - 0.005 && w.h >= 0.3 ? { height: r3(w.h) } : {}) });
  const text = ['# Brought in from a kitchen planner project. Nothing here is marked as confirmed: check the measurements that matter.', 'format: 1', `house: ${y(name)}`, 'floors:',
    '  - id: ground', `    name: ${y(opts.words?.ground ?? 'Ground floor')}`, '    z: 0', `    height: ${height}`, '    walls:',
    ...made.flatMap((w) => (w.openings.length
      ? [...Object.entries(wallSpec(w)).map(([k2, v], i) => `      ${i ? ' ' : '-'} ${k2}: ${y(v)}`), '        openings:', ...w.openings.sort((a, b) => a.offset - b.offset).map((o) => `          - ${y(o)}`)]
      : [`      - ${y(wallSpec(w))}`])),
    ...(rooms.length ? ['    rooms:', ...rooms.map((r) => `      - ${y(r)}`)] : ['    rooms: []']), ''].join('\n');
  try { normalize(parse(text)); } catch (e) { throw new PlannerError(`the room could not be made into a house: ${(e as Error).message}`); }

  // the kitchen, as drawn: the planner's frame moved as the walls were
  const doc = HouseDocument.parse(text);
  const ops = kitchenOps(k, { turn: 0, shift: [-off[0], -off[1]] }, { floor: 'ground', items: [], names: opts.names, materialName: opts.materialName,
    materials: Object.keys(doc.raw().materials ?? {}), material: opts.material, worktop: opts.worktop, handle: opts.handle });
  if (ops.length) applyCommands(doc, ops as unknown as EditCommand[], false, { maxOps: ops.length });
  tally('walls', made.length);
  tally('rooms', rooms.length);
  tally('pieces', ops.filter((o) => o.op === 'item.add').length);

  const report: RoomLine[] = [];
  const say = (part: RoomLine['part'], keys: RoomLineKey[]) => { for (const key of keys) if (count.get(key)) report.push({ part, key, n: count.get(key)! }); };
  say('in', ['walls', 'doors', 'windows', 'rooms', 'pieces']);
  if (count.get('doors')) count.set('plainDoors', 1);
  say('changed', ['plainDoors', 'fitted', 'numbered']);
  say('out', ['noRoom', 'lostOpenings', 'covered', 'badRooms']);
  return { text: doc.toString(), name, report, left: k.left };
}

interface Side { id: string; len: number }
/** The areas that lines close in (more than half a square metre), each with its corners counter-clockwise and the line
 *  each side lies on. Lines are split where another's end or a crossing lies on them; loose ends are left out. */
export function closedAreas(lines: { id: string; a: P2; b: P2 }[]): { points: P2[]; sides: Side[] }[] {
  const pts: P2[] = [], near = (p: P2) => { let i = pts.findIndex((q) => dist(p, q) < 0.01); if (i < 0) { i = pts.length; pts.push(p); } return i; };
  const cuts = lines.map((l) => [l.a, l.b] as P2[]);
  lines.forEach((l, i) => {
    const L = dist(l.a, l.b), ux = (l.b[0] - l.a[0]) / L, uy = (l.b[1] - l.a[1]) / L;
    lines.forEach((m, j) => {
      if (i === j) return;
      for (const p of [m.a, m.b]) { const u = (p[0] - l.a[0]) * ux + (p[1] - l.a[1]) * uy; if (u > 0.01 && u < L - 0.01 && Math.abs((p[0] - l.a[0]) * uy - (p[1] - l.a[1]) * ux) < 0.01) cuts[i]!.push(p); }
      // a crossing
      const dx = m.b[0] - m.a[0], dy = m.b[1] - m.a[1], den = ux * dy - uy * dx;
      if (Math.abs(den) < 1e-9) return;
      const s = ((m.a[0] - l.a[0]) * dy - (m.a[1] - l.a[1]) * dx) / den, t = ((m.a[0] - l.a[0]) * uy - (m.a[1] - l.a[1]) * ux) / den;
      if (s > 0.01 && s < L - 0.01 && t > 0 && t < 1) cuts[i]!.push([l.a[0] + ux * s, l.a[1] + uy * s]);
    });
  });
  // the pieces between the cuts, as links between points
  const links = new Map<string, string>(), out = new Map<number, Set<number>>();
  const link = (a: number, b: number, id: string) => {
    if (a === b || links.has(`${a},${b}`)) return;
    links.set(`${a},${b}`, id); links.set(`${b},${a}`, id);
    for (const [x, y] of [[a, b], [b, a]] as const) { if (!out.has(x)) out.set(x, new Set()); out.get(x)!.add(y); }
  };
  lines.forEach((l, i) => {
    const L = dist(l.a, l.b), along = (p: P2) => ((p[0] - l.a[0]) * (l.b[0] - l.a[0]) + (p[1] - l.a[1]) * (l.b[1] - l.a[1])) / L;
    const on = [...new Set(cuts[i]!.sort((p, q) => along(p) - along(q)).map(near))];
    for (let j = 1; j < on.length; j++) link(on[j - 1]!, on[j]!, l.id);
  });
  // loose ends go
  for (let gone = true; gone;) {
    gone = false;
    for (const [p, to] of out) if (to.size === 1) { const q = [...to][0]!; out.get(q)?.delete(p); out.delete(p); gone = true; }
      else if (!to.size) out.delete(p);
  }
  // each side walked once with the area on its left: at each corner the next side is the first clockwise from the way back
  const angle = (a: number, b: number) => Math.atan2(pts[b]![1] - pts[a]![1], pts[b]![0] - pts[a]![0]);
  const round = new Map([...out].map(([p, to]) => [p, [...to].sort((a, b) => angle(p, a) - angle(p, b))]));
  const walked = new Set<string>(), areas: { points: P2[]; sides: Side[] }[] = [];
  for (const [p0, to] of round) for (const q0 of to) {
    if (walked.has(`${p0},${q0}`)) continue;
    const ring: number[] = [];
    let p = p0, q = q0;
    for (let n = 0; n < 10_000 && !walked.has(`${p},${q}`); n++) {
      walked.add(`${p},${q}`); ring.push(p);
      const at = round.get(q)!, back = at.indexOf(p), next = at[(back - 1 + at.length) % at.length]!;
      p = q; q = next;
    }
    const points = ring.map((i) => pts[i]!);
    if (p !== p0 || area(points) < 0.5) continue;
    // corners on a straight run go
    const keep = ring.filter((c, i) => {
      const a = pts[ring[(i - 1 + ring.length) % ring.length]!]!, b = pts[c]!, d = pts[ring[(i + 1) % ring.length]!]!;
      return Math.abs((b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0])) > 1e-6;
    });
    const sides = ring.map((c, i) => ({ id: links.get(`${c},${ring[(i + 1) % ring.length]}`)!, len: dist(pts[c]!, pts[ring[(i + 1) % ring.length]!]!) }));
    areas.push({ points: keep.map((i) => [r3(pts[i]![0]), r3(pts[i]![1])]), sides });
  }
  return areas;
}
