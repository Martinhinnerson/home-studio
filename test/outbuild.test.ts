// Task #122: detached buildings (floors with `building`), canopies (roofs on posts) and ramps (site.ramps),
// through the command layer, the normalizer, the builder and the site plan.
import { expect, test, describe } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { build } from '../src/build.ts';
import { floorOptions } from '../src/geom/floor.ts';
import { topFloor } from '../src/geom/site.ts';
import { floorAbove } from '../src/core/ops/stair.ts';
import { postSpots } from '../src/core/outbuild.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const box = `house: Box
site: {grade: -0.5}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
  - id: upper
    z: 2.7
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
`;
const stage = (cmds: unknown[], text = box) => stageCommands(text, cmds as any);
const fails = (cmds: unknown[], re: RegExp, text = box) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
};
const garage = { op: 'building.add', building: 'Garage', rect: [-8, -6, -2, 0], height: 2.6, facade: 'garage_panel' };
const find = (nodes: SceneNode[], name: string): SceneNode | undefined => {
  for (const n of nodes) { if (n.name === name) return n; const c = find(n.children ?? [], name); if (c) return c; }
};
const noModels = { readFile: async () => { throw new Error('no models'); }, now: new Date(0) };

describe('building.add', () => {
  test('a floor of its own with outer walls round rect, on the garden, and a room', () => {
    const r = stage([garage]);
    const f = r.document.raw().floors[2];
    expect(f).toMatchObject({ id: 'garage', name: 'Garage', building: 'Garage', z: -0.5, height: 2.6, facade: 'garage_panel' });
    expect(f.walls).toHaveLength(4);
    expect(f.walls[0]).toEqual({ from: [-7.9, -5.9], to: [-2.1, -5.9], outer: true, thickness: 0.2 });
    expect(f.rooms[0]).toMatchObject({ name: 'Garage', rects: [[-7.8, -5.8, -2.2, -0.2]], floor: 'concrete' });
  });
  test('its walls, doors and roof go through the ordinary commands', () => {
    const r = stage([garage,
      { op: 'opening.add', wall: 'garage.walls[2]', kind: 'door', width: 2.4, centre: 2.9 },
      { op: 'roof.add', floor: 'garage', name: 'Garage roof', ridge: 'y', pitch: 15, overhang: 0.3 }]);
    const h = r.document.house();
    expect(h.site.roofs[0]).toMatchObject({ name: 'Garage roof', floor: 'garage' });
    expect(h.floors[2].doors).toHaveLength(1);
  });
  test('it stacks apart from the house', () => {
    const h = stage([garage]).document.house();
    expect(topFloor(h).id).toBe('upper');                      // a roof without a floor still goes on the house
    expect(h.site.footprint).toEqual([-0.125, -0.125, 8.125, 6.125]);
    expect(floorOptions(h, 0).skinTop).toBe(2.7);             // the house's façade still reaches the next floor up
    expect(floorOptions(h, 2)).toMatchObject({ isBase: true, skinTop: 2.6, plinth: true });
    expect(floorAbove(h, 2)).toBeUndefined();                  // nothing over the garage
    expect(floorAbove(h, 0)?.id).toBe('upper');
    expect(h.floors[2].facade).toBe('garage_panel');
  });
  test('rename, take a floor out, delete with its roofs', () => {
    let r = stage([garage, { op: 'roof.add', floor: 'garage', name: 'GR' }, { op: 'building.set', building: 'Garage', name: 'Shed' }]);
    expect(r.document.raw().floors[2]).toMatchObject({ building: 'Shed', name: 'Shed' });
    r = stage([{ op: 'building.delete', building: 'Shed' }], r.document.toString());
    expect(r.document.raw().floors).toHaveLength(2);
    expect(r.document.raw().site.roofs ?? []).toHaveLength(0);
    fails([{ op: 'building.delete', building: 'Nope' }], /no detached building 'Nope'/);
    fails([garage, garage], /already a building 'Garage'/);
    fails([{ ...garage, rect: [0, 0, 0.5, 4] }], /at least 1 m/);
  });
  test('a door sensor needs drop_refs to delete it', () => {
    const r = stage([garage, { op: 'opening.add', wall: 'garage.walls[2]', kind: 'door', width: 2.4, centre: 2.9, door: { entity: 'binary_sensor.garage_door' } }]);
    fails([{ op: 'building.delete', building: 'Garage' }], /drop_refs/, r.document.toString());
    expect(stage([{ op: 'building.delete', building: 'Garage', drop_refs: true }], r.document.toString()).document.raw().floors).toHaveLength(2);
  });
});

describe('canopy', () => {
  const porch = { op: 'canopy.add', name: 'Porch', floor: 'ground', type: 'shed', rect: [3, 6.125, 5.5, 7.5], low: 'n', against: 's', eave: 2.4, pitch: 15, overhang: 0.15 };
  test('canopy.add: a roof with posts under its free corners, standing on the garden', () => {
    const r = stage([porch]);
    const roof = r.document.raw().site.roofs[0];
    expect(roof).toMatchObject({ name: 'Porch', type: 'shed', against: 's', gutters: false, posts: true });
    const h = r.document.house();
    expect(h.site.roofs[0].posts).toEqual({ at: [[5.44, 7.44], [3.06, 7.44]], size: 0.12, material: 'white', base: -0.5 });
  });
  test('canopy.set: posts at points, size, material, foot; false takes them away', () => {
    let r = stage([porch, { op: 'canopy.set', roof: 'Porch', posts: [[3.2, 7.3], [5.3, 7.3]], post_size: 0.15, post_base: 0 }]);
    expect(r.document.raw().site.roofs[0].posts).toEqual({ at: [[3.2, 7.3], [5.3, 7.3]], size: 0.15, base: 0 });
    r = stage([{ op: 'canopy.set', roof: 'Porch', posts: false }], r.document.toString());
    expect(r.document.raw().site.roofs[0].posts).toBeUndefined();
    fails([porch, { op: 'canopy.set', roof: 'Porch', post_base: 3 }], /not under the eaves/);
    fails([{ ...porch, rect: undefined }], /give its rect/);
  });
  test('postSpots: the free corners, at most 3 m apart along a free side', () => {
    expect(postSpots([0, 0, 7, 4], [], 0.2)).toHaveLength(4 + 2 + 2 + 1 + 1);
    expect(postSpots([0, 0, 2, 1], ['s'], 0.2)).toEqual([[1.9, 0.9], [0.1, 0.9]]);
  });
  test('the builder puts the posts with the roofs', async () => {
    const h = stage([porch]).document.house();
    const r = await build(h, noModels);
    const posts = find(r.nodes, 'Porch posts')!;
    expect(posts.extras).toMatchObject({ role: 'roof', src: 'site.roofs[0].posts' });
    const b = posts.mesh!.bounds()!;
    expect(b.min[2]).toBeCloseTo(-0.5);
    expect(b.max[2]).toBeCloseTo(2.42);
  });
});

describe('ramp', () => {
  const ramp = { op: 'ramp.add', name: 'Drive ramp', points: [[-8, 2], [0, 2]], from: 0, to: -2, width: 2.5, wall_height: 0.3, as: 'r' };
  test('ramp.add: levels from the ends\' heights, walls, the slope in the change', () => {
    const r = stage([ramp]);
    expect(r.document.raw().site.ramps[0]).toEqual({ name: 'Drive ramp', points: [[-8, 2], [0, 2]], levels: [0, -2], width: 2.5, walls: { height: 0.3 } });
    expect(r.changes[0]).toMatchObject({ op: 'ramp.add', id: 'site:ramp:drive-ramp', length: 8, drop: 2, slope: 25 });
  });
  test('slope, a landing, ramp.set and ramp.delete', () => {
    let r = stage([{ ...ramp, to: undefined, points: [[-8, 2], [-2, 2], [0, 2]], slope: 20 }]);
    expect(r.document.raw().site.ramps[0].levels).toEqual([0, -1.2, -1.6]);
    r = stage([{ op: 'ramp.set', ramp: 'Drive ramp', levels: [0, -1.2, -1.2], wall_material: 'brick', wall_sides: 'left' }], r.document.toString());
    expect(r.document.raw().site.ramps[0]).toMatchObject({ levels: [0, -1.2, -1.2], walls: { height: 0.3, material: 'brick', sides: 'left' } });
    r = stage([{ op: 'ramp.set', ramp: 'site:ramp:drive-ramp', walls: false }], r.document.toString());
    expect(r.document.raw().site.ramps[0].walls).toBe(false);
    r = stage([{ op: 'ramp.delete', ramp: 'Drive ramp' }], r.document.toString());
    expect(r.document.raw().site.ramps).toBeUndefined();
    fails([{ ...ramp, material: 'nonsense_material' }], /unknown material/);
    fails([{ ...ramp, to: undefined }], /give levels/);
    fails([{ ...ramp, levels: [0, -1], to: -2 }], /one of levels, to, slope/);
  });
  test('the builder: the drive, its walls down to the drive and up past the garden, cut out of the ground', async () => {
    const h = stage([ramp]).document.house();
    const r = await build(h, noModels);
    const n = find(r.nodes, 'Drive ramp')!;
    expect(n.extras).toMatchObject({ role: 'ground_item', feature: 'ramp', uid: 'site:ramp:drive-ramp' });
    const b = n.mesh!.bounds()!;
    expect(b.min[2]).toBeCloseTo(-0.5 - 2 - 0.2);           // the slab under the low end
    expect(b.max[2]).toBeCloseTo(-0.5 + 0.3);                // the walls' tops: 0.3 over the garden
    expect(b.min[1]).toBeCloseTo(2 - 1.25 - 0.2);
    // no ground plate over the drive, top or bottom
    const g = find(r.nodes, 'Ground')!;
    for (const grp of g.mesh!.groups.values()) {
      const p = grp.pos;
      for (let i = 0; i < p.length; i += 9) {
        const xs = [p[i], p[i + 3], p[i + 6]], ys = [p[i + 1], p[i + 4], p[i + 7]];
        const inside = Math.min(...xs) < -4 && Math.max(...xs) > -4 && Math.min(...ys) < 2 && Math.max(...ys) > 2 && Math.abs(p[i + 2] - p[i + 5]) < 1e-9 && Math.abs(p[i + 2] - p[i + 8]) < 1e-9;
        if (inside) {
          const s = (a: number[], b2: number[], c: number[]) => (a[0] - c[0]) * (b2[1] - c[1]) - (b2[0] - c[0]) * (a[1] - c[1]);
          const P = [-4, 2], A = [xs[0], ys[0]], B = [xs[1], ys[1]], C = [xs[2], ys[2]];
          const d = [s(P, A, B), s(P, B, C), s(P, C, A)];
          expect(d.some((v) => v < 0) && d.some((v) => v > 0)).toBe(true);
        }
      }
    }
  });
  test('normalize says what is wrong', () => {
    const bad = (ramps: unknown) => () => normalize({ ...HouseDocument.parse(box).raw(), site: { ramps } });
    expect(bad([{ points: [[0, 0]] }])).toThrow(/at least two/);
    expect(bad([{ points: [[0, 0], [5, 0]], levels: [0] }])).toThrow(/one height per point/);
    expect(bad([{ points: [[0, 0], [5, 0]], to: -1, colour: 'x' }])).toThrow(/'colour' is not a key/);
  });
});

test('the site plan draws the building, the canopy and the ramp', () => {
  const h = stage([garage, { op: 'canopy.add', name: 'Porch', floor: 'ground', rect: [3, 6.125, 5.5, 7.5], against: 's', ridge: 'y' },
    { op: 'ramp.add', name: 'Drive ramp', points: [[-8, 2], [0, 2]], to: -2 }]).document.house();
  const svg = sitePlanSvg(h);
  expect(svg).toContain('data-building="Garage"');
  expect(svg).toContain('data-canopy="Porch"');
  expect(svg).toContain('data-ramp="site:ramp:drive-ramp"');
  expect(svg).toContain('Drive ramp 25 %');
});
