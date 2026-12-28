// The ground round a basement (#523): its floor view (cut walls, the ground round them) shows no sky between the
// walls and the ground's hole. Soil faces run from the ground down to the basement along its outside; where the
// ground floor reaches past the basement, the ground goes on under it.

import { describe, expect, test } from 'bun:test';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { hitsAt, triangles } from './model-helpers.ts';

const HOUSE = `house: Basement
site: {plot: [-8, -8, 22, 16]}
floors:
  - id: basement
    z: -1.8
    height: 2.4
    walls:
      - {from: [0, 0], to: [10, 0], outer: true}
      - {from: [10, 0], to: [10, 8], outer: true}
      - {from: [10, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
    rooms:
      - {key: store, name: Store, rects: [[0, 0, 10, 8]]}
  - id: ground
    z: 0.6
    height: 2.5
    walls:
      - {from: [0, 0], to: [14, 0], outer: true}
      - {from: [14, 0], to: [14, 8], outer: true}
      - {from: [14, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 10, 8]]}
      - {key: garage, name: Garage, rects: [[10, 0, 14, 8]]}
`;

/** The ground plate and the earth (its own object, shown wherever the ground is). */
async function ground(text: string): Promise<SceneNode[]> {
  const n = await nodes(text);
  const earth = n.find((q) => q.name === 'Earth');
  if (earth) expect(earth.extras?.role).toBe('ground');
  return [n.find((q) => q.name === 'Ground')!, ...(earth ? [earth] : [])];
}
const tris = (ns: SceneNode[]) => ns.flatMap(triangles);
const hits = (ns: SceneNode[], x: number, y: number) => ns.flatMap((n) => hitsAt(n, x, y));

async function nodes(text: string): Promise<SceneNode[]> {
  const r = await build(normalize(HouseDocument.parse(text).raw()), { readFile: async () => { throw Error('no models'); }, now: new Date(0) });
  const all: SceneNode[] = [];
  const walk = (n: SceneNode) => { all.push(n); n.children?.forEach(walk); };
  r.nodes.forEach(walk);
  return all;
}

describe('the ground round a basement (#523)', () => {
  test('soil from the ground down to the basement floor all round its outside, facing the house', async () => {
    const soil = tris(await ground(HOUSE)).filter((t) => t.material === 'soil');
    const outer = 0.15 + 0.01;                                 // half an outer wall's thickness and the hair outside it
    const zs = soil.flatMap((t) => t.p.map((p) => p[2]));
    expect(Math.min(...zs)).toBeCloseTo(-1.85, 3);
    expect(Math.max(...zs)).toBeCloseTo(0, 3);                 // up to the grade
    // every side of the basement has its face, just outside the walls
    const near = (x: number | null, y: number | null) => soil.filter((t) => t.p.every((p) => (x === null || Math.abs(p[0] - x) < 0.02) && (y === null || Math.abs(p[1] - y) < 0.02)));
    for (const [x, y] of [[null, -outer], [null, 8 + outer], [-outer, null], [10 + outer, null]] as const) expect(near(x, y).length).toBeGreaterThan(0);
    // the face on the south side faces north, into the hole
    const [a, b, c] = near(null, -outer)[0].p;
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    expect(ny).toBeGreaterThan(0);
  });

  test('where the ground floor reaches past the basement, the ground goes on just under its slab', async () => {
    const g = await ground(HOUSE);
    expect(hits(g, 12, 4).map((z) => Math.round(z * 100) / 100)).toEqual([-0.06]);                  // 6 cm under the grade
    expect(hits(g, 5, 4)).toEqual([]);                       // over the basement: open
  });

  test('a room corner drawn twice, or a hair apart, gives no corners that are not numbers (#825)', async () => {
    const plain = tris(await ground(HOUSE)).filter((t) => t.material === 'soil');
    for (const last of ['[0, 8], [0, 8]', '[0, 8], [0, 0]', '[0, 8], [0.0000000001, 8]']) {
      const all = tris(await ground(HOUSE.replace('{key: store, name: Store, rects: [[0, 0, 10, 8]]}',
        `{key: store, name: Store, points: [[0, 0], [10, 0], [10, 8], ${last}]}`)));
      expect(all.flatMap((t) => t.p.flat()).filter((v) => !Number.isFinite(v))).toEqual([]);
      expect(all.filter((t) => t.material === 'soil')).toHaveLength(plain.length);
    }
  });

  test('a ramp down to an open garage: no soil across its opening, none missing beside it, no lawn over the ramp', async () => {
    // the west side is open for 3 m; the ramp's end meets the basement floor there
    const open = HOUSE.replace('{from: [0, 8], to: [0, 0], outer: true}', '{from: [0, 8], to: [0, 5.5], outer: true}\n      - {from: [0, 2.5], to: [0, 0], outer: true}')
      .replace('site: {plot: [-8, -8, 22, 16]}', 'site: {plot: [-12, -8, 22, 16], ramps: [{name: Down, points: [[-9, 4], [0, 4]], levels: [0, -1.8], width: 3}]}');
    const g = await ground(open);
    const west = (y0: number, y1: number) => tris(g).filter((t) => t.material === 'soil' && t.p.every((p) => Math.abs(p[0]) < 0.2 && p[1] > y0 && p[1] < y1));
    const high = (ts: ReturnType<typeof tris>) => Math.max(-9, ...ts.flatMap((t) => t.p.map((p) => p[2])));
    expect(high(west(2.4, 5.6))).toBeLessThan(-1.7);         // nothing stands in the opening
    expect(high(west(-0.3, 2.6))).toBeCloseTo(0, 3);         // the earth beside it reaches the grade
    expect(high(west(5.4, 8.3))).toBeCloseTo(0, 3);
    expect(hits(g, -0.05, 4)).toEqual([]);
  });

  test('a ground floor reaching out over the ramp hangs no lawn over it', async () => {
    const g = await ground(HOUSE.replace('site: {plot: [-8, -8, 22, 16]}', 'site: {plot: [-8, -8, 30, 16], ramps: [{name: Down, points: [[24, 4], [10.2, 4]], levels: [0, -1.8], width: 3}]}'));
    expect(hits(g, 12, 4)).toEqual([]);
    expect(hits(g, 12, 7).length).toBe(1);                   // beside the ramp the ground goes on as before
  });

  test('on terrain too', async () => {
    const soil = tris(await ground(HOUSE.replace('site: {plot: [-8, -8, 22, 16]}', 'site: {plot: [-8, -8, 22, 16], terrain: {}}'))).filter((t) => t.material === 'soil');
    expect(soil.length).toBeGreaterThan(0);
    expect(Math.max(...soil.flatMap((t) => t.p.map((p) => p[2])))).toBeCloseTo(0, 2);
  });

  test('a house without a floor below the ground floor gets no soil', async () => {
    const flat = HOUSE.replace(/  - id: basement[\s\S]*?(?=  - id: ground)/, '');
    expect(tris(await ground(flat)).some((t) => t.material === 'soil')).toBe(false);
  });

  test('an enclosed basement space with no room gets no ground cap (#538)', async () => {
    const shaft = HOUSE.replace('rects: [[0, 0, 10, 8]]}\n  - id: ground', 'rects: [[0, 0, 6, 8]]}\n  - id: ground').replace('    rooms:\n      - {key: store',
      '      - {from: [6, 0], to: [6, 8]}\n    rooms:\n      - {key: store');
    const g = await ground(shaft);
    expect(hits(g, 8, 4)).toEqual([]);                       // the unroomed part of the basement: open, no lid of grass
    expect(hits(g, 12, 4).map((z) => Math.round(z * 100) / 100)).toEqual([-0.06]);
  });

  test('a space enclosed by walls not marked outer, past the ground floor, gets no cap either (#555)', async () => {
    const inner = HOUSE.replace(/(- id: basement[\s\S]*?)(?=  - id: ground)/, (b) => b.replace(/, outer: true/g, '').replace('rects: [[0, 0, 10, 8]]', 'rects: [[0, 0, 4, 8]]')
      .replace('    rooms:', '      - {from: [4, 0], to: [4, 8]}\n    rooms:')
      .replace('[10, 0], to: [10, 8]', '[10, 0], to: [10, 8]')).replace('[0, 0, 10, 8]]}\n      - {key: garage', '[0, 0, 4, 8]]}\n      - {key: garage');
    expect(hits(await ground(inner), 7, 4)).toEqual([]);
    expect(hits(await ground(inner.replace('plot: [-8, -8, 22, 16]', 'plot: [-8, -8, 22, 16], terrain: {}')), 7, 4)).toEqual([]);
  });
});
