// A deck on posts (#913): a jetty over a lake is a thin top on posts down to the bottom, open beneath; a solid deck
// is built as before; `under` is read, refused when wrong, and set by feature.set.

import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { Materials } from '../src/geom/materials.ts';
import { buildFeature, deckPosts, DECK_POSTS } from '../src/geom/site-features.ts';
import { applyCommands } from '../src/app/commands.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';
import { FeatureKeep } from '../src/geom/kept-parts.ts';
import { BuildKeep } from '../src/geom/keep.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const HOUSE = (features: unknown[], extra = '') => `house: T
site:
  grade: -0.3
  plot: [-30, -30, 30, 30]
${extra}  features: ${JSON.stringify(features)}
floors:
  - id: ground
    z: 0
    walls: [{from: [0, 0], to: [6, 0], outer: true}, {from: [6, 0], to: [6, 4], outer: true}, {from: [6, 4], to: [0, 4], outer: true}, {from: [0, 4], to: [0, 0], outer: true}]
    rooms: [{key: r, name: R, rects: [[0, 0, 6, 4]]}]
`;
const LAKE = { type: 'water', name: 'Lake', points: [[-30, -30], [30, -30], [30, -10], [-30, -10]], depth: 1.5 };
const JETTY = { type: 'deck', name: 'Jetty', points: [[-1, -16], [1, -16], [1, -7], [-1, -7]], height: 0.4, under: 'posts' };
const TERRAIN = '  terrain: {corners: [0, 0, 0.5, 0.5]}\n';

function triangles(n: SceneNode): [number, number, number][][] {
  const m = n.mesh!, l = n.loc ?? [0, 0, 0], out: [number, number, number][][] = [];
  for (const { pos: p } of m.groups.values())
    for (let i = 0; i < p.length; i += 9) out.push([0, 3, 6].map((k) => [p[i + k] + l[0], p[i + k + 1] + l[1], p[i + k + 2] + l[2]]) as [number, number, number][]);
  return out;
}
function bounds(n: SceneNode) {
  const b = n.mesh!.bounds()!, l = n.loc ?? [0, 0, 0];
  return { min: b.min.map((v, i) => v + l[i]), max: b.max.map((v, i) => v + l[i]) };
}

for (const [label, extra] of [['flat ground', ''], ['sloped ground', TERRAIN]] as const) {
  describe(`a jetty over a lake on ${label}`, () => {
    const house = loadHouse(HOUSE([LAKE, JETTY], extra)).house;
    const lake = house.site.features![0], jetty = house.site.features![1];
    const water = buildFeature(house, lake, new Materials(), 0)[0];
    const nodes = buildFeature(house, jetty, new Materials(), 0);
    const b = bounds(nodes[0]);
    const surface = bounds(water).max[2];     // the water lies at the lake's top (a little under the rim)

    test('it reads as posts', () => expect(jetty.under).toBe('posts'));

    test('posts reach below the water down to about the bottom', () => {
      const bottom = surface - 1.5;
      expect(b.min[2]).toBeLessThan(surface - 1);
      expect(Math.abs(b.min[2] - bottom)).toBeLessThan(0.35);
    });

    test('the region between the top and the water is open', () => {
      // the posts' plan positions; a solid block would put faces everywhere under the top
      const posts = deckPosts(jetty);
      expect(posts.length).toBeGreaterThanOrEqual(8);    // 9 m long: corners and every ~1.9 m along both edges
      const top = b.max[2], low = top - DECK_POSTS.depth - 1e-3;
      const near = (x: number, y: number) => posts.some((p) => Math.hypot(p[0] - x, p[1] - y) < DECK_POSTS.size);
      const below = triangles(nodes[0]).filter((t) => t.every((v) => v[2] < low - 0.02));
      if (below.length) expect(below.every((t) => t.every((v) => near(v[0], v[1])))).toBe(true);
      // what lies under the top's underside is posts only: a few tens of triangles' worth of area seen from above
      const plan = below.reduce((s, t) => s + Math.abs((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1])) / 2, 0);
      expect(plan).toBeLessThan(posts.length * DECK_POSTS.size * DECK_POSTS.size * 2);
    });

    test('the top is thin', () => {
      const top = b.max[2];
      const deep = triangles(nodes[0]).filter((t) => t.some((v) => v[2] < top - 0.25));
      const notPost = deep.filter((t) => t.some((v) => !deckPosts(jetty).some((p) => Math.hypot(p[0] - v[0], p[1] - v[1]) < DECK_POSTS.size)));
      expect(notPost).toEqual([]);
    });
  });
}

test('a solid deck is built as before: a block down to the ground', () => {
  const solid = { ...JETTY, under: undefined, points: [[8, 0], [12, 0], [12, 3], [8, 3]] };
  delete (solid as any).under;
  const h1 = loadHouse(HOUSE([solid])).house, h2 = loadHouse(HOUSE([{ ...solid, under: 'solid' }])).house;
  expect(h1.site.features![0].under).toBeUndefined();
  expect(h2.site.features![0].under).toBeUndefined();
  const a = buildFeature(h1, h1.site.features![0], new Materials(), 0)[0], b = buildFeature(h2, h2.site.features![0], new Materials(), 0)[0];
  expect(a.mesh!.triangles()).toBe(b.mesh!.triangles());
  expect(bounds(a).min[2]).toBeLessThan(-0.3 + 0.01);
  expect(a.mesh!.triangles()).toBeLessThan(40);
});

test('a terrace keeps its solid build: under is for a deck', () => {
  expect(() => loadHouse(HOUSE([{ ...JETTY, type: 'terrace' }]), { lenient: true })).toThrow(/under.*only for deck/);
});

test('a bad under is refused', () => {
  expect(() => loadHouse(HOUSE([{ ...JETTY, under: 'stilts' }]), { lenient: true })).toThrow(/under must be solid or posts/);
  expect(() => loadHouse(HOUSE([{ ...JETTY, under: 'stilts' }]))).toThrow();
});

test('feature.set sets and clears it', () => {
  const doc = HouseDocument.parse(HOUSE([{ ...JETTY, under: undefined }].map((f) => { const g = { ...f }; delete (g as any).under; return g; })));
  applyCommands(doc, [{ op: 'feature.set', feature: 'site.features[0]', under: 'posts' } as any]);
  expect(loadHouse(doc.toString()).house.site.features![0].under).toBe('posts');
  applyCommands(doc, [{ op: 'feature.set', feature: 'site.features[0]', under: 'solid' } as any]);
  expect(loadHouse(doc.toString()).house.site.features![0].under).toBeUndefined();
  expect(() => applyCommands(doc, [{ op: 'feature.set', feature: 'site.features[0]', under: 'stilts' } as any])).toThrow(/solid or posts/);
});

test('the plan draws the outline and the posts under it', () => {
  const house = loadHouse(HOUSE([LAKE, JETTY])).house;
  const svg = sitePlanSvg(house);
  expect((svg.match(/data-post=/g) ?? []).length).toBe(deckPosts(house.site.features![1]).length);
});

test('kept from an earlier build, the posts follow the lake: its depth, its shape and the floor it is held at', () => {
  const keep = new BuildKeep();
  const lakes = [LAKE, { ...LAKE, depth: 3 }, { ...LAKE, points: [[-30, -30], [30, -30], [30, -25], [-30, -25]] }, { ...LAKE, level: 'ground' }, { ...LAKE, level: 'ground', z: -0.5 }];
  const feet = lakes.map((lake) => {
    const house = loadHouse(HOUSE([lake, JETTY])).house, deck = house.site.features![1];
    const fresh = bounds(buildFeature(house, deck, new Materials(), 0)[0]).min[2];
    expect(bounds(new FeatureKeep(house, new Materials(), keep).build(deck, 0)[0]).min[2]).toBeCloseTo(fresh, 6);
    return fresh;
  });
  expect(new Set(feet.map((v) => v.toFixed(3))).size).toBe(lakes.length);
});
