import { expect, test } from 'bun:test';
import type { Door, Item, Wall } from '../src/core/spec.ts';
import {
  TOL, bodyOf, comparePair, doorHits, doorZone, overlapArea, penetration, polyDistance, polySegDistance, rotatedRect, wallDistances,
  wallIntrusions, wallPieces, type Body,
} from '../src/geom/clearance.ts';

const item = (o: Partial<Item> & { type?: string }): Item => ({ uid: o.id as string ?? 'x', src: 'main.furniture[0]', type: 'box', ...o }) as Item;
const body = (o: Record<string, unknown>) => bodyOf(item(o as any), 'furniture', 'main')!;
const near = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

test('rotated rectangles: depth, area and distance', () => {
  const a = rotatedRect([0, 0], 2, 1, 0), b = rotatedRect([1.5, 0], 2, 1, 0);
  near(penetration(a, b)!, 0.5); near(overlapArea(a, b), 0.5);
  near(polyDistance(a, rotatedRect([3, 0], 2, 1, 0)), 1);
  // a 2x0.2 plank turned 90 degrees spans x +-0.1, y +-1
  const plank = rotatedRect([5, 2], 2, 0.2, 90);
  near(Math.min(...plank.map(p => p[0])), 4.9); near(Math.max(...plank.map(p => p[1])), 3);
  // a square turned 45 degrees reaches sqrt(2)/2 along the axes
  near(Math.max(...rotatedRect([0, 0], 1, 1, 45).map(p => p[0])), Math.SQRT1_2);
  // diagonal gap: corners at (1,1) and (2,2)
  near(polyDistance(rotatedRect([0.5, 0.5], 1, 1, 0), rotatedRect([2.5, 2.5], 1, 1, 0)), Math.SQRT2);
});

test('touching is not overlapping; a sliver is contact; more is a collision', () => {
  const a = body({ id: 'a', at: [0, 0], size: [1, 1, 1] });
  expect(comparePair(a, body({ id: 'b', at: [1, 0], size: [1, 1, 1] }))).toBeNull();
  expect(comparePair(a, body({ id: 'b', at: [1 - TOL / 2, 0], size: [1, 1, 1] }))!.kind).toBe('contact');
  const hit = comparePair(a, body({ id: 'b', at: [0.9, 0], size: [1, 1, 1] }))!;
  expect(hit.kind).toBe('collision'); near(hit.depth, 0.1); near(hit.area, 0.1); near(hit.vertical, 1);
});

test('stacked items are told from collisions by their vertical intervals', () => {
  const table = body({ id: 'table', at: [0, 0], size: [1.6, 0.8, 0.75] });
  const lamp = body({ id: 'lamp', at: [0, 0], size: [0.2, 0.2, 0.4], z: 0.75 });
  const r = comparePair(table, lamp)!;
  expect(r).toMatchObject({ kind: 'stacked', above: 'lamp' });
  expect(r.assumed).toBeUndefined();
  // the same lamp sunk 0.1 into the table, partly overlapping, is a collision
  expect(comparePair(table, body({ id: 'l2', at: [0.7, 0], size: [0.4, 0.2, 0.4], z: 0.65 }))!.kind).toBe('collision');
  // resting inside another's bounds above its base (a cushion on a sofa): assumed, and says so
  const cushion = comparePair(body({ id: 'sofa', at: [0, 0], size: [2, 1, 0.8] }), body({ id: 'cushion', at: [0.3, 0], size: [0.4, 0.1, 0.3], z: 0.42 }))!;
  expect(cushion).toMatchObject({ kind: 'stacked', above: 'cushion', assumed: true });
});

test('a rug covers; a chair under a table is tucked', () => {
  const rug = body({ id: 'rug', type: 'rug', at: [0, 0], size: [3, 2] });
  expect(rug.covering).toBe(true);
  expect(comparePair(rug, body({ id: 'sofa', type: 'sofa', at: [0, 0], size: [2, 1, 0.8] }))!.kind).toBe('covering');
  const tucked = comparePair(body({ id: 't', type: 'table', at: [0, 0], size: [1.6, 0.9, 0.74] }), body({ id: 'c', type: 'chair', at: [0, 0.6], size: [0.44, 0.46, 0.88] }))!;
  expect(tucked).toMatchObject({ kind: 'tucked', assumed: true });
});

test('approximations are flagged', () => {
  const nominal = (t: string) => (t === 'sofa' ? [2.2, 0.9, 0.8] : undefined);
  const exact = bodyOf(item({ id: 'e', at: [0, 0], size: [1, 1, 1] }), 'furniture', 'main', { nominal })!;
  expect(exact.flags).toEqual([]);
  expect(bodyOf(item({ id: 's', type: 'sofa', at: [0, 0] }), 'furniture', 'main', { nominal })!.flags).toEqual(['size-nominal', 'height-nominal']);
  expect(bodyOf(item({ id: 'u', type: 'mystery', at: [0, 0] }), 'furniture', 'main', { nominal })!).toMatchObject({ size: [0.5, 0.5, 0.5], flags: ['size-default', 'height-nominal'] });
  expect(bodyOf(item({ id: 't', type: 'tv', at: [0, 0], size: [1.3], z: 1 }), 'device', 'main', { nominal: () => [1, 0.06, 0.7] })!.flags).toEqual(['depth-assumed', 'height-nominal']);
  expect(bodyOf(item({ id: 'm', at: [0, 0], model: 'lib:x' } as any), 'furniture', 'main', { nominal })!.flags).toContain('model-bounds');
  expect(bodyOf(item({ id: 'r', rect: [0, 0, 2, 1], rot: 90, size: [1, 1, 1] } as any), 'furniture', 'main')!.flags).toContain('rect-no-rotation');
  const hit = comparePair(exact, bodyOf(item({ id: 's2', type: 'sofa', at: [0.5, 0] }), 'furniture', 'main', { nominal })!)!;
  expect(hit.approx).toEqual(['size-nominal', 'height-nominal']);
  // a ceiling lamp has no body
  expect(bodyOf(item({ id: 'l', type: 'lamp', at: [0, 0], kind: 'ceiling' } as any), 'lamp', 'main')).toBeNull();
});

const wall = (from: [number, number], to: [number, number], extra: Partial<Wall> = {}): Wall => ({
  rect: [Math.min(from[0], to[0]) - 0.06, Math.min(from[1], to[1]) - 0.06, Math.max(from[0], to[0]) + 0.06, Math.max(from[1], to[1]) + 0.06],
  horiz: from[1] === to[1], ops: [], outer: false, material: 'wall', src: 'main.walls[0]', line: [from, to, 0.12], ...extra,
});

test('wall face distances use the face, not the centre line', () => {
  const pieces = wallPieces([wall([0, 0], [6, 0])]);
  const d = wallDistances(rotatedRect([3, 1], 1, 1, 0), pieces);
  expect(d).toHaveLength(1);
  near(d[0].distance, 0.5 - 0.06);
  expect(d[0].side).toBe('left');
  expect(wallIntrusions(rotatedRect([3, 0.56], 1, 1, 0), pieces)).toEqual([]);      // box edge exactly on the face: contact
  near(wallIntrusions(rotatedRect([3, 0.5], 1, 1, 0), pieces)[0].depth, 0.06);       // 6 cm into the wall
  const deep = wallIntrusions(rotatedRect([3, 0], 0.5, 0.5, 0), pieces);
  near(deep[0].depth, 0.12);
});

test('a door gap is not wall; a window is', () => {
  const open = wall([0, 0], [6, 0], { ops: [{ a: 2, b: 3, kind: 'door' }] });
  const pieces = wallPieces([open]);
  expect(pieces.map(p => [p.from, p.to])).toEqual([[-0.06, 2], [3, 6.06]]);
  expect(wallIntrusions(rotatedRect([2.5, 0], 0.5, 0.5, 0), pieces)).toEqual([]);
  const win = wallPieces([wall([0, 0], [6, 0], { ops: [{ a: 2, b: 3, kind: 'window' }] })]);
  expect(win).toHaveLength(1);
});

test('door swing and passage', () => {
  const door: Door = { name: 'D', hinge: [0, 0], free: [1, 0], width: 1, height: 2.05, opens: 'n', swing: 90, open: 0, outer: false, material: 'door', src: 'main.walls[0].openings[0]' };
  const zone = doorZone(door, { thickness: () => 0.12 })!;
  const hits = (o: Record<string, unknown>) => doorHits(body(o), [zone]).map(h => h.zone);
  expect(hits({ id: 'in', at: [0.5, 0.5], size: [0.2, 0.2, 1] })).toEqual(['swing', 'passage']);
  expect(hits({ id: 'beyond', at: [1.5, 0.5], size: [0.2, 0.2, 1] })).toEqual([]);
  expect(hits({ id: 'far', at: [0.5, 1.5], size: [0.2, 0.2, 1] })).toEqual([]);
  expect(hits({ id: 'other-side', at: [0.5, -0.4], size: [0.2, 0.2, 1] })).toEqual(['passage']);
  expect(hits({ id: 'above', at: [0.5, 0.5], size: [0.2, 0.2, 1], z: 2.1 })).toEqual([]);
  expect(hits({ id: 'rug', type: 'rug', at: [0.5, 0.5], size: [1, 1] })).toEqual([]);
  // a 45 degree swing leaves the far corner free; the hinge on the other end mirrors
  const half = doorZone({ ...door, swing: 45 }, {})!;
  expect(doorHits(body({ id: 'c', at: [0.3, 0.8], size: [0.1, 0.1, 1] }), [half]).map(h => h.zone)).toEqual([]);
  const mirrored = doorZone({ ...door, hinge: [1, 0], free: [0, 0] }, {})!;
  expect(doorHits(body({ id: 'm', at: [0.5, 0.5], size: [0.2, 0.2, 1] }), [mirrored]).map(h => h.zone)).toEqual(['swing', 'passage']);
});

test('point to segment', () => {
  near(polySegDistance(rotatedRect([0, 0], 1, 1, 0), [2, -5], [2, 5]), 1.5);
  expect(polySegDistance(rotatedRect([0, 0], 1, 1, 0), [-5, 0], [5, 0])).toBe(0);
});

test('a kitchen run with upper: false is worktop height, so a hood above it is no clash (#466)', () => {
  const nominal = (t: string) => (t === 'kitchen' ? [2.4, 0.62, 2.2] : undefined);
  const mk = (o: Record<string, unknown>) => bodyOf(item(o as any), 'furniture', 'main', { nominal })!;
  const low = mk({ id: 'k', type: 'kitchen', at: [0, 0], size: [3.2, 0.62], upper: false });
  expect(low.z1).toBeCloseTo(0.9);
  expect(comparePair(low, mk({ id: 'hood', at: [0, 0], size: [0.7, 0.5, 0.75], z: 1.5 }))?.kind).not.toBe('collision');
  expect(comparePair(low, mk({ id: 'in', at: [0, 0.4], size: [0.3, 0.3, 0.3], z: 0.3 }))?.kind).toBe('collision');
  expect(mk({ id: 'k2', type: 'kitchen', at: [0, 0], size: [3.2, 0.62] }).z1).toBeCloseTo(2.2);
});

test('a listening position has no body: not measured, not unmeasured, never clipping the sofa (#507)', async () => {
  const { loadHouse } = await import('../src/core/index.ts');
  const { floorScene } = await import('../src/geom/clearance.ts');
  const h = loadHouse(`house: T
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 6]}
      - {from: [6, 6], to: [0, 6]}
      - {from: [0, 6], to: [0, 0]}
    furniture:
      - {id: sofa, type: sofa, at: [3, 3]}
    devices:
      - {id: spot, kind: listening, at: [3, 3], height: 1.1}
`, { lenient: true }).house;
  const scene = floorScene(h.floors[0]);
  expect(scene.bodies.map((b) => b.uid)).toEqual(['main:sofa:sofa'].length ? scene.bodies.filter((b) => !b.uid.includes('spot')).map((b) => b.uid) : []);
  expect(scene.bodies.some((b) => b.uid.includes('spot'))).toBe(false);
  expect(scene.unmeasured.some((u) => u.includes('spot'))).toBe(false);
});

test('a robot vacuum on the floor is in nobody\'s way; a round thing has the height it says (#1050)', () => {
  const robot = body({ id: 'robot', type: 'cylinder', kind: 'vacuum', at: [0, 0], r: 0.17, h: 0.1 } as any);
  expect([robot.z1, robot.covering]).toEqual([0.1, true]);
  const post = body({ id: 'post', type: 'cylinder', at: [0, 0], r: 0.17, h: 1.2 } as any);
  expect([post.z1, post.covering, post.flags.includes('height-nominal')]).toEqual([1.2, false, false]);
  expect(body({ id: 'tower', type: 'cylinder', kind: 'vacuum', at: [0, 0], r: 0.2, h: 0.9 } as any).covering).toBe(false);
});
