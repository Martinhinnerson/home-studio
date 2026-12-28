// #852: the boats: their shape, where they float, their plan symbol, and that they are kept between builds.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { BuildKeep } from '../src/geom/keep.ts';
import { BOATS, boat, boatDraft, boatPlan } from '../src/geom/boats.ts';
import { waterLevelAt } from '../src/geom/afloat.ts';
import { itemFootprint } from '../src/geom/site-features.ts';
import { Materials } from '../src/geom/materials.ts';
import { Mesh } from '../src/geom/mesh.ts';
import { planItemSymbol } from '../src/app/plan-items.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { floorViolations } from '../src/geom/violations.ts';
import { floorScene } from '../src/geom/clearance.ts';
import { roomGeometry } from '../src/geom/room-geometry.ts';
import type { House } from '../src/core/spec.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { mirrorShape } from '../src/core/mirror-shapes.ts';

const TYPES = Object.keys(BOATS);
const draw = (type: string, it: Record<string, unknown> = {}): Mesh => {
  const mesh = new Mesh();
  boat({ mesh, M: new Materials({}, false) } as any, { type, ...it } as any);
  return mesh;
};
const readFile = async () => { throw new Error('no file'); };

/** A made-up plot with a lake along its north side; `site` is added to it. */
const house = (boats: string, site = '', furniture = '') => loadHouse(`house: Shore
site:
  plot: [-20, -20, 20, 40]
  grade: -0.2
${site}  features:
    - {id: lake, type: water, z: -0.6, depth: 3, points: [[-20, 12], [20, 12], [20, 40], [-20, 40]]}
  outdoor: [${boats}]
floors:
  - id: main
    z: 0
    walls: [[0, 0, 6, 0], [6, 0, 6, 5], [6, 5, 0, 5], [0, 5, 0, 0]]
    rooms: []
    furniture: [${furniture}]
`).house;
const nodes = async (h: House, keep?: BuildKeep): Promise<SceneNode[]> => {
  const all: SceneNode[] = [], walk = (list: SceneNode[]) => { for (const n of list) { all.push(n); walk(n.children ?? []); } };
  walk((await build(h, { readFile, ...(keep ? { keep } : {}) })).nodes);
  return all;
};
/** The lake's own surface in the built model: its water faces' height. */
const surface = (list: any[]) => {
  const g = [...list.find((n) => n.extras?.feature === 'water').mesh.groups.values()].find((x: any) => x.material.key === 'pond') as any;
  return list.find((n) => n.extras?.feature === 'water').loc[2] + g.pos[2];
};

describe('the boats\' shape', () => {
  for (const type of TYPES) {
    test(`${type}: its size over all, whole numbers, few triangles`, () => {
      const m = draw(type, { afloat: true }), b = m.bounds()!, [w, d, h] = BOATS[type].size;
      expect(b.max[0] - b.min[0]).toBeCloseTo(w, 2);
      expect(b.max[1] - b.min[1]).toBeCloseTo(d, 1);
      expect(b.max[2]).toBeCloseTo(h, 1);
      expect(m.triangles()).toBeLessThan(3000);
      for (const g of m.groups.values()) {
        expect(g.pos.every(Number.isFinite) && g.nrm.every(Number.isFinite)).toBe(true);
        for (let i = 0; i < g.nrm.length; i += 3) expect(Math.abs(Math.hypot(g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]) - 1)).toBeLessThan(1e-6);
      }
    });

    test(`${type}: the hull faces outwards, is the same on both sides, and only the motor goes below the keel`, () => {
      const m = draw(type, { afloat: true, material: '#aa0001' }), hull = [...m.groups.values()].find((g) => g.material.key === '#aa0001')!;
      let left = 0, right = 0, low = Infinity;
      for (let i = 0; i < hull.pos.length; i += 9) {
        const x = (hull.pos[i] + hull.pos[i + 3] + hull.pos[i + 6]) / 3, nx = hull.nrm[i] + hull.nrm[i + 3] + hull.nrm[i + 6];
        if (Math.abs(nx) > 0.3) expect(nx * x).toBeGreaterThan(0);
        if (x < 0) left++; else right++;
        for (const k of [2, 5, 8]) low = Math.min(low, hull.pos[i + k]);
      }
      expect(left).toBe(right);
      expect(low).toBeCloseTo(0, 6);
      expect(m.bounds()!.min[2]).toBeLessThan(-0.15);
      expect(draw(type).bounds()!.min[2]).toBeGreaterThan(-0.001);       // on land the motor is up
    });

    test(`${type}: the floor of the well is above the waterline`, () => {
      const lining = [...draw(type, { afloat: true }).groups.values()].find((g) => g.material.key === '#dfe1de')!;
      let low = Infinity;
      for (let i = 2; i < lining.pos.length; i += 3) low = Math.min(low, lining.pos[i]);
      expect(low).toBeGreaterThan(BOATS[type].draft + 0.03);
    });

    test(`${type}: another size stretches it, and its colours can be changed`, () => {
      const it = { size: [2, 5, 1.4], material: '#aa0001', stripe: '#00aa02', fabric: '#0003aa' }, m = draw(type, it), b = m.bounds()!;
      expect(b.max[0] - b.min[0]).toBeCloseTo(2, 2);
      expect(b.max[1]).toBeCloseTo(2.5, 1);
      expect(boatDraft({ type, ...it })).toBeCloseTo(BOATS[type].draft * 1.4 / BOATS[type].size[2], 6);
      const keys = [...m.groups.keys()].map((x) => x.key);
      for (const k of ['#aa0001', '#00aa02', '#0003aa']) expect(keys).toContain(k);
    });

    test(`${type}: the plan shows a bow`, () => {
      const { hull } = boatPlan(type), wide = (v0: number, v1: number) => { const x = hull.filter((p) => p[1] >= v0 && p[1] <= v1).map((p) => p[0]); return Math.max(...x) - Math.min(...x); };
      expect(wide(0.95, 1)).toBeLessThan(0.55);
      expect(wide(0, 0.3)).toBeGreaterThan(0.8);
      expect(planItemSymbol(type, 2, 5)).toContain('<path');
      expect(itemFootprint({ type, at: [0, 0] } as any)![2]).toEqual([BOATS[type].size[0] / 2, BOATS[type].size[1] / 2]);
    });
  }
});

describe('where a boat lies', () => {
  const slope = '  terrain: {points: [{at: [0, 0], h: 0}, {at: [0, 12], h: -1.5}, {at: [0, 40], h: -4}]}\n';
  for (const [name, site] of [['flat ground', ''], ['a slope', slope]]) {
    test(`on ${name}: at its waterline in the water that is drawn, on its keel on land`, async () => {
      const h = house('{id: a, type: sport_boat, at: [0, 25], rot: 40}, {id: b, type: small_motorboat, at: [8, 25], z: 0.1}, {id: c, type: small_motorboat, at: [-10, -10]}, {id: d, type: sport_boat, at: [-9, 25], afloat: false}', site);
      const list = await nodes(h), by = (id: string) => list.find((n) => n.extras?.uid === id || String(n.extras?.uid).endsWith(':' + id))!, z = surface(list);
      expect(waterLevelAt(h, 0, 25)).toBeCloseTo(z, 6);
      expect(by('a').loc![2]).toBeCloseTo(z - 0.38, 6);
      expect(by('b').loc![2]).toBeCloseTo(z - 0.17 + 0.1, 6);
      expect(by('a').extras!.role).toBe('ground_item');
      if (!site) { expect(by('c').loc![2]).toBeCloseTo(-0.2, 6); expect(by('d').loc![2]).toBeCloseTo(-0.2, 6); }
      expect(by('a').mesh!.bounds()!.min[2]).toBeLessThan(-0.3);
      expect(by('c').mesh!.bounds()!.min[2]).toBeGreaterThan(-0.001);
    });
  }

  test('a boat in a floor\'s furniture floats as well, and past the plot\'s edge', async () => {
    const h = house('', '', '{id: a, type: sport_boat, at: [0, 25]}, {id: far, type: sport_boat, at: [0, 46]}'), list = await nodes(h), z = surface(list);
    for (const id of ['a', 'far']) expect(list.find((n) => n.extras?.uid === id)!.loc![2]).toBeCloseTo(z - 0.38, 6);
    expect(waterLevelAt(h, 0, 5)).toBeNull();
    expect(waterLevelAt(h, 0, -30)).toBeNull();
  });

  test('afloat: true floats it at the ground\'s level where no water is drawn', async () => {
    const list = await nodes(house('{id: a, type: small_motorboat, at: [-10, -10], afloat: true}'));
    expect(list.find((n) => n.extras?.uid === 'a')!.loc![2]).toBeCloseTo(-0.2 - 0.17, 6);
  });

  test('kept between builds, and moved when the water\'s level changes', async () => {
    const keep = new BuildKeep(), text = '{id: a, type: sport_boat, at: [0, 25]}';
    const one = (await nodes(house(text), keep)).find((n) => n.extras?.uid === 'a')!, two = (await nodes(house(text), keep)).find((n) => n.extras?.uid === 'a')!;
    expect(two.mesh).toBe(one.mesh);
    const h = house(text);
    h.site.features![0].z = -1;
    expect((await nodes(h, keep)).find((n) => n.extras?.uid === 'a')!.loc![2]).toBeCloseTo(one.loc![2] - 0.4, 6);
  });
});

test('the site plan draws a boat turned as it lies, and a mirrored one says that its helm stays', () => {
  const svg = sitePlanSvg(house('{id: a, type: sport_boat, at: [3, 25], rot: 40}'));
  expect(svg).toMatch(/<g data-item="[^"]*a"[^>]*rotate\(40\)[^>]*><path/);
  expect(mirrorShape({}, { type: 'sport_boat', at: [0, 0] }).note).toContain('helm');
});

test('a box named Boat becomes one with item.replace, and a boat outside every room is no fault', () => {
  const doc = HouseDocument.parse('house: T\nfloors:\n  - id: main\n    z: 0\n    walls: [[0, 0, 4, 0], [4, 0, 4, 4], [4, 4, 0, 4], [0, 4, 0, 0]]\n    rooms: [{key: r, name: R, rects: [[0, 0, 4, 4]]}]\n    furniture:\n      - {id: b, type: box, name: Boat, at: [12, 3], size: [2, 5, 1], rot: 30}   # ours\n');
  applyCommands(doc, [{ op: 'item.replace', id: 'b', type: 'sport_boat', size: [2.24, 5.5, 1.5], stripe: '#aa0002' } as any]);
  expect(doc.findItem('b')!.item).toMatchObject({ type: 'sport_boat', name: 'Boat', at: [12, 3], rot: 30, size: [2.24, 5.5, 1.5], stripe: '#aa0002' });
  expect(doc.toString()).toContain('# ours');
  const { house: h } = loadHouse(doc.toString()), f = h.floors[0];
  const v = floorViolations(floorScene(f, {}), f, f.furniture.map((item) => ({ item, kind: 'furniture' as const })), [{ geom: roomGeometry(f.rooms[0]) }]);
  expect(v.outside).toEqual([]);
});
