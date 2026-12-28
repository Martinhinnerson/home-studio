// More natural surroundings without the realistic view (#745): trees that differ from each other, a lake that runs
// on past the plot (no bank, skirt or rim along its edge) and the editor's shore distance field.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { buildThing, type ThingContext } from '../src/geom/furniture.ts';
import { Materials } from '../src/geom/materials.ts';
import { Mesh } from '../src/geom/mesh.ts';
import { buildFeature, groundCuts, waterOutline } from '../src/geom/site-features.ts';
import { buildGround } from '../src/geom/site.ts';
import { shoreField } from '../src/app/nature.ts';
import { plantTint } from '../src/app/tree-batch.ts';

const ctx = (): ThingContext => ({
  house: { site: { grade: 0 }, models: {}, defaults: {} } as any, floor: null, z: 0, zBase: 0, ground: true,
  mats: new Materials(), readFile: async () => new Uint8Array(),
});
const tree = async (it: Record<string, unknown>) => (await buildThing({ type: 'tree', src: 't', ...it } as any, ctx())).nodes[0].mesh!;
/** Each vertex (x, y, z) of a mesh's groups, by material key. */
const verts = (m: Mesh, key?: string) => {
  const out: number[][] = [];
  for (const g of m.groups.values()) if (!key || g.material.key === key) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
  return out;
};
const top = (m: Mesh) => Math.max(...verts(m).map((v) => v[2]));

describe('trees', () => {
  test('the same tree is drawn the same every time; trees elsewhere differ', async () => {
    for (const shape of ['round', 'conifer', 'pine', 'birch']) {
      const a = await tree({ shape, at: [3, 4], r: 2 }), b = await tree({ shape, at: [3, 4], r: 2 }), c = await tree({ shape, at: [9, -2], r: 2 });
      expect(verts(a)).toEqual(verts(b));
      expect(verts(a)).not.toEqual(verts(c));
    }
  });

  test('heights vary round the nominal one; a measured tree keeps its height', async () => {
    const hs: number[] = [];
    for (let i = 0; i < 24; i++) hs.push(top(await tree({ shape: 'conifer', at: [i * 3.1, i * 1.7], r: 2, h: 8 })));
    expect(Math.min(...hs)).toBeGreaterThan(8 * 0.85);
    expect(Math.max(...hs)).toBeLessThan(8 * 1.15);
    expect(Math.max(...hs) - Math.min(...hs)).toBeGreaterThan(0.6);
    for (let i = 0; i < 8; i++) expect(Math.abs(top(await tree({ shape: 'conifer', at: [i * 3.1, 2], r: 2, h: 8, source: 'chm' })) - 8)).toBeLessThan(8 * 0.045);
  });

  test('a tree without a size (r: 0, h: 0) has no NaN in it: three.js warned about its positions (#834)', async () => {
    for (const shape of ['round', 'conifer', 'pine', 'birch']) for (const size of [{ r: 0 }, { h: 0 }, { r: 0, h: 0 }, { r: 0, h: 30 }, { r: 0, trunk: 0 }]) {
      const m = await tree({ shape, at: [3, 4], ...size });
      for (const g of m.groups.values()) expect([shape, size, [...g.pos, ...g.nrm].every(Number.isFinite)]).toEqual([shape, size, true]);
    }
  });

  test('a tall, narrow pine: the stem reaches into its top clump (#782)', async () => {
    for (const at of [[1, 1], [5, 2], [-3, 8]]) {
      const pine = await tree({ shape: 'pine', at, r: 1.8, h: 14 });
      const stem = Math.max(...verts(pine, 'pine_bark').map((v) => v[2])), h = top(pine);
      expect(h - stem).toBeLessThan(1.8 * 0.75);
    }
  });

  test('a pine: a bare stem under a high crown; a birch: a white stem; a spruce stays a cheap shape', async () => {
    const pine = await tree({ shape: 'pine', at: [1, 1], r: 2, h: 12 });
    expect(Math.min(...verts(pine, 'pine_needles').map((v) => v[2]))).toBeGreaterThan(12 * 0.45);
    expect(verts(pine, 'pine_bark_grey').length).toBeGreaterThan(0);
    expect(verts(pine, 'pine_bark').length).toBeGreaterThan(0);
    expect(verts(await tree({ shape: 'birch', at: [1, 1], r: 1.2 }), 'birch_bark').length).toBeGreaterThan(0);
    expect((await tree({ shape: 'conifer', at: [1, 1], r: 2, h: 8 })).triangles()).toBeLessThan(300);
  });

  test('each plant its own shade, the same for the same spot', () => {
    expect(plantTint(3, 4).getHex()).toBe(plantTint(3, 4).getHex());
    const shades = new Set(Array.from({ length: 20 }, (_, i) => plantTint(i * 2.3, i * 1.1).getHex()));
    expect(shades.size).toBeGreaterThan(10);
  });
});

const lakeHouse = (terrain = '') => loadHouse(`house: T
site:
  grade: 0
  plot: [0, 0, 60, 40]
${terrain}  features:
    - {id: lake, type: water, name: Lake, points: [[0.1, 0.1], [59.85, 0.2], [59.9, 15], [30, 18], [0.2, 14]]}
    - {id: pond, type: water, name: Pond, points: [[20, 30], [23, 30], [23, 32], [20, 32]]}
floors:
  - id: ground
    z: 0
    walls: []
    rooms: []
`).house;

describe('a lake that reaches the plot\'s edge', () => {
  test('its points near the edge lie on it', () => {
    const h = lakeHouse();
    const o = waterOutline(h.site.features![0], h.site.plot);
    expect(o.some(([x, y]) => x === 0 && y === 0)).toBe(true);
    expect(o.some(([x, y]) => x === 60 && y === 0)).toBe(true);
    expect(groundCuts(h)[0]).toEqual(o);
  });

  test('no bank along the edge and no rim; a small pond keeps both', () => {
    const h = lakeHouse(), mats = new Materials();
    const [lake] = buildFeature(h, h.site.features![0], mats), [pond] = buildFeature(h, h.site.features![1], mats);
    const world = (n: typeof lake, key: string) => verts(n.mesh!, key).map(([x, y, z]) => [x + n.loc![0], y + n.loc![1], z + n.loc![2]]);
    const soil = world(lake, 'soil');
    // a bank face is upright; along the edge (y 0, x 0, x 60) there is none: only the bed's flat face touches it
    const upright = (pts: number[][], on: (p: number[]) => boolean) => {
      let n = 0;
      for (let i = 0; i + 2 < pts.length; i += 3) { const t = pts.slice(i, i + 3); if (t.every(on) && new Set(t.map((p) => p[2].toFixed(3))).size > 1) n++; }
      return n;
    };
    expect(upright(soil, (p) => Math.abs(p[1]) < 1e-6)).toBe(0);
    expect(upright(soil, (p) => Math.abs(p[0] - 60) < 1e-6)).toBe(0);
    expect(upright(soil, (p) => p[1] > 12)).toBeGreaterThan(0);   // the shore keeps its bank
    expect(verts(lake.mesh!, 'stone').length).toBe(0);
    expect(verts(pond.mesh!, 'stone').length).toBeGreaterThan(0);
  });

  test('on sloping ground the skirt stops where the lake reaches the edge', () => {
    const h = lakeHouse(`  terrain:\n    corners: [0, 0, 1, 1]\n    step: 1\n`);
    const f = h.floors[0];
    const base = { key: f.id, z: f.z, objects: [], exterior: [], bim: {}, twin: { rooms: [], motion: [], leaks: [], lamps: [], power: [] }, boxOut: [0, 0, 1, 1], knee: null } as any;
    const g = buildGround(h, base, [f], new Materials())!;
    const pts = verts(g.mesh!);
    // the south edge (y 0) lies under the lake: no skirt face there; the north edge (y 40) keeps its skirt
    const skirt = (y: number) => {
      let n = 0;
      for (let i = 0; i + 2 < pts.length; i += 3) { const t = pts.slice(i, i + 3); if (t.every((p) => Math.abs(p[1] - y) < 1e-6) && new Set(t.map((p) => p[2].toFixed(3))).size > 1) n++; }
      return n;
    };
    expect(skirt(0)).toBe(0);
    expect(skirt(40)).toBeGreaterThan(0);
  });
});

describe('shore distance field', () => {
  test('metres to the shore; the edges along the plot are no shore', () => {
    // a 20 x 10 m pool of water at the plot's south-west corner (two triangles)
    const tris = [0, 0, 20, 0, 20, 10, 0, 0, 20, 10, 0, 10];
    const f = shoreField(tris, [0, 0, 100, 100])!;
    const [x0, y0, x1, y1] = f.rect, max = 6.5 * 4;
    const at = (x: number, y: number) => {
      const i = Math.round((x - x0) / (x1 - x0) * (f.w - 1)), j = Math.round((y - y0) / (y1 - y0) * (f.h - 1));
      return f.data[j * f.w + i] / 255 * max;
    };
    expect(at(20, 5)).toBeLessThan(0.5);          // on the east shore
    expect(at(10, 10)).toBeLessThan(0.5);         // on the north shore
    expect(at(10, 5)).toBeCloseTo(5, 0);          // 5 m from the north shore; the south (plot edge) does not count
    expect(at(2, 2)).toBeCloseTo(8, 0);           // nearer the plot's corner than any shore
    expect(shoreField([], null)).toBeNull();
  });
});
