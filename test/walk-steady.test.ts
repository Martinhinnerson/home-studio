// What stays put while one walks (#993, #992): the ground seen from a walk-out floor, the sun's shadows, and a retaining
// wall's top against the grass it holds.
import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { groundInside } from '../src/viewer/ground-inside.ts';
import { SHADOW_STEP, onShadowGrid } from '../src/viewer/steady-shadow.ts';
import { hitsAt, triangles } from './model-helpers.ts';

/** A flat ground 40 m wide at y = `at`, with or without a hole x, z -5 to 5. */
function plate(at: number, hole: boolean): THREE.Mesh {
  const s = new THREE.Shape([[-20, -20], [20, -20], [20, 20], [-20, 20]].map(([x, y]) => new THREE.Vector2(x, y)));
  if (hole) s.holes.push(new THREE.Path([[-5, -5], [-5, 5], [5, 5], [5, -5]].map(([x, y]) => new THREE.Vector2(x, y))));
  const m = new THREE.Mesh(new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2));
  m.position.y = at;
  m.updateMatrixWorld(true);
  m.raycast = () => {};                                 // as the land past the plot has it
  return m;
}

describe('the ground and the floor one walks on (#993)', () => {
  const rooms = [{ x: -3, z: 2 }, { x: 3, z: -2 }];
  test('a ground with a hole for the house is not in its rooms, one right under the house is', () => {
    expect(groundInside([plate(-0.5, true)], rooms, -2.65, -0.4)).toBe(false);
    expect(groundInside([plate(-0.5, false)], rooms, -2.65, -0.4)).toBe(true);
  });
  test('ground under the floor or over its ceiling is not in the rooms', () => {
    expect(groundInside([plate(-3, false)], rooms, -2.65, -0.4)).toBe(false);
    expect(groundInside([plate(0, false)], rooms, -2.65, -0.4)).toBe(false);
  });
});

describe('the sun\'s shadow map while walking (#992)', () => {
  const PX = 32 / 2048, step = PX * SHADOW_STEP;
  /** Where a spot falls in the map drawn round `target`, in its pixels: as three.js sets the light's camera. */
  const inMap = (spot: THREE.Vector3, target: THREE.Vector3, dir: THREE.Vector3) => {
    const cam = new THREE.OrthographicCamera(-16, 16, 16, -16, 1, 80);
    cam.position.copy(target).addScaledVector(dir, 40);
    cam.lookAt(target);
    cam.updateMatrixWorld(true);
    const p = spot.clone().applyMatrix4(cam.matrixWorldInverse);
    return [p.x / PX, p.y / PX];
  };
  const off = (v: number) => Math.abs(v - Math.round(v));
  for (const [name, dir] of Object.entries({ morning: [0.8, 0.26, 0.3], noon: [0.1, 0.9, 0.42], overhead: [0, 1, 0], evening: [-0.7, 0.3, -0.6] })) {
    const d = new THREE.Vector3(...(dir as [number, number, number])).normalize(), wall = new THREE.Vector3(3.217, 1.4, -2.339);
    test(`every step moves the map by whole pixels: ${name}`, () => {
      const at = (k: number) => new THREE.Vector3(6 + k * 0.0433, 0.25 + Math.sin(k) * 0.02, 3 - k * 0.0217);
      const first = inMap(wall, onShadowGrid(at(0), d, step, new THREE.Vector3()), d);
      let maps = new Set<string>(), crawled = 0;
      for (let k = 0; k < 60; k++) {
        const t = onShadowGrid(at(k), d, step, new THREE.Vector3()), now = inMap(wall, t, d), loose = inMap(wall, at(k), d);
        expect(off(now[0]! - first[0]!)).toBeLessThan(1e-3);
        expect(off(now[1]! - first[1]!)).toBeLessThan(1e-3);
        expect(t.distanceTo(at(k))).toBeLessThan(step);        // still round the walker
        crawled = Math.max(crawled, off(loose[0]! - first[0]!));
        maps.add(t.toArray().map((x) => x.toFixed(4)).join());
      }
      expect(crawled).toBeGreaterThan(0.2);                     // unsteadied it did crawl
      expect(maps.size).toBeLessThan(40);                       // and many steps need no new map
    });
  }
});

const WALL = (extra: string) => `house: Held bank
site:
  grade: 0
  plot: [-10, -10, 10, 10]
  terrain: {corners: [0, 0, 1, 1], step: 0.5}
  features:
    - {id: bank, type: wall, points: [[-4, 0], [4, 0]], thickness: 0.3, material: stone, retain: {${extra}}}
floors:
  - id: g
    z: 0
    height: 2.5
    walls: [{from: [6, 6], to: [9, 6], outer: true}, {from: [9, 6], to: [9, 9], outer: true}, {from: [9, 9], to: [6, 9], outer: true}, {from: [6, 9], to: [6, 6], outer: true}]
`;

describe('a retaining wall\'s top (#992)', () => {
  const nodes = async (text: string) => {
    const r = await build(loadHouse(text, {}).house, { readFile: async () => { throw Error('no models'); }, now: new Date(0) }), all: SceneNode[] = [];
    const walk = (n: SceneNode) => { all.push(n); n.children?.forEach(walk); };
    r.nodes.forEach(walk);
    return all;
  };
  for (const [name, retain] of Object.entries({
    even: 'upper: 0.8, lower: 0.1',
    'dying out at one end, the same height at both ends of its range': 'upper: 0.1, lower: 0.1, stations: [{at: 0, upper: 0.1, lower: 0.07}, {at: 8, upper: 0.8, lower: 0.1}]',
  })) test(`stands clear of the grass it holds and of its own coping: ${name}`, async () => {
    const all = await nodes(WALL(retain)), ground = all.find((n) => n.name === 'Ground')!;
    const wall = all.filter((n) => triangles(n).some((t) => t.material === 'concrete' && t.p.every((p) => Math.abs(p[1]) < 0.2 && Math.abs(p[0]) < 4.2)));
    expect(wall.length).toBeGreaterThan(0);
    for (const x of [-3.13, -1.21, 0.37, 2.43, 3.71]) {
      const top = wall.flatMap((n) => hitsAt(n, x, 0.1)).sort((a, b) => b - a), grass = Math.max(...hitsAt(ground, x, 0.1));
      expect(top[0]! - grass).toBeGreaterThan(0.008);           // grass runs on to the wall's middle
      expect(top[0]! - grass).toBeLessThan(0.02);
      expect(top[0]! - top[1]!).toBeGreaterThan(0.02);          // the coping has a height of its own
    }
  });
});

// Two storeys: a stair up, doors at both levels, a facade, and a door beside a wall that ends in its own.
const HOUSE = `house: Two storeys
site: {grade: 0, plot: [-8, -8, 18, 16]}
floors:
  - id: g
    z: 0
    height: 2.5
    facade: brick
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, openings: [{type: window, offset: 1, width: 1.2, sill: 0.8}, {type: door, offset: 5, width: 1}]}
      - {from: [10, 0], to: [10, 8], outer: true}
      - {from: [10, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
      - {from: [6, 0], to: [6, 8], openings: [{type: door, offset: 4.56, width: 0.8}]}
      - {from: [0, 5.4], to: [6, 5.4]}
    rooms: [{key: a, name: A, rects: [[0, 0, 6, 8]]}, {key: b, name: B, rects: [[6, 0, 10, 8]]}]
    stairs: [{rect: [7, 2, 8, 6], up: n, steps: 15, material: oak, rise: 2.7}]
  - id: u
    z: 2.7
    height: 2.5
    facade: render
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, openings: [{type: door, offset: 3, width: 1}]}
      - {from: [10, 0], to: [10, 8], outer: true}
      - {from: [10, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
    rooms: [{key: c, name: C, rects: [[0, 0, 10, 8]]}]
`;

describe('surfaces that met in one plane inside the house (#992)', () => {
  const built = build(loadHouse(HOUSE, {}).house, { readFile: async () => { throw Error('no models'); }, now: new Date(0) });
  type Face = { name: string; material: string; p: [number, number, number][] };
  /** Every triangle on the site: a floor's node lifts what is in it. */
  const faces = async (): Promise<Face[]> => {
    const out: Face[] = [];
    const walk = (n: SceneNode, z: number) => { for (const t of triangles(n)) out.push({ name: n.name, material: t.material, p: t.p.map((q) => [q[0], q[1], q[2] + z]) }); for (const c of n.children ?? []) walk(c, z + (n.loc?.[2] ?? 0)); };
    (await built).nodes.forEach((n) => walk(n, 0));
    return out;
  };
  /** The faces lying in the plane `axis` = `at` over the point given by the other two coordinates. */
  const lying = (all: Face[], axis: 0 | 1 | 2, at: number, u: number, v: number) => {
    const [i, j] = [0, 1, 2].filter((k) => k !== axis) as [number, number];
    return all.filter((f) => f.p.every((q) => Math.abs(q[axis] - at) < 5e-4)).filter((f) => {
      const [a, b, c] = f.p as unknown as [number[], number[], number[]], s = (p: number[], q: number[]) => (q[i]! - p[i]!) * (v - p[j]!) - (q[j]! - p[j]!) * (u - p[i]!);
      const [x, y, z] = [s(a, b), s(b, c), s(c, a)];
      return (x >= 0 && y >= 0 && z >= 0) || (x <= 0 && y <= 0 && z <= 0);
    }).map((f) => f.material);
  };
  test('in a doorway upstairs the floor has its plane to itself', async () => {
    const at = new Set(lying(await faces(), 2, 2.7, 3.5, 0.07));
    expect(at.size).toBe(1);
    expect([...at][0]).not.toBe('wall');
  });
  test('the last tread stops under the floor it leads to, and keeps its height in the house\'s data', async () => {
    const all = await faces(), oak = all.filter((f) => /^Stairs/.test(f.name) && f.material === 'oak');
    expect(Math.max(...oak.flatMap((f) => f.p.map((q) => q[2])))).toBeCloseTo(2.698, 6);
    expect(((await built).building as any).floors.g.stairs[0].treads.at(-1).z).toBe(2.7);
  });
  test('beside a window and a door outside, the facade\'s cut edge has its plane to itself', async () => {
    const all = await faces();
    // the window from x 1 to 2.2, the door from 5 to 6: 0.156 is inside the boards the facade covers (12 mm deep)
    for (const [x, z] of [[1, 1], [2.2, 1], [5, 1], [6, 1]] as const) expect(lying(all, 0, x, -0.156, z)).not.toContain('trim');
    expect(lying(all, 2, 2.1, 1.6, -0.156)).not.toContain('trim');
  });
  test('a door lining stands clear of the wall that ends beside it', async () => {
    // the door in x = 6 ends at y 5.36, its 2 cm lining at 5.34: the face of the wall along y 5.4
    expect(lying(await faces(), 1, 5.34, 5.97, 1)).not.toContain('trim');
    expect(lying(await faces(), 1, 5.338, 5.97, 1)).toContain('trim');
  });
});
