// How far round the house (#894): the distance chosen for the neighbours, the land and the map. Made-up buildings at a
// public square; no network. Drawn in the editor and in Live: test/browser/around.ts.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { modelToLatLon, type SiteGeo } from '../src/core/geo.ts';
import { aroundAlpha, aroundDistance, contextReach, MOST_NEIGHBOURS, neighboursWithin, WHOLE } from '../src/viewer/around.ts';
import { groundMap, neighbourBlocks } from '../src/viewer/ground-map.ts';
import { neighbourAlpha, type P2 } from '../src/viewer/neighbours.ts';
import { FAR, patchFar } from '../src/viewer/surface-shaders.ts';
import { neighbours } from '../src/build.ts';

const g = globalThis as any, had = { document: g.document, Image: g.Image };
let asked: string[] = [];
beforeAll(() => {
  g.document = { createElement: () => ({ style: {}, getContext: () => ({ fillRect() {}, drawImage() {} }) }) };
  g.Image = class { set src(v: string) { asked.push(v); } };
});
afterAll(() => { g.document = had.document; g.Image = had.Image; });

const GEO: SiteGeo = { lat: 59.33258, lon: 18.0649, north: 25, anchor: [0, 0] };
const site = { plot: { x0: -10, x1: 30, z0: -25, z1: 5 }, ground: () => 0 };
const ring: P2[] = [[-10, -5], [30, -5], [30, 25], [-10, 25]];
const block = (x: number, y = 0) => ({ p: [[x, y], [x + 8, y], [x + 8, y + 6], [x, y + 6]] as P2[], h: 6 });

test('a distance is 20 to 1000 m, and anything else is each its usual', () => {
  expect([aroundDistance(300), aroundDistance('300'), aroundDistance(5), aroundDistance(5000)]).toEqual([300, 300, 20, 1000]);
  for (const none of [null, undefined, '', ' ', 'far', 0, -5, NaN]) expect(aroundDistance(none)).toBeNull();
});

test('whole up to its share of the distance, then out to nothing', () => {
  expect([aroundAlpha(0, 200), aroundAlpha(200 * WHOLE, 200), aroundAlpha(200, 200), aroundAlpha(900, 200)]).toEqual([1, 1, 0, 0]);
  expect(aroundAlpha(170, 200)).toBeGreaterThan(aroundAlpha(180, 200));
});

test('neighbours are read as far as they are drawn, and as before without a choice', () => {
  expect(contextReach(null, [0, 0], [-10, -5, 30, 25])).toBe(300);
  expect(contextReach(50, [0, 0], [-10, -5, 30, 25])).toBe(300);
  expect(contextReach(500, [0, 0], [0, 0, 30, 40])).toBe(550);
});

test('the build reads neighbours further out only when asked', async () => {
  const ways = [40, 250, 420].map((x) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...block(x).p, block(x).p[0]!].map((p) => modelToLatLon(GEO, [p[0], p[1]])).map(([a, b]) => [b, a])] } }));
  const house = { site: { context: 'n.geojson', geo: GEO, plot: [-10, -5, 30, 25] } } as any;
  const read = async () => new TextEncoder().encode(JSON.stringify({ type: 'FeatureCollection', features: ways }));
  expect(await neighbours(house, read)).toHaveLength(2);
  expect(await neighbours(house, read, 500)).toHaveLength(3);
});

describe('neighbours', () => {
  const alphas = (opts: object) => (neighbourBlocks([block(60), block(130), block(330)], site, { ring, ...opts } as any) ?? []).flatMap((m: any) => { const c = m.geometry.getAttribute('color'); return Array.from({ length: c.count }, (_, i) => c.getW(i) as number); });
  test('without a choice as before: 150 m, by the usual fade', () => {
    expect([...new Set(alphas({}))]).toEqual([neighbourAlpha(30), neighbourAlpha(100)].map(Math.fround));
  });
  test('a chosen distance draws those further out, whole for longer', () => {
    expect([...new Set(alphas({ around: 400 }))]).toEqual([1, Math.fround(aroundAlpha(300, 400))]);
    expect([...new Set(alphas({ around: 50 }))]).toEqual([Math.fround(aroundAlpha(30, 50))]);
  });
  test('very many: the nearest are drawn, still in two meshes at most', () => {
    const many = Array.from({ length: MOST_NEIGHBOURS + 200 }, (_, i) => block(40 + (i % 60) * 7, Math.floor(i / 60) * 9));
    const { shown, total } = neighboursWithin(many, ring, 1000);
    expect([shown.length, total]).toEqual([MOST_NEIGHBOURS, many.length]);
    const last = Math.max(...shown.map((x) => x.d)), left = neighboursWithin(many, ring, 1000, Infinity).shown.filter((x) => !shown.some((y) => y.b === x.b));
    expect(Math.min(...left.map((x) => x.d))).toBeGreaterThanOrEqual(last);
    expect(neighbourBlocks(many, site, { ring, around: 1000 } as any)!.length).toBeLessThanOrEqual(2);
  });
});

describe('the map', () => {
  const draw = (mc: object) => {
    asked = [];
    const map = groundMap(GEO, { tiles: 'https://tiles.example.org/{z}/{x}/{y}.png', attribution: '', ...mc }, { site, low: false, renderer: null, labels: null, add() {}, gone: () => false, redraw() {} });
    const pos = map!.mesh.geometry.getAttribute('position'), col = map!.mesh.geometry.getAttribute('color');
    return { tiles: asked.length, points: Array.from({ length: pos.count }, (_, i) => ({ x: pos.getX(i), z: pos.getZ(i), a: col.getW(i) })) };
  };
  test('without a choice: 150 m round the house\'s place', () => {
    const { points } = draw({ around: null });
    expect([Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x))]).toEqual([-150, 150]);
  });
  test('a chosen distance goes from the plot\'s edge, with as few tiles as before', () => {
    for (const around of [50, 500]) {
      const { points, tiles } = draw({ around });
      expect([Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x)), Math.min(...points.map((p) => p.z)), Math.max(...points.map((p) => p.z))]).toEqual([-10 - around, 30 + around, -25 - around, 5 + around]);
      expect(points.find((p) => p.x === 30 && p.z === 5)!.a).toBe(1);
      expect(points.find((p) => p.x === 30 + around && p.z === 5)!.a).toBe(0);
      expect(tiles).toBeLessThanOrEqual(36);
      expect(points.length).toBeLessThan(12000);
    }
  });
});

test('Live\'s land fades at the chosen distance, and as before without one', () => {
  const shader = (...far: number[]) => {
    const m: any = { userData: {} }, sh = { uniforms: {}, vertexShader: 'void main() {\n#include <begin_vertex>', fragmentShader: 'void main() {\n#include <map_fragment>' };
    patchFar(m, {}, ...far);
    m.onBeforeCompile(sh);
    return { text: sh.fragmentShader, key: m.customProgramCacheKey() };
  };
  expect(FAR).toBe(26);
  expect(shader().text).toContain('clamp((26.0 - length(');
  expect(shader().text).toContain('/ 26.0, 0.0, 1.0)');
  expect(shader(300, 195).text).toContain('/ 105.0, 0.0, 1.0)');
  expect(shader(300, 195).key).not.toBe(shader().key);
});
