// Curved walls (#476): the arc's geometry, loading and checking `bulge`, rooms that follow a curved wall, openings
// along the arc, and the built wall lying on its arc. Fixture: a made-up cottage with a round-ended living room, a
// bay window and a round store (test/fixtures/arc/house.yaml).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { arcFrame, arcLocal, arcOf, arcPieces, arcPoint, arcStations } from '../src/geom/arc.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import type { P2 } from '../src/core/spec.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const FIX = join(import.meta.dir, 'fixtures/arc/house.yaml');
const text = readFileSync(FIX, 'utf8');
const load = (t = text) => loadHouse(t, { lenient: true }).house;
const area = (pts: P2[]) => pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const mini = (bulge: number | string, extra = '') => `house: T\nfloors:\n  - id: g\n    z: 0\n    walls:\n      - {from: [0, 0], to: [4, 0], bulge: ${bulge}${extra}}\n`;

test('the arc: a half circle, its centre, sweep, length and frames', () => {
  const a = arcOf([0, 0], [2, 0], 1);                     // bulging to the left (north): a half circle round (1, 0)
  expect(a.radius).toBeCloseTo(1);
  expect(a.centre[0]).toBeCloseTo(1); expect(a.centre[1]).toBeCloseTo(0);
  expect(a.sweep).toBeCloseTo(-180);                      // clockwise from west over the top to east
  expect(a.length).toBeCloseTo(Math.PI);
  const mid = arcPoint(a, a.length / 2);
  expect(mid[0]).toBeCloseTo(1); expect(mid[1]).toBeCloseTo(1);
  const f = arcFrame(a, a.length / 2, 0.1);               // the left of travel is outward here
  expect(f.p[1]).toBeCloseTo(1.1); expect(f.t[0]).toBeCloseTo(1);
  const past = arcPoint(a, -0.5);                         // past the start: on along the tangent (south)
  expect(past[0]).toBeCloseTo(0); expect(past[1]).toBeCloseTo(-0.5);
  const l = arcLocal(a, [1, 1.2]);
  expect(l.u).toBeCloseTo(Math.PI / 2); expect(l.v).toBeCloseTo(0.2);
  const b = arcOf([0, 0], [4, 0], -0.5);                  // a shallow arc to the right (south)
  expect(arcPoint(b, b.length / 2)[1]).toBeCloseTo(-0.5);
  expect(b.sweep).toBeGreaterThan(0);
  // stations keep every chord within the tolerance
  const st = arcStations(a, 0.01);
  const step = st[1] - st[0];
  expect(a.radius * (1 - Math.cos(step / a.radius / 2))).toBeLessThanOrEqual(0.01 + 1e-9);
});

test('bulge loads as a curved wall; too much bulge or too tight a curve is refused with its place', () => {
  const w = load(mini(0.8)).floors[0].walls[0];
  expect(w.arc).toBeDefined();
  expect(w.arc!.bulge).toBe(0.8);
  expect(w.length).toBeCloseTo(4);                        // the chord
  expect(w.arc!.length).toBeGreaterThan(4);
  expect(w.rect[3]).toBeGreaterThan(0.8);                 // its box takes in the bulge
  expect(load(mini(0)).floors[0].walls[0].arc).toBeUndefined();
  expect(() => load(mini(2.5))).toThrow(/bulge 2.5 is more than half/);
  expect(() => load(mini(2, ', thickness: 3.95'))).toThrow(/tighter than its thickness/);
  // one off the arc's end loads, built at its end (#914); the house check names it
  const off = load(mini(0.3, ', openings: [{type: window, offset: 3.5, width: 1}]')).floors[0].walls[0];
  expect(off.ops[0]!.b).toBeCloseTo(off.arc!.length);
  expect(loadHouse(mini(0.5)).warnings.join('\n')).not.toMatch(/bulge/);   // a known key
});

test('a round-ended living room and a round store take their walls\' arcs: outline and area', () => {
  const f = load().floors[0];
  const living = f.rooms.find((r) => r.key === 'living')!;
  expect(living.arcs).toBe(true);
  // 7.5 × 7 plus the half circle (radius 3.5) of the apse plus the bay's segment south of the façade
  const bay = arcOf([4, 0], [7, 0], -1.1);
  const segment = bay.radius ** 2 / 2 * (Math.abs(bay.sweep) * Math.PI / 180 - Math.sin(Math.abs(bay.sweep) * Math.PI / 180));
  expect(area(living.points!)).toBeCloseTo(7.5 * 7 + Math.PI * 3.5 ** 2 / 2 + segment, 1);
  expect(area(living.points!)).toBeGreaterThan(0);        // counter-clockwise
  const store = f.rooms.find((r) => r.key === 'store')!;
  expect(area(store.points!)).toBeCloseTo(Math.PI * 1.1 ** 2, 1);
  expect(f.rooms.find((r) => r.key === 'kitchen')!.arcs).toBeUndefined();
});

test('two half circles on one chord make a round room', () => {
  const h = load('house: T\nfloors:\n  - id: g\n    walls:\n      - {from: [0, 0], to: [2, 0], bulge: 1}\n      - {from: [2, 0], to: [0, 0], bulge: 1}\n' +
    '    rooms:\n      - {key: r, points: [[0, 0], [2, 0]]}\n');
  // the room's two edges are the chord both ways round: each takes one of the two walls
  expect(area(h.floors[0].rooms[0].points!)).toBeCloseTo(Math.PI, 1);
});

test('openings sit along the arc: a door hangs on its chord, offsets fit the arc\'s length', () => {
  const f = load().floors[0];
  const store = f.walls.find((w) => w.src === 'ground.walls[9]')!;
  expect(store.arc).toBeDefined();
  expect(store.ops[0]).toMatchObject({ a: 0.4, b: 1.2, kind: 'door' });
  const door = f.doors.find((d) => d.src?.startsWith('ground.walls[9]') || d.name.includes('9.1'))!;
  const p = arcPoint(store.arc!, 0.4), q = arcPoint(store.arc!, 1.2);
  expect(door.hinge[0]).toBeCloseTo(p[0], 3); expect(door.hinge[1]).toBeCloseTo(p[1], 3);
  expect(door.free[0]).toBeCloseTo(q[0], 3); expect(door.free[1]).toBeCloseTo(q[1], 3);
  // chord pieces split at the openings carry them, measured along each piece
  const bay = f.walls.find((w) => w.src === 'ground.walls[1]')!;
  const pieces = arcPieces(bay);
  expect(pieces.length).toBeGreaterThan(5);
  expect(pieces.every((w) => w.arc === undefined && w.src === bay.src)).toBe(true);
  expect(pieces.reduce((n, w) => n + w.ops.length, 0)).toBeGreaterThanOrEqual(3);
});

test('the built curved wall lies on its arc: every vertex of its objects within the band', async () => {
  const h = load();
  h.floors[0].furniture = [];                             // no library models here
  const r = await build(h, { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true });
  const f = h.floors[0];
  const apse = f.walls.find((w) => w.src === 'ground.walls[5]')!, arc = apse.arc!;
  const nodes: SceneNode[] = [];
  const walk = (o: SceneNode) => { if (/walls\[5\]$/.test(o.name)) nodes.push(o); o.children?.forEach(walk); };
  r.nodes.forEach(walk);
  expect(nodes.length).toBeGreaterThan(0);
  let n = 0;
  for (const o of nodes) {
    expect(o.rot ?? 0).toBe(0);
    if (!o.mesh) continue;
    for (const g of o.mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) {
      const l = arcLocal(arc, [g.pos[i] + o.loc![0], g.pos[i + 1] + o.loc![1]]);
      expect(Math.abs(l.v)).toBeLessThanOrEqual(0.15 + 0.06);   // half the thickness, the façade and a sill's lip
      n++;
    }
  }
  expect(n).toBeGreaterThan(100);
  const bim = Object.values((r.building as any).floors).flatMap((b: any) => b.walls ?? []).find((w: any) => w.src === apse.src && w.kind === 'wall');
  expect(bim.arc?.bulge).toBe(-3.5);
  const tw = ((r.twin as any).walls.ground as any[]).find((w) => w.src === apse.src && !w.skin);
  expect(tw.arc.bulge).toBe(-3.5);
  expect(tw.ops.length).toBe(2);
});

test('plan, drawing and DXF draw a curved wall as an arc', async () => {
  const { wallParts } = await import('../src/geom/plan-walls.ts');
  const { drawingSvg } = await import('../src/export/drawing.ts');
  const { drawingDxf: dxfOf } = await import('../src/export/dxf.ts');
  const h = load(), f = h.floors[0], apse = f.walls.find((w) => w.src === 'ground.walls[5]')!;
  const svg = wallParts(apse, f);
  expect(svg).toContain('plan-arc-wall');
  // every corner of the drawn outline lies on the wall's band
  const nums = [...svg.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as P2);
  expect(nums.length).toBeGreaterThan(20);
  for (const p of nums) expect(Math.abs(arcLocal(apse.arc!, p).v)).toBeLessThanOrEqual(0.15 + 1e-3);
  const d = drawingSvg(h, {}).svg;
  expect(d).toContain('plan-arc-wall');
  const dxf = dxfOf(h, {}).dxf.split('\n');
  const bulges = dxf.filter((_, i) => dxf[i - 1] === '42').map(Number);
  expect(bulges.length).toBeGreaterThan(10);
  // the apse's solid pieces turn the way it does (clockwise: negative bulges) at the quarter of a sweep's angle
  expect(bulges.some((b) => b < 0)).toBe(true);
});

test('clearance: the wall is where its arc is: clear inside the bulge, in the wall on it', async () => {
  const { floorScene, wallIntrusions } = await import('../src/geom/clearance.ts');
  const { rotatedRect } = await import('../src/geom/clearance.ts');
  const f = load().floors[0], sc = floorScene(f);
  const apse = sc.pieces.filter((p) => p.wall.index === 5);
  expect(apse.length).toBeGreaterThan(10);
  // a sofa well inside the round end (west of the chord at x = 0) is clear; a box on the arc is in it
  expect(wallIntrusions(rotatedRect([-2.6, 3.5], 0.9, 2.0, 0), sc.pieces)).toEqual([]);
  expect(wallIntrusions(rotatedRect([5.5, -0.5], 0.7, 0.7, 0), sc.pieces)).toEqual([]);
  const hit = wallIntrusions(rotatedRect([-3.45, 3.5], 0.4, 0.4, 0), sc.pieces);
  expect(hit.map((h) => h.wall.index)).toEqual([5]);
  // and nothing stands in a wall along the old chord
  expect(wallIntrusions(rotatedRect([0, 3.5], 0.4, 0.4, 0), sc.pieces)).toEqual([]);
});

test('an opening placed by a point lands on the arc', async () => {
  const { positionAlong, pointAt, wallFrame } = await import('../src/geom/openings.ts');
  const f = load().floors[0], w = f.walls[5], fr = wallFrame(w, 5);
  expect(fr.length).toBeCloseTo(w.arc!.length);
  const p = pointAt(fr, 4);
  const back = positionAlong(fr, [p[0] + 0.05, p[1]]);
  expect(back.offset).toBeCloseTo(4, 1);
  expect(back.inside).toBe(true);
  expect(back.distance).toBeLessThan(0.06);
});

test('edit ops: wall.set takes bulge or a point it passes through, wall.split cuts an arc into two arcs, wall.move keeps it', async () => {
  const { stageCommands } = await import('../src/app/commands.ts');
  const base = 'house: T\nsite: {ground: false}\nfloors:\n  - id: g\n    z: 0\n    walls:\n      - {id: c, from: [0, 0], to: [4, 0], openings: [{type: window, offset: 2.8, width: 0.8}]}\n';
  const run = (text: string, ...c: unknown[]) => stageCommands(text, c as never[]).document;
  // through the top of a half circle
  let d = run(base, { op: 'wall.set', wall: 'c', through: [2, 2] });
  expect(d.raw().floors[0].walls[0].bulge).toBe(2);
  expect(d.raw().floors[0].walls[0].through).toBeUndefined();
  d = run(base, { op: 'wall.set', wall: 'c', through: [1, -Math.sqrt(3)] });   // a shallower arc to the right, through a point below
  const b = d.raw().floors[0].walls[0].bulge;
  const arc = arcOf([0, 0], [4, 0], b);
  expect(Math.hypot(1 - arc.centre[0], -Math.sqrt(3) - arc.centre[1])).toBeCloseTo(arc.radius, 2);
  expect(() => run(base, { op: 'wall.set', wall: 'c', bulge: 3 })).toThrow(/more than half/);
  expect(run(run(base, { op: 'wall.set', wall: 'c', bulge: 1 }).toString(), { op: 'wall.set', wall: 'c', bulge: 0 }).raw().floors[0].walls[0].bulge).toBeUndefined();
  // split a half circle at a third of its arc: two arcs on the same circle, the window on the second
  const half = run(base, { op: 'wall.set', wall: 'c', bulge: 2 }).toString();
  const s = run(half, { op: 'wall.split', wall: 'c', at: Math.PI * 2 / 3 });
  const [w0, w1] = s.raw().floors[0].walls;
  expect(w0.to[0]).toBeCloseTo(2 - 2 * Math.cos(Math.PI / 3), 2);
  expect(w0.to[1]).toBeCloseTo(2 * Math.sin(Math.PI / 3), 2);
  expect(w0.bulge).toBeCloseTo(2 * (1 - Math.cos(Math.PI / 6)), 2);
  expect(w1.bulge).toBeCloseTo(2 * (1 - Math.cos(Math.PI / 3)), 2);
  expect(w1.openings[0].offset).toBeCloseTo(2.8 - Math.PI * 2 / 3, 2);
  const h = loadHouse(s.toString()).house.floors[0];
  for (const w of h.walls) { expect(w.arc!.centre[0]).toBeCloseTo(2, 2); expect(w.arc!.radius).toBeCloseTo(2, 2); }
  // moved, it keeps its curve
  const m = run(half, { op: 'wall.move', wall: 'c', by: [1, 1] }).raw().floors[0].walls[0];
  expect(m.bulge).toBe(2);
  expect(m.from).toEqual([1, 1]);
});

describe('rooms by part of a curve (#542)', () => {
  const load = (walls: string, rooms: string) => loadHouse(`house: T
defaults: {outer_wall: 0.3, wall: 0.12}
floors:
  - id: g
    z: 0
    height: 2.6
    walls:
      - {id: s, from: [0, 0], to: [8, 0], bulge: -1.6, outer: true}
      - {id: e, from: [8, 0], to: [8, 5], outer: true}
      - {id: n, from: [8, 5], to: [0, 5], outer: true}
      - {id: w, from: [0, 5], to: [0, 0], outer: true}
${walls}    rooms:
${rooms}`).house.floors[0].rooms;
  const area = (p: number[][]) => Math.abs(p.reduce((s, a, k) => { const b = p[(k + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
  const R = (16 + 1.6 ** 2) / 3.2, half = Math.asin(4 / R), segment = R * R * (half - Math.sin(half) * Math.cos(half));

  test('a wall that ends on the curve divides it: each side takes its part, whichever way it is drawn', () => {
    const rooms = load('      - {id: a, from: [2, 5], to: [2, -1.236]}\n', `      - {key: one, name: One, rects: [[0, 0, 2, 5]]}
      - {key: two, name: Two, points: [[8, 0], [2, 0], [2, 5], [8, 5]]}
`);
    expect(rooms.every((r) => r.arcs)).toBe(true);
    expect(area(rooms[0].points!) + area(rooms[1].points!)).toBeCloseTo(40 + segment, 1);
    const corner = (r: { points?: number[][] }) => Math.min(...r.points!.filter(([x]) => Math.abs(x - 2) < 1e-6).map(([, y]) => y));
    expect(corner(rooms[0])).toBeCloseTo(-1.2443, 3);
    expect(corner(rooms[1])).toBeCloseTo(-1.2443, 3);
  });

  test('a slanting side goes on in its own direction', () => {
    const [one] = load('      - {id: a, from: [3, 5], to: [2, 0]}\n', '      - {key: one, name: One, points: [[0, 0], [2, 0], [3, 5], [0, 5]]}\n');
    const low = one.points!.filter(([, y]) => y < -0.01).sort((a, b) => b[0] - a[0])[0];
    expect((low[0] - 2) * 5).toBeCloseTo(low[1] * 1, 2);          // still on the line through (2, 0) and (3, 5)
  });

  test('a wall across the bay keeps the room straight', () => {
    const [one] = load('      - {id: across, from: [0, 0], to: [8, 0]}\n', '      - {key: one, name: One, rects: [[0, 0, 8, 5]]}\n');
    expect(one.arcs).toBeUndefined();
  });
});

test('a drawing writes each curve\'s radius once, without the dimensions not at all (#542)', () => {
  const house = loadHouse(readFileSync(join(import.meta.dir, 'fixtures/arc/house.yaml'), 'utf8'), {}).house;
  const radii = (svg: string) => [...svg.matchAll(/<text[^>]*data-radius="[^"]*"[^>]*>([^<]*)</g)].map((m) => m[1]).sort();
  expect(radii(drawingSvg(house, { floor: 'ground' }).svg)).toEqual(['R 1100', 'R 1573', 'R 3500']);
  expect(radii(drawingSvg(house, { floor: 'ground', layers: ['rooms', 'walls', 'openings'] }).svg)).toEqual([]);
});
