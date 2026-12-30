// What a photo shows round the house (#941): the neighbours from the map and the building an apartment is in, as plain
// blocks in the scene, in the camera's way and kept when the rooms are lit. Made-up houses; no renderer needed.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from '../src/build.ts';
import { modelReader } from '../src/cli/model-files.ts';
import { loadHouse } from '../src/core/index.ts';
import type { ContextBuilding } from '../src/core/geo.ts';
import { contextPieces, photoContext } from '../src/photo/context.ts';
import { litScene } from '../src/photo/lights.ts';
import { gather, writeScene, type PhotoAssets, type Piece } from '../src/photo/scene.ts';
import { opaqueOf, stuckInPhoto, withContext } from '../src/photo/stand.ts';
import { writePng } from '../src/photo/image.ts';
import type { PhotoShown } from '../src/photo/wish.ts';

const dir = join(import.meta.dir, 'fixtures/within'), text = readFileSync(join(dir, 'house.yaml'), 'utf8');
const flat = () => loadHouse(text, { dir, lenient: true }).house;
/** A made-up detached house at a made-up place (0° N, 0° E: in the sea), with the map's buildings in a file. */
const detached = () => loadHouse(`house: Test house
site:
  plot: [-10, -10, 20, 20]
  ground: lawn
  geo: {lat: 0, lon: 0, north_deg: 0}
  context: around.geojson
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 2, width: 1}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living room, rects: [[0.1, 0.1, 7.9, 5.9]]}
`, { dir: '.', lenient: true }).house;
/** A square of `m` metres with its south-west corner `x`, `y` metres from 0° N, 0° E, as GeoJSON. */
const square = (x: number, y: number, m: number, height: number) => {
  const d = 1 / 111_320, ring = [[x, y], [x + m, y], [x + m, y + m], [x, y + m], [x, y]].map(([a, b]) => [a! * d, b! * d]);
  return { type: 'Feature', properties: { building: 'yes', height }, geometry: { type: 'Polygon', coordinates: [ring] } };
};
const geojson = JSON.stringify({ type: 'FeatureCollection', features: [square(30, 0, 10, 7), square(-30, 0, 8, 12)] });
const reader = async (p: string) => { if (p === 'around.geojson') return new TextEncoder().encode(geojson); throw new Error(`no file ${p}`); };

const box = (pieces: Piece[]) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of pieces) for (let i = 0; i < p.pos.length; i++) { min[i % 3] = Math.min(min[i % 3]!, p.pos[i]!); max[i % 3] = Math.max(max[i % 3]!, p.pos[i]!); }
  return { min, max };
};

describe('the building an apartment is in', () => {
  const house = flat(), pieces = contextPieces(house, { neighbours: null, within: true }, () => 0), keys = pieces.map((p) => p.material.key);
  test('stands as a facade, a roof and windows, with plain materials', () => {
    expect(keys).toEqual(expect.arrayContaining(['within_facade', 'within_roof', 'within_window', 'within_plinth']));
    expect(pieces.every((p) => !p.ground && !p.material.extras.pattern && p.material.alpha === 1)).toBe(true);
    // its six storeys and a roof over the L, round the flat
    const b = box(pieces);
    expect(b.min[0]).toBeWithin(-14.6, -13.99); expect(b.max[0]).toBeWithin(22, 22.6);       // its eaves a little out expect(b.max[2]).toBeGreaterThan(14);
  });
  test('every triangle has a normal of length 1 on each corner', () => {
    for (const p of pieces) {
      expect(p.nrm.length).toBe(p.pos.length);
      for (let i = 0; i < p.nrm.length; i += 3) expect(Math.hypot(p.nrm[i]!, p.nrm[i + 1]!, p.nrm[i + 2]!)).toBeCloseTo(1, 5);
    }
  });
  test('the flat itself is left open: nothing of the building stands in its rooms', () => {
    const home = flat().floors[0]!, z0 = home.z + 0.3, z1 = home.z + home.height - 0.3;
    for (const p of pieces) for (let i = 0; i < p.pos.length; i += 3) {
      const [x, y, z] = [p.pos[i]!, p.pos[i + 1]!, p.pos[i + 2]!];
      if (z > z0 && z < z1) expect(x > 0.5 && x < 9.4 && y > -5.4 && y < 1.4).toBe(false);
    }
  });
});

describe('the neighbours from the map', () => {
  const near: ContextBuilding = { p: [[30, 0], [40, 0], [40, 8], [30, 8]], h: 8 }, odd: ContextBuilding = { p: [[-30, 0], [-22, 0], [-22, 4], [-26, 9], [-30, 4]], h: 5 };
  const far: ContextBuilding = { p: [[600, 0], [610, 0], [610, 10], [600, 10]], h: 6 };
  const plot: [number, number][] = [[-10, -10], [20, -10], [20, 20], [-10, 20]];
  const pieces = contextPieces(flat(), { neighbours: [near, odd, far], within: false }, () => 1.5, plot);
  test('stand on the ground as walls and a roof, those far off left out', () => {
    expect(pieces.map((p) => p.material.key)).toEqual(['context_facade', 'context_roof']);
    const b = box(pieces);
    expect(b.min[2]).toBeCloseTo(1.4, 5); expect(b.max[2]).toBeCloseTo(1.4 + 8, 5);
    expect(b.max[0]).toBeLessThanOrEqual(40); expect(b.min[0]).toBeGreaterThanOrEqual(-30);
  });
  test('the rectangular one has a gable roof: its ridge is higher than its eaves', () => {
    const roof = pieces[1]!, zs = new Set<number>();
    for (let i = 0; i < roof.pos.length; i += 3) if (roof.pos[i]! >= 30) zs.add(Math.round(roof.pos[i + 2]! * 100));
    expect(zs.size).toBe(2);
  });
});

describe('in a photo', () => {
  test('photoContext reads the map, and a view of one floor alone has no neighbours nor, cut open, the building', async () => {
    const all = await photoContext(detached(), reader);
    expect(all.neighbours?.length).toBe(2); expect(all.within).toBe(false);
    const shown = { floor: 'ground', outside: false, alone: true } as PhotoShown;
    expect((await photoContext(detached(), reader, shown)).neighbours).toBeNull();
    expect((await photoContext(flat(), reader)).within).toBe(true);
    expect((await photoContext(flat(), reader, shown)).within).toBe(false);
    expect((await photoContext(flat(), reader, { ...shown, outside: true, alone: false })).within).toBe(true);
    // without the file: none, and no error
    expect((await photoContext(detached(), async () => { throw new Error('gone'); })).neighbours).toBeNull();
  });

  test('they are drawn, block the light, stop a camera inside them and stay when the rooms are lit', async () => {
    const house = detached(), nodes = (await build(house, { readFile: modelReader('.'), lenient: true, modelOnly: true })).nodes, plain = gather(nodes);
    const ctx = await photoContext(house, reader), g = withContext(house, plain, ctx);
    expect(g.context?.length).toBe(2);
    expect([g.min, g.max, g.plot]).toEqual([plain.min, plain.max, plain.plot]);        // the views still frame the house
    expect(opaqueOf(g).length).toBe(opaqueOf(plain).length + 2);
    // the neighbour 30 m east stands on the land beyond the plot
    const east = g.context!.find((p) => p.material.key === 'context_facade')!;
    expect(Math.min(...east.pos.filter((_, i) => i % 3 === 2))).toBeLessThan(0);

    const png = writePng(1, 1, Uint8Array.of(90, 120, 60)), ground = { color: png, normal: png, mean: [0.2, 0.2, 0.1] };
    const assets: PhotoAssets = { trees: {}, grounds: { grass: ground, earth: ground, rock: ground, gravel: ground, wild: ground, bedrock: ground } };
    expect(writeScene(g, assets).triangles).toBeGreaterThan(writeScene(plain, assets).triangles);

    const stuck = stuckInPhoto(house, nodes, g, ctx);
    expect(stuck([35, 5, 3])?.what).toBe('a neighbouring building');
    expect(stuck([25, 5, 3])).toBeNull();
    expect(stuckInPhoto(house, nodes, plain)([35, 5, 3])).toBeNull();
    // a camera in the living room with its lamps on: the scene it is rendered from still has them
    expect(litScene(house, nodes, g, [4, 3, 1.6], { want: 'on' }).g.context).toBe(g.context);
  });
});
