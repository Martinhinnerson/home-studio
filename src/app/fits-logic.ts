// "Does it fit?" (#462): the DOM-free half. What the core's answers (core/feasibility*.ts, #266/#394) look like in
// plain words and in plan geometry: names instead of ids, how much is missing and where, the layout findings with what
// each one points at, and the comparison of an alternative's checks. Geometry only, never building rules.
import { showArea, showLength } from '../core/display-units.ts';
import { CATALOGUE } from './catalogue.ts';
import { assess, type Assessment } from '../core/feasibility-checks.ts';
import { compareFeasibility, type FeasColumn } from '../core/feasibility-compare.ts';
import type { IslandResult, Limiter, Neighbour } from '../core/feasibility.ts';
import type { LayoutResult, LayoutSuggestion, Named, RoomProblem } from '../core/layout-suggest.ts';
import { metricsOf } from '../core/compare-alts.ts';
import { readHouse, roomsOf } from '../core/recipes/common.ts';
import type { House, P2 } from '../core/spec.ts';
import { floorScene, type Poly } from '../geom/clearance.ts';
import { floorViolations } from '../geom/violations.ts';
import { openPassages } from '../geom/spatial.ts';
import { wallFrame } from '../geom/openings.ts';
import { wallId } from '../geom/wall-graph.ts';
import { t, tn } from './i18n.ts';

/** The core's default walking space (checkIsland without `clearance`); the unit test holds the two together. */
export const DEFAULT_WALKING = 1.1;
export const ISLAND_SIZE: [number, number] = (() => { const s = CATALOGUE.find((c) => c.type === 'island')!.size; return [s[0], s[1]]; })();

const nominal = (type: string) => CATALOGUE.find((c) => c.type === type)?.size;
export const metres = (v: number): string => showLength(v, (m) => `${(Math.round(m * 100) / 100 + 0).toFixed(2)} m`);
export const cm = (v: number): string => `${Math.round(v * 100)} cm`;

// ---- names and shapes ----------------------------------------------------------------------------------------

export interface Thing { name: string; polys: Poly[]; uid?: string }

export function typeName(type: string): string {
  const c = CATALOGUE.find((x) => x.type === type);
  if (c) return t(c.name);
  const s = type.replaceAll('_', ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Everything on a floor the core can name as being in the way, by the ids it uses: a plain name and its outline. */
export function things(house: House, floorId: string): Map<string, Thing> {
  const out = new Map<string, Thing>();
  const floor = house.floors.find((f) => f.id === floorId);
  if (!floor) return out;
  const add = (id: string, name: string, poly: Poly, uid?: string) => {
    const had = out.get(id);
    if (had) had.polys.push(poly); else out.set(id, { name, polys: [poly], ...(uid ? { uid } : {}) });
  };
  const sc = floorScene(floor, { nominal });
  const items = new Map([...floor.furniture, ...floor.devices, ...floor.lamps].map((i: any) => [i.uid as string, i]));
  for (const b of sc.bodies) add(b.id, String(items.get(b.uid)?.name || typeName(b.type)), b.shape, b.uid);
  for (const p of sc.pieces) add(p.wall.id, floor.walls[p.wall.index]?.outer ? t('the outer wall') : t('a wall'), p.body);
  for (const z of sc.doors) {
    const door = z.name ? String(z.name) : t('a door');
    add(z.id, t('the swing of {door}', { door }), z.swing);
    add(`${z.id}:swing`, t('the swing of {door}', { door }), z.swing);
    add(`${z.id}:passage`, t('the way through {door}', { door }), z.passage);
  }
  for (const p of openPassages(floor)) add(p.id, t('an open passage'), p.poly);
  return out;
}

export const nameOf = (m: Map<string, Thing>, id: string): string => m.get(id)?.name ?? t('something');
/** "Sofa, a wall" */
export const names = (m: Map<string, Thing>, ids: string[]): string => [...new Set(ids.map((i) => nameOf(m, i)))].join(', ');

/** The shortest line between two outlines (the ends coincide when they touch). */
export function closest(a: Poly, b: Poly): [P2, P2] {
  let best: [P2, P2] = [a[0], b[0]], d = Infinity;
  const take = (p: P2, q: P2) => { const n = Math.hypot(p[0] - q[0], p[1] - q[1]); if (n < d - 1e-9) { d = n; best = [p, q]; } };
  const onEdge = (p: P2, u: P2, v: P2): P2 => {
    const dx = v[0] - u[0], dy = v[1] - u[1], l2 = dx * dx + dy * dy;
    const k = l2 ? Math.max(0, Math.min(1, ((p[0] - u[0]) * dx + (p[1] - u[1]) * dy) / l2)) : 0;
    return [u[0] + dx * k, u[1] + dy * k];
  };
  // the middle of each facing edge first, so parallel sides are measured in their middle
  const mids = (poly: Poly): P2[] => poly.map((p, i) => [(p[0] + poly[(i + 1) % poly.length][0]) / 2, (p[1] + poly[(i + 1) % poly.length][1]) / 2]);
  for (const p of [...mids(a), ...a]) b.forEach((u, i) => take(p, onEdge(p, u, b[(i + 1) % b.length])));
  for (const q of [...mids(b), ...b]) a.forEach((u, i) => take(onEdge(q, u, a[(i + 1) % a.length]), q));
  return best;
}

/** The gap lines from a footprint to the core's nearest things. */
export function gapLines(footprint: Poly, nearest: Neighbour[], m: Map<string, Thing>): { from: P2; to: P2; gap: number; name: string }[] {
  return nearest.flatMap((n) => {
    const thing = m.get(n.id);
    if (!thing) return [];
    const lines = thing.polys.map((p) => closest(footprint, p));
    const len = (l: [P2, P2]) => Math.hypot(l[1][0] - l[0][0], l[1][1] - l[0][1]);
    const [from, to] = lines.sort((a, b) => len(a) - len(b))[0]!;
    return [{ from, to, gap: n.gap, name: thing.name }];
  });
}

// ---- the island that does not fit ----------------------------------------------------------------------------

export interface Shortfall { text: string[]; inWay: string[] }

/** In plain words: how much is missing, in which direction, what is in the way, and the best walking space. */
export function islandShortfall(r: IslandResult, m: Map<string, Thing>): Shortfall {
  const want = r.island.clearance, best = r.evidence.bestAchievable;
  const rows = r.evidence.orientations.map((o) => ({ ...o, worst: Math.max(...o.axes.map((a) => a.short)) })).sort((a, b) => a.worst - b.worst);
  const o = rows[0]!;
  const text: string[] = [], inWay: string[] = [];
  if (o.worst > 0) {
    for (const a of o.axes.filter((x) => x.short > 0).sort((p, q) => q.short - p.short)) {
      const ids = a.limitedBy.map((n) => n.id);
      inWay.push(...ids);
      const vars = { short: cm(a.short), free: metres(a.free), need: metres(a.required) };
      text.push(a.axis === 'x' ? t('Left to right on the plan, {short} is missing: {free} is free and {need} is needed.', vars)
        : t('Top to bottom on the plan, {short} is missing: {free} is free and {need} is needed.', vars));
    }
  } else {
    inWay.push(...(best?.limitedBy.map((n) => n.id) ?? []));
    const short = best ? Math.max(0, Math.round(want * 100) - Math.floor(best.clearance * 100 + 1e-6)) : 0;
    text.push(best ? t('The room is big enough each way, but furniture and door swings cut up the floor. No single place has the walking space: {short} is missing on each long side.', { short: `${short} cm` })
      : t('The room is big enough each way, but furniture and door swings cut up the floor.'));
  }
  if (inWay.length) text.push(t('In the way: {what}.', { what: names(m, inWay) }));
  if (!best) text.push(t('An island of this size does not fit in this room, even with no walking space.'));
  else if (best.clearance < 0.01) text.push(t('It only fits with no walking space at all.'));
  else text.push(t('The most walking space an island of this size can get: {side} on the long sides, {end} at the ends.', { side: `${Math.floor(best.clearance * 100 + 1e-6)} cm`, end: `${Math.floor(best.endClearance * 100 + 1e-6)} cm` }));
  return { text, inWay: [...new Set(inWay)] };
}

// ---- a wider door --------------------------------------------------------------------------------------------

/** What stops a wider door, as words. */
export function limiterName(l: Limiter): string {
  return l.kind === 'opening' ? t('the next door or window') : l.kind === 'corner' ? t('the corner') : l.kind === 't-junction' ? t('a wall that joins here')
    : l.kind === 'crossing' ? t('a wall that crosses here') : t('the end of the wall');
}

// ---- check the layout ----------------------------------------------------------------------------------------

export type Pick = { kind: 'opening'; wall: string; index: number } | { kind: 'item'; uid: string } | { kind: 'room'; src: string };
export interface Finding { check: 'doors' | 'seating' | 'appliances' | 'windows'; text: string; where: string; floor: string; at?: P2; pick: Pick }

/** Every layout finding of the house, each with the thing to show for it. */
export function findings(house: House, a: Assessment = assess(house)): Finding[] {
  const out: Finding[] = [];
  const perFloor = new Map(house.floors.map((f) => [f.id, things(house, f.id)]));
  const uids = new Map<string, { floor: string; thing: Thing }>();
  for (const [floor, m] of perFloor) for (const [id, thing] of m) if (thing.uid) uids.set(id, { floor, thing });
  const middle = (p?: Poly): P2 | undefined => p && [p.reduce((s, v) => s + v[0], 0) / p.length, p.reduce((s, v) => s + v[1], 0) / p.length];
  const floorName = (id: string) => String(house.floors.find((f) => f.id === id)?.name ?? id);
  const roomOf = (ref: string) => {
    const [fid, key] = ref.split('/');
    const floor = house.floors.find((f) => f.id === fid), i = floor?.rooms.findIndex((r) => r.key === key) ?? -1;
    return { floor: fid!, name: floor?.rooms[i]?.name ?? key!, src: `${fid}.rooms[${i}]` };
  };
  const itemRow = (check: Finding['check'], id: string, text: string) => {
    const u = uids.get(id);
    if (u) out.push({ check, text, where: floorName(u.floor), floor: u.floor, at: middle(u.thing.polys[0]), pick: { kind: 'item', uid: u.thing.uid! } });
  };

  const seen = new Set<string>();
  for (const d of a.doors) {
    const hit = /^(.*)\.(walls\[\d+\])\.openings\[(\d+)\]$/.exec(d.door);
    if (!hit || seen.has(`${d.door}|${d.by.id}`)) continue;
    seen.add(`${d.door}|${d.by.id}`);
    const floor = hit[1]!, m = perFloor.get(floor)!;
    out.push({ check: 'doors', floor, where: floorName(floor), at: middle(m.get(d.door)?.polys[0]), pick: { kind: 'opening', wall: `${floor}.${hit[2]}`, index: Number(hit[3]) },
      text: t('{thing} is in the way of {door}.', { thing: nameOf(m, d.by.id), door: d.name || t('a door') }) });
  }
  for (const s of a.seating) {
    const u = uids.get(s.seat);
    if (!u) continue;
    const m = perFloor.get(u.floor)!;
    itemRow('seating', s.seat, t('{seat} at {table}: {free} of the {need} needed to pull it out. In the way: {what}.', {
      seat: u.thing.name, table: nameOf(m, s.at), free: cm(s.free), need: cm(s.need), what: names(m, s.by.map((h) => h.id)) }));
  }
  for (const s of a.appliances) {
    const u = uids.get(s.item);
    if (!u) continue;
    const m = perFloor.get(u.floor)!;
    itemRow('appliances', s.item, t('{item}: {free} of the {need} its door needs is free. In the way: {what}.', {
      item: u.thing.name, free: cm(s.free), need: cm(s.need), what: names(m, s.by.map((h) => h.id)) }));
  }
  for (const w of a.windows.blocked) {
    const room = roomOf(w.room);
    itemRow('windows', w.by, t('{item} ({height} tall) stands in front of a window in {room}.', { item: uids.get(w.by)?.thing.name ?? t('something'), height: metres(w.height), room: room.name }));
  }
  for (const d of a.windows.dark) {
    const room = roomOf(d.room), floor = house.floors.find((f) => f.id === room.floor);
    const r = floor?.rooms.find((x) => x.name === d.name), rect = r?.rects[0];
    out.push({ check: 'windows', floor: room.floor, where: floorName(room.floor), pick: { kind: 'room', src: room.src },
      at: rect ? [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2] : undefined, text: t('{room} has no window.', { room: room.name }) });
  }
  return out;
}

// ---- layouts that reuse the furniture (#394) ------------------------------------------------------------------

export const thingName = (n: Named): string => n.name ?? typeName(n.type);

/** One problem of the room as it is, named by the things in it. */
export function layoutProblem(p: RoomProblem, house: House, floorId: string): string {
  const m = things(house, floorId), what = nameOf(m, p.id);
  switch (p.check) {
    case 'doors': return t('{what} is in the way of a door.', { what });
    case 'seating': return t('{what} has no room to be pulled out.', { what });
    case 'appliances': return t('{what} has no room to open its door.', { what });
    case 'windows': return t('{what} stands in front of a window.', { what });
    case 'overlap': return t('{a} and {b} stand in each other.', { a: what, b: nameOf(m, p.ids.find((i) => i !== p.id) ?? p.id) });
    case 'wall': return t('{what} stands in a wall.', { what });
    case 'outside': return t('{what} stands outside the rooms.', { what });
  }
}

export interface LayoutWords { why: string; moves: string[]; left: string; notes: string[] }
/** One suggestion in plain words: why, what moves and how far, what finds no place, what is less good. */
export function layoutWords(s: LayoutSuggestion, r: { problems: LayoutResult['problems'] }): LayoutWords {
  const n = r.problems.length, { used, of } = s.reused, moved = used - s.unmoved;
  const first = !n ? t('The room passes the checks as it is. This is another way to use it.')
    : s.solves.length === n ? t('Everything passes the checks.') : t('What it uses passes the checks.');
  const use = used === of ? tn(of, 'Uses the {n} thing that can be moved.', 'Uses all {n} things that can be moved.') : t('Uses {used} of the {of} things that can be moved.', { used, of });
  const moves = s.moves.map((m) => {
    const what = m.with.length ? tn(m.with.length, '{what} and {n} thing with it', '{what} and {n} things with it', { what: thingName(m) }) : thingName(m);
    const deg = Math.round(Math.abs(m.turn)), far = m.by >= 0.005;
    return deg && far ? t('{what}: {length}, turned {deg}°', { what, length: metres(m.by), deg }) : deg ? t('{what}: turned {deg}°', { what, deg }) : `${what}: ${metres(m.by)}`;
  });
  return {
    why: `${first} ${use} ${tn(moved, '{n} is moved.', '{n} are moved.')}`, moves,
    left: s.left.length ? t('Left over: {what}. It finds no place here. It stays where it stands in the drawing until you move it.', { what: s.left.map(thingName).join(', ') }) : '',
    notes: s.notes.map((x) => { const what = x.type ? thingName(x as Named) : ''; return x.note === 'tv' ? t('{what} no longer faces the TV.', { what }) : x.note === 'wall' ? t('{what} stands out from the wall.', { what })
      : x.note === 'tight' ? t('There is little room in front of {what}.', { what }) : t('There is less than {width} to walk between the doors.', { width: metres(0.6) }); }),
  };
}

// ---- alternatives --------------------------------------------------------------------------------------------

/** Items that overlap something or stand where they cannot, as `feasibility --compare` counts them. */
export function clearanceCount(text: string): number {
  const ctx = readHouse(text);
  return ctx.house.floors.reduce((sum, f) => {
    const items = [...f.furniture.map((item) => ({ item, kind: 'furniture' as const })), ...f.devices.map((item) => ({ item, kind: 'device' as const }))];
    const v = floorViolations(ctx.scene(f), f, items, roomsOf(ctx.house, f.id), ctx.house);
    return sum + (v.overlaps?.length ?? 0) + (v.doors?.length ?? 0) + (v.outside?.length ?? 0) + (v.inWalls?.length ?? 0) + (v.walls?.length ?? 0);
  }, 0);
}

export interface CompareRow { label: string; values: string[] }

/** The house now beside one alternative: facts only, no verdict. */
export function compareRows(now: { house: House; clearance: number }, alt: { house: House; clearance: number }, scope?: { wallsDemolished: number; wallsNew: number; openingsRemoved: number; openingsAdded: number }): CompareRow[] {
  const { columns: c } = compareFeasibility([
    { name: 'now', house: now.house, metrics: metricsOf(now.house, now.clearance) },
    { name: 'alternative', house: alt.house, metrics: metricsOf(alt.house, alt.clearance) },
  ]);
  const both = (label: string, f: (x: FeasColumn) => string | number): CompareRow => ({ label, values: c.map((x) => String(f(x))) });
  const alone = (label: string, v: string | number): CompareRow => ({ label, values: ['', String(v)] });
  return [
    both(t('Door swings in the way'), (x) => x.checks.doors),
    both(t('Chairs without room to pull out'), (x) => x.checks.seating),
    both(t('Appliance doors without room'), (x) => x.checks.appliances),
    both(t('Windows blocked, or rooms without one'), (x) => x.checks.windows),
    both(t('Things overlapping'), (x) => x.checks.clearance),
    both(t('Floor area'), (x) => showArea(x.area, (a) => `${a.toFixed(1)} m²`)),
    both(t('Rooms'), (x) => x.rooms),
    alone(t('Furniture to move or remove'), c[1]!.furniture.moved.length + c[1]!.furniture.removed.length),
    ...(scope ? [alone(t('Wall taken down'), metres(scope.wallsDemolished)), alone(t('Wall built'), metres(scope.wallsNew))] : []),
  ];
}

// ---- where a new opening lies --------------------------------------------------------------------------------

/** The footprint of the stretch [from, to] (metres along the wall) of the opening's wall. */
export function wallStretch(house: House, floorId: string, wall: string, from: number, to: number): Poly | null {
  const floor = house.floors.find((f) => f.id === floorId), wi = floor?.walls.findIndex((w) => wallId(w) === wall) ?? -1;
  if (!floor || wi < 0 || to - from < 1e-3) return null;
  const f = wallFrame(floor.walls[wi]!, wi), s = f.seg, n: P2 = [-s.dir[1], s.dir[0]], half = s.thickness / 2;
  const at = (u: number, k: number): P2 => [s.a[0] + s.dir[0] * u + n[0] * k * half, s.a[1] + s.dir[1] * u + n[1] * k * half];
  return [at(from, -1), at(to, -1), at(to, 1), at(from, 1)];
}

/** The parts of [a0, a1] outside [b0, b1]. */
export function outside([a0, a1]: [number, number], [b0, b1]: [number, number]): [number, number][] {
  return ([[a0, Math.min(a1, b0)], [Math.max(a0, b1), a1]] as [number, number][]).filter(([p, q]) => q - p > 1e-3);
}
