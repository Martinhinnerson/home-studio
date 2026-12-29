// Realistic photos (#823) without the renderer or its downloads: the scene, the shot, the sky and the thinning of trees.
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { build } from '../src/build.ts';
import { modelReader } from '../src/cli/model-files.ts';
import { runPhoto } from '../src/cli/photo.ts';
import { loadHouse } from '../src/core/index.ts';
import { Materials, PATTERNS } from '../src/geom/materials.ts';
import { Mesh } from '../src/geom/mesh.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { readPng } from '../src/io/png-read.ts';
import { pieces, thin, trim, type TriMesh } from '../src/photo/foliage.ts';
import { grow, Ground, inSight, outcrops, RINGS, rockAt, scatter, sward } from '../src/photo/grass.ts';
import { carpet, heath, shrub, toned, tuft, wrapTrunk } from '../src/photo/plants.ts';
import { tileNoise, writePng } from '../src/photo/image.ts';
import { hasPattern, surface } from '../src/photo/patterns.ts';
import { beyond, cut, gather, openWater, writeScene, type PhotoAssets } from '../src/photo/scene.ts';
import { assetDir, denoiserPath, notReady, unsupported } from '../src/photo/setup.ts';
import { BLOODSHOT, DENOISER, GROUNDS, SKY, TREES } from '../src/photo/assets.ts';
import { findView, goodSun, groundUnder, inTheWay, turnSky } from '../src/photo/shot.ts';
import { readHdr, splitSky, writeHdr } from '../src/photo/sky.ts';
import { packTree, unpackTree } from '../src/photo/tree-file.ts';

const M = new Materials(), png = writePng(1, 1, Uint8Array.of(90, 120, 60));
const triangle = (x: number, size = 0.1): number[] => [x, 0, 0, x + size, 0, 0, x, size, 0];
const leaves = (n: number): TriMesh => ({ pos: Float32Array.from(Array.from({ length: n }, (_, i) => triangle(i)).flat()), nrm: new Float32Array(n * 9).fill(1), uv: new Float32Array(n * 6), idx: Uint32Array.from({ length: n * 3 }, (_, i) => i) });
const part = (leaf: boolean) => ({ ...leaves(2), leaf, color: png, normal: png }), tree = { parts: [part(true), part(false)] };
const ground = { color: png, normal: png, mean: [0.2, 0.2, 0.1] };
const assets: PhotoAssets = { trees: { pine: tree, spruce: tree, leafy: tree }, grounds: { grass: ground, earth: ground, rock: ground, gravel: ground, wild: ground, bedrock: ground } };
const json = (glb: Uint8Array) => { const n = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true); return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + n))); };
const box = (key: string, r: number[], role: string, extra: object = {}) => { const mesh = new Mesh(); mesh.box(r[0]!, r[1]!, r[2]!, r[3]!, r[4]!, r[5]!, M.get(key)); return { name: key, mesh, extras: { role, ...extra } }; };

describe('the scene of a real house', async () => {
  const file = 'examples/small-villa/house.yaml', { house } = loadHouse(readFileSync(file, 'utf8'), { dir: 'examples/small-villa', lenient: true });
  const g = gather((await build(house, { readFile: modelReader('examples/small-villa'), lenient: true, modelOnly: true })).nodes), out = writeScene(g, assets), j = json(out.glb);
  test('the trees of the garden are found and replaced, and the garage is a building of its own', () => {
    expect(g.trees.length).toBe(house.site.outdoor.filter((i) => i.type === 'tree').length);
    expect(g.trees.every((t) => t.height > 1 && t.radius > 0.2)).toBe(true);
    expect(g.floors.get('garage')?.building).toBe('Garage');
    expect(openWater(g)).toBeNull();
  });
  test('it is what the renderer reads: one buffer, whole numbers of triangles, no empty part, colours at most 1', () => {
    expect(j.buffers.length).toBe(1);
    for (const a of j.accessors) expect(a.count).toBeGreaterThan(0);
    for (const m of j.meshes) { const p = m.primitives[0]; expect(j.accessors[p.indices].count % 3).toBe(0); expect(p.attributes.TEXCOORD_0).toBeDefined(); }
    for (const m of j.materials) for (const c of m.pbrMetallicRoughness.baseColorFactor) expect(c >= 0 && c <= 1).toBe(true);
    expect(new Set(j.nodes.map((n: { name: string }) => n.name))).toEqual(new Set(['solid', 'glass', 'ground', 'leaf', 'bark', 'water']));
    expect(new Set(j.nodes.map((n: { mesh: number }) => n.mesh)).size).toBe(j.meshes.length);
  });
  test('the same house gives the same scene', () => expect(Buffer.compare(Buffer.from(writeScene(g, assets).glb), Buffer.from(out.glb))).toBe(0));
  test('the photographer stands outside, above the ground, looking at the house', () => {
    const c = findView(g, 16 / 9), z = groundUnder(g)(c.position[0], c.position[1]);
    expect(c.position[0] < g.min[0] || c.position[0] > g.max[0] || c.position[1] < g.min[1] || c.position[1] > g.max[1]).toBe(true);
    if (z !== null) expect(c.position[2]).toBeGreaterThanOrEqual(z + 1.59);
    const s = goodSun(c).towards;
    expect(s[0] * (c.position[0] - c.target[0]) + s[1] * (c.position[1] - c.target[1])).toBeGreaterThan(0);        // never against the light
  });
});

describe('grass that stands up (#829)', () => {
  const eye = { position: [0, 0, 1.6] as [number, number, number], target: [0, 10, 1] as [number, number, number], fov: 38, aspect: 16 / 9 };
  const field = (x0: number, y0: number, x1: number, y1: number, z = (_x: number, _y: number) => 0) => [[x0, y0], [x1, y0], [x1, y1], [x0, y0], [x1, y1], [x0, y1]].flatMap(([x, y]) => [x!, y!, z(x!, y!)]);
  const lay = (g: Ground, t: number[], kind: number) => { for (let i = 0; i < t.length; i += 9) g.lay(t, i, kind); return g; };
  const green: [number, number, number] = [0.1, 0.16, 0.04], places = (g: Ground) => grow(g, eye, [{ growth: 'lawn', color: green }]).flatMap((s) => s.at.map((m) => ({ x: m[12]!, y: -m[14]!, z: m[13]!, m })));

  test('a blade has an area, colours that can be, and its foot in the ground', () => {
    for (const growth of ['lawn', 'wild'] as const) {
      const m = sward(growth, 0.5, 1, green, 1, 3);
      expect(Math.max(...m.idx)).toBeLessThan(m.pos.length / 3); expect(m.paint.every((v) => v >= 0 && v <= 1)).toBe(true);
      let tall = 0; for (let i = 1; i < m.pos.length; i += 3) tall = Math.max(tall, m.pos[i]!);
      expect(Math.min(...m.pos.filter((_, i) => i % 3 === 1))).toBeLessThan(0); expect(tall).toBeLessThan(growth === 'lawn' ? 0.1 : 0.35);
    }
    expect(sward('lawn', 1, RINGS[1].wider, green, 1, 3).idx.length).toBeLessThan(sward('lawn', 1, 1, green, 1, 3).idx.length / 2);
  });
  test('it grows on the grass only: not on a path that lies on it, under a wall, or behind the camera', () => {
    const g = lay(lay(new Ground(eye.position), field(-60, -60, 60, 60), 1), field(-1, -60, 1, 60, () => 0.04), 0);
    const wall = field(4, 8, 6, 10, () => 0.3); for (let i = 0; i < wall.length; i += 9) g.cover(wall, i);
    const at = places(g);
    expect(at.length).toBeGreaterThan(300);
    expect(at.some((p) => Math.abs(p.x) < 0.95)).toBe(false); expect(at.some((p) => p.x > 4.1 && p.x < 5.9 && p.y > 8.1 && p.y < 9.9)).toBe(false);
    expect(at.some((p) => p.y < -10)).toBe(false); expect(at.some((p) => p.y > 40)).toBe(true);
    const seen = inSight(eye); expect(seen(0, 30, 0)).toBe(true); expect(seen(0, -30, 0)).toBe(false);
  });
  test('it follows a slope and stands upright on it', () => {
    const at = places(lay(new Ground(eye.position), field(-60, -60, 60, 60, (x, y) => 0.3 * x + 0.1 * y), 1));
    const large = at.filter(({ m }) => m[1] || m[9]);       // the smallest squares lie level
    expect(large.length).toBeGreaterThan(300);
    for (const { x, y, z, m } of large.slice(0, 200)) { expect(z).toBeCloseTo(0.3 * x + 0.1 * y, 3); expect([m[4], m[6]]).toEqual([0, 0]); expect(m[1]).toBeCloseTo(0.3 * m[0]! - 0.1 * m[2]!, 2); }
  });
  test('rock comes out of steep wild ground, never out of level ground', () => {
    const up = (s: number) => { const l = Math.hypot(s, 1); return Array.from({ length: 6 }, () => [-s / l, 0, 1 / l]).flat(); }, all = (s: number) => { const c = cut(field(0, 0, 60, 60, (x) => x * s), up(s), 1); return outcrops(c).pos.length / c.pos.length; };
    expect(all(0)).toBe(0); expect(all(0.4)).toBeGreaterThan(all(0.15)); expect(all(0.4)).toBeLessThan(0.9); expect(rockAt(3, 4, 0)).toBe(-1);
  });
  test('leaves stand out all over a hedge', () => {
    const at = scatter(field(-1, 5, 1, 7), Array.from({ length: 6 }, () => [0, 0, 1]).flat(), 0.1, eye, 40, 1);
    expect(at.length).toBeGreaterThan(350); expect(at.length).toBeLessThan(450); expect(at.every((m) => m[5]! > 0.7 && m[14]! <= -5 && m[14]! >= -7)).toBe(true);
  });
  test('a picture of a real house has it, the same every time, and it is what the renderer reads', async () => {
    const dir = 'examples/small-villa', { house } = loadHouse(readFileSync(`${dir}/house.yaml`, 'utf8'), { dir, lenient: true }), g = gather((await build(house, { readFile: modelReader(dir), lenient: true, modelOnly: true })).nodes);
    const view = { ...findView(g, 16 / 9), aspect: 16 / 9 }, a = writeScene(g, assets, { eye: view }), b = writeScene(g, assets, { eye: view }), j = json(a.glb);
    expect(a.triangles).toBeGreaterThan(writeScene(g, assets).triangles + 50_000); expect(Buffer.compare(Buffer.from(a.glb), Buffer.from(b.glb))).toBe(0);
    for (const n of j.nodes) if (n.matrix) expect(n.matrix.every(Number.isFinite)).toBe(true);
    for (const v of j.accessors) expect(v.count).toBeGreaterThan(0);
  });
});

describe('wild plants and pine bark (#841)', () => {
  const pink: [number, number, number] = [0.26, 0.16, 0.27], top = (m: TriMesh) => m.pos.reduce((t, v, i) => (i % 3 === 1 ? Math.max(t, v) : t), 0);
  test('heather, a shrub and a tuft have colours that can be, whole triangles and their own height', () => {
    for (const [m, low, high] of [[heath(0.5, 1, pink, 1), 0.2, 0.45], [shrub(pink, 1), 0.7, 1.5], [tuft(1), 0.6, 1.05]] as const) {
      expect(Math.max(...new Set(m.idx))).toBeLessThan(m.pos.length / 3); expect(m.paint.every((v) => v >= 0 && v <= 1)).toBe(true); expect(m.pos.every(Number.isFinite)).toBe(true);
      expect(top(m)).toBeGreaterThan(low); expect(top(m)).toBeLessThan(high);
    }
    expect(heath(0.5, 1, pink, 1)).toEqual(heath(0.5, 1, pink, 1));
  });
  test('heather spreads far wider than it is drawn, with a ragged edge, and neighbours run together', () => {
    const one = carpet([{ at: [0, 0, 0], radius: 0.6 }]), two = carpet([{ at: [0, 0, 0], radius: 0.6 }, { at: [3.6, 0, 0], radius: 0.6 }]);
    const edge = Array.from({ length: 24 }, (_, k) => { let d = 0; while (d < 6 && one(Math.cos(k / 24 * 6.283) * d, Math.sin(k / 24 * 6.283) * d) > 0) d += 0.05; return d; });
    expect(Math.min(...edge)).toBeGreaterThan(0.6); expect(Math.max(...edge)).toBeGreaterThan(1.8); expect(Math.max(...edge) - Math.min(...edge)).toBeGreaterThan(0.3);
    expect(one(20, 20)).toBeLessThan(0); expect(two(1.8, 0)).toBeGreaterThan(one(1.8, 0));
  });
  test('it spreads on wild plots, less in a lawn there, and in a garden stays just where it was put', () => {
    const plant = (key: string, r: number, x: number) => { const m = box('hedge', [-r, -r, r, r, 0, 0.5], 'ground_item'); return { ...m, name: key, loc: [x, 6, 0] as [number, number, number] }; };
    const eye = { position: [0, -4, 1.6] as [number, number, number], target: [0, 6, 0.5] as [number, number, number], fov: 40, aspect: 1.6 };
    const spread = (on: string, ...more: any[]) => { const j = json(writeScene(gather([box(on, [-20, -20, 20, 20, -0.1, 0], 'ground'), ...more, plant('Ljung', 0.5, 0)]), assets, { eye }).glb);
      const dull = new Set(j.meshes.map((m: any, i: number) => (j.materials[m.primitives[0].material].pbrMetallicRoughness.roughnessFactor === 1 ? i : -1)).filter((i: number) => i >= 0));
      return j.nodes.filter((n: any) => n.name === 'leaf' && dull.has(n.mesh)).map((n: any) => Math.hypot(n.matrix?.[12] ?? 0, (n.matrix?.[14] ?? 0) + 6)); };
    expect(Math.max(...spread('grass'))).toBeGreaterThan(1.5); expect(Math.max(...spread('lawn'))).toBeLessThan(0.75);
    const inLawn = Math.max(...spread('grass', box('lawn', [-6, 0, 6, 12, 0, 0.02], 'ground_item')));        // a clearing on a wild plot: a smaller patch, not a ball
    expect(inLawn).toBeGreaterThan(0.75); expect(inLawn).toBeLessThan(Math.max(...spread('grass')));
  });
  test('a trunk is wrapped in bark that repeats where its own picture ends, and no triangle is lost', () => {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let y = 0; y < 5; y++) for (let k = 0; k <= 8; k++) { const a = k / 8 * 2 * Math.PI; pos.push(1 + 0.2 * Math.cos(a) - 1, y - 0.1, 0.2 * Math.sin(a)); uv.push(k / 8, y > 1 ? 1 + y / 5 : y / 5); }
    for (let y = 0; y < 4; y++) for (let k = 0; k < 8; k++) { const i = y * 9 + k; idx.push(i, i + 1, i + 9, i + 1, i + 10, i + 9); }
    const m = { pos: Float32Array.from(pos), nrm: new Float32Array(pos.length).fill(0.577), uv: Float32Array.from(uv), idx: Uint32Array.from(idx) }, w = wrapTrunk(m)!;
    expect(w.foot.idx.length + w.trunk.idx.length).toBe(m.idx.length); expect(w.trunk.idx.length).toBe(3 * 48);
    for (let i = 0; i < w.trunk.uv.length; i += 6) { const u = [w.trunk.uv[i]!, w.trunk.uv[i + 2]!, w.trunk.uv[i + 4]!]; expect(Math.max(...u) - Math.min(...u)).toBeLessThan(0.2); }        // nowhere smeared round the back
    expect(wrapTrunk({ ...m, uv: m.uv.map((v) => Math.min(1, v)) })).toBeNull();
  });
  test('a picture is toned without going over white', () => { const p = readPng(toned(writePng(1, 1, Uint8Array.of(100, 100, 200)), [1, 2, 4])).rgba; expect(p[0]).toBe(100); expect(p[1]).toBeGreaterThan(130); expect(p[2]).toBe(255); });
});

test('by open water the rock is bare all the way down, above the ground it lies on', () => {
  const pos: number[] = [], nrm: number[] = [], up = [0.3 / 1.044, 0, 1 / 1.044];
  for (let x = 0; x < 8; x += 0.5) for (let y = 0; y < 8; y += 0.5) for (const [a, b] of [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0], [0.5, 0.5], [0, 0.5]] as const) { pos.push(x + a, y + b, -0.3 * (x + a)); nrm.push(...up); }
  const rock = outcrops({ pos, nrm }, -2.2), near = Array.from({ length: rock.pos.length / 3 }, (_, i) => rock.pos.slice(i * 3, i * 3 + 3)).filter(([x]) => x! >= 6.5);
  expect(near.length).toBe(pos.filter((x, i) => i % 3 === 0 && x >= 6.5).length); expect(near.every(([x, , z]) => z! > -0.3 * x!)).toBe(true);
});
test('no made-up land lies across a lake between two far sides of the plot', () => {
  const land = (r: number[]) => gather([box('grass', [...r, -1, 0], 'ground')]).pieces, plot = [0, 0, 100, 100] as [number, number, number, number];
  const pieces = [...land([80, 0, 100, 20]), ...land([80, 80, 100, 100])], out = beyond(pieces, plot, 0).pos;
  expect(out.length).toBeGreaterThan(0); expect(Math.min(...out.filter((_, i) => i % 3 === 0))).toBeGreaterThan(-900); expect(out.some((x, i) => i % 3 === 0 && x > 0 && x < 60 && out[i + 1]! > 0 && out[i + 1]! < 100)).toBe(false);
});
test('by a lake on one side the land goes on behind the others; an island is left with water all round (#926)', () => {
  const plot = [0, 0, 100, 100] as [number, number, number, number], piece = (id: string, r: number[], z: number) => gather([box(id, [...r, z - 1, z], 'ground')]).pieces;
  const highest = (o: number[], on: (x: number, y: number) => boolean) => Math.max(-99, ...o.flatMap((x, i) => (i % 3 === 0 && on(x, o[i + 1]!) ? [o[i + 2]!] : [])));
  const lake = piece('pond', [0, 0, 40, 100], 0), one = beyond(piece('grass', [40, 0, 100, 100], 2), plot, 0, lake);
  expect(highest(one.pos, (x) => x > 500)).toBeGreaterThan(0.4); expect(one.mainland(600, 50)).toBeGreaterThan(0.4);
  expect(highest(one.pos, (x) => x < -100)).toBeLessThan(0); expect(one.mainland(-600, 50)).toBeNull();
  // two strips along the edge with the lake between them: no land over the water, none that goes on
  const strips = beyond([...piece('grass', [0, 60, 30, 100], 1), ...piece('grass', [70, 60, 100, 100], 1)], plot, 0, piece('pond', [30, 0, 70, 100], 0));
  expect(highest(strips.pos, (x, y) => x > 31 && x < 69 && y > 99 && y < 160)).toBe(-99); expect(strips.mainland(50, 600)).toBeNull(); expect(highest(strips.pos, (x, y) => Math.hypot(x, y) > 700)).toBeLessThan(0);
});
test('the land outside starts at the top of the ground, never at its underside (#926)', () => {
  // the underside is cut in other places than the top, as on a sloping plot
  const flat = (r: number[], z: number, up: boolean) => { const [a, b, c, d] = r as [number, number, number, number], t = [a, b, z, c, b, z, c, d, z, a, b, z, c, d, z, a, d, z]; return up ? t : [0, 6, 3, 9, 15, 12].flatMap((k) => t.slice(k, k + 3)); };
  const [top] = gather([box('grass', [0, 0, 100, 100, -1, 0], 'ground')]).pieces, pos = [...flat([0, 0, 100, 50], 5, true), ...flat([0, 50, 100, 100], 5, true), ...flat([0, 0, 100, 30], -2, false), ...flat([0, 30, 100, 100], -2, false)];
  const out = beyond([{ ...top!, pos, nrm: pos.map(() => 0) }], [0, 0, 100, 100], null).pos.filter((_, i) => i % 3 === 2);
  expect(Math.min(...out)).toBeCloseTo(5, 6); expect(Math.max(...out)).toBeCloseTo(5, 6);
});

describe('patterns in pictures (#839)', () => {
  test('every pattern a viewer draws is drawn, or is ground of its own', () => {
    const ground = new Set(['grass', 'lawn', 'gravel']);
    expect([...PATTERNS].filter((id) => !hasPattern(id) && !ground.has(id))).toEqual([]);
  });
  test('herringbone and lattice go on without a seam, and are not rows', () => {
    for (const id of ['herringbone', 'pavers_herringbone', 'lattice']) {
      const { width: w, height: h, rgba } = readPng(surface(id).color), at = (x: number, y: number) => rgba[(y * w + x) * 4]!;
      const step = (a: (i: number) => [number, number], b: (i: number) => [number, number]) => { let d = 0; for (let i = 0; i < w; i++) d += Math.abs(at(...a(i)) - at(...b(i))); return d / w; };
      const inside = Math.max(...[200, 300, 500, 700].flatMap((k) => [step((i) => [k, i], (i) => [k + 1, i]), step((i) => [i, k], (i) => [i, k + 1])]));
      expect(step((i) => [w - 1, i], (i) => [0, i])).toBeLessThan(inside * 1.6 + 1); expect(step((i) => [i, h - 1], (i) => [i, 0])).toBeLessThan(inside * 1.6 + 1);
      // a joint never runs straight across the picture, as it does between rows of boards or bricks
      const rows = Array.from({ length: h }, (_, y) => { let s = 0; for (let x = 0; x < w; x += 4) s += at(x, y); return s / (w / 4); }), all = rows.reduce((s, v) => s + v, 0) / h;
      expect(Math.min(...rows)).toBeGreaterThan(all * 0.7);
    }
    expect(surface('lattice').mean).toBeGreaterThan(0.85);
  });
});

test('every door stands at its full height, not the height the cut-open view gives it', async () => {
  const dir = 'examples/small-villa', { house } = loadHouse(readFileSync(`${dir}/house.yaml`, 'utf8'), { dir, lenient: true }), nodes = (await build(house, { readFile: modelReader(dir), lenient: true, modelOnly: true })).nodes;
  const doors: { stretch: number; built: number; shown: number }[] = [], tall = (n: SceneNode) => { const g = gather([{ ...n, loc: [0, 0, 0], children: [] }]).pieces.flatMap((p) => p.pos.filter((_, i) => i % 3 === 2)); return Math.max(...g); };
  const walk = (n: SceneNode) => { if (n.extras?.stretch && n.mesh) doors.push({ stretch: Number(n.extras.stretch), built: tall({ ...n, extras: { ...n.extras, stretch: 1 } }), shown: tall(n) }); (n.children ?? []).forEach(walk); };
  nodes.forEach(walk);
  expect(doors.some((d) => d.stretch > 1.2)).toBe(true);
  for (const d of doors) expect(d.shown).toBeCloseTo(d.built * d.stretch, 4);
  expect(Math.max(...doors.map((d) => d.shown))).toBeGreaterThan(1.9);
});

test('a triangle with a corner that is not a number is left out, the rest stays', () => {
  const n = box('brick', [0, 0, 1, 1, 0, 1], 'walls'), all = gather([n]).pieces[0]!.pos.length, g = [...n.mesh.groups.values()][0]!;
  g.pos[4] = NaN;
  const left = gather([n]).pieces[0]!;
  expect(left.pos.length).toBe(all - 9); expect(left.nrm.length).toBe(all - 9); expect(left.pos.every(Number.isFinite)).toBe(true);
});

test('open water reaches the horizon; a pond does not', () => {
  const lake = gather([box('pond', [0, 0, 40, 40, -1, 0], 'ground')]), pond = gather([box('pond', [0, 0, 3, 3, -1, 0], 'ground')]);
  expect(openWater(lake)).toBe(0); expect(openWater(pond)).toBeNull();
  const width = (g: typeof lake) => { const j = json(writeScene(g, assets).glb), n = j.nodes.find((x: { name: string }) => x.name === 'water'); return j.accessors[j.meshes[n.mesh].primitives[0].attributes.POSITION].max[0]; };
  expect(width(lake)).toBeGreaterThan(1000); expect(width(pond)).toBe(3);
});

test('large triangles are cut into small ones with the same area', () => {
  const nrm = [0, 0, 1, 0, 0, 1, 0, 0, 1], c = cut([0, 0, 0, 8, 0, 0, 0, 6, 0], nrm, 1.5);
  let area = 0;
  for (let i = 0; i < c.pos.length; i += 9) {
    const [ax, ay, , bx, by, , cx, cy] = c.pos.slice(i, i + 9) as number[]; area += Math.abs((bx! - ax!) * (cy! - ay!) - (cx! - ax!) * (by! - ay!)) / 2;
    expect(Math.max(Math.hypot(bx! - ax!, by! - ay!), Math.hypot(cx! - bx!, cy! - by!), Math.hypot(ax! - cx!, ay! - cy!))).toBeLessThanOrEqual(1.5);
  }
  expect(area).toBeCloseTo(24, 6);
});

test('a tree the photographer stands in is left out', () => {
  const g = { ...gather([box('brick', [0, 0, 1, 1, 0, 1], 'walls')]), trees: [{ kind: 'pine' as const, at: [10, 0, 0] as [number, number, number], height: 9, radius: 2, turn: 0 }] };
  expect(inTheWay(g, [9, 1, 2]).size).toBe(1); expect(inTheWay(g, [20, 0, 2]).size).toBe(0);
});

describe('foliage', () => {
  test('loose leaves are told apart and thinned; what is large stays as it was', () => {
    const m = leaves(400);
    expect(new Set(pieces(m)).size).toBe(400);
    const some = thin(m, { every: 4, wider: 2, upTo: 5, needles: false });
    expect(some.idx.length / 3).toBeGreaterThan(60); expect(some.idx.length / 3).toBeLessThan(140);
    expect(Math.hypot(some.pos[3]! - some.pos[0]!, some.pos[4]! - some.pos[1]!)).toBeCloseTo(0.2, 4);
    expect(thin(m, { every: 4, wider: 2, upTo: 0, needles: false }).pos).toEqual(m.pos);
  });
  test('triangles where the picture shows nothing are left out', () => {
    const m = leaves(2); m.uv.set([0.05, 0.1, 0.2, 0.1, 0.1, 0.8, 0.6, 0.1, 0.9, 0.1, 0.7, 0.8]);
    expect([...trim(m, { width: 2, height: 1, rgba: Uint8Array.of(255, 0, 0, 255, 0, 0, 0, 255) }).idx]).toEqual([0, 1, 2]);
  });
  test('a tree file reads back as it was written', () => {
    const t = { parts: [{ ...part(true), color: Uint8Array.of(1, 2, 3, 4, 5) }] };
    expect(unpackTree(packTree(t))).toEqual(t);
  });
});

test('pictures: PNGs read back, noise repeats at its edges, boards keep their light', () => {
  const rgb = Uint8Array.from({ length: 5 * 3 * 3 }, (_, i) => (i * 37) % 256), p = readPng(writePng(5, 3, rgb));
  expect([p.width, p.height]).toEqual([5, 3]); expect([...p.rgba].filter((_, i) => i % 4 < 3)).toEqual([...rgb]);
  const n = tileNoise(64, 4, 4, 2, 1); let step = 0, seam = 0;
  for (let y = 0; y < 64; y++) { seam = Math.max(seam, Math.abs(n[y * 64]! - n[y * 64 + 63]!)); for (let x = 1; x < 64; x++) step = Math.max(step, Math.abs(n[y * 64 + x]! - n[y * 64 + x - 1]!)); }
  expect(seam).toBeLessThanOrEqual(step * 1.05);
  expect(surface('boards').mean).toBeGreaterThan(0.6); expect(surface('boards')).toBe(surface('boards'));
});

test('the sun is taken out of the sky, and the sky turns with it', () => {
  const w = 256, h = 128, rgb = new Float32Array(w * h * 3).fill(0.5), at = (30 * w + 200) * 3; rgb.set([5000, 5000, 4000], at);
  const back = readHdr(writeHdr({ width: w, height: h, rgb }));
  expect(back.rgb[at]! / 5000).toBeCloseTo(1, 1); expect(back.rgb[0]).toBeCloseTo(0.5, 2);
  const s = splitSky(back);
  expect(Math.max(...s.dome.rgb)).toBeLessThan(0.6); expect(s.beam[0]).toBeGreaterThan(s.beam[2]); expect(s.sunHeight).toBeCloseTo(90 - 30.5 * 180 / h, 3);
  const marked = { width: 8, height: 1, rgb: Float32Array.from({ length: 24 }, (_, i) => Math.floor(i / 3)) };
  expect([...turnSky(marked, Math.PI / 2).rgb].filter((_, i) => i % 3 === 0)).toEqual([6, 7, 0, 1, 2, 3, 4, 5]);
});

test('only Macs with Apple silicon', () => { expect(unsupported('darwin', 'arm64')).toBeNull(); expect(unsupported('linux', 'x64')).toContain('preview'); });

test('the command refuses what it cannot do, before any work', async () => {
  const said: string[] = [], was = console.error; console.error = (s: string) => { said.push(String(s)); };
  try {
    const f = 'examples/small-villa/house.yaml';
    for (const a of [['--out', 'a.jpg'], ['--out', 'a.png', '--camera', '1,2'], ['--out', 'a.png', '--camera', '1,2,3'], ['--out', 'a.png', '--size', '9000x9000'], ['--out', 'a.png', '--view', 'x', '--building', 'y'], ['--out', 'a.png', '--date', '2026-06-21'], ['--out', 'package.json.png', '--nope']]) expect(await runPhoto([f, ...a])).toBe(2);
  } finally { console.error = was; }
  expect(said.length).toBe(7); expect(said.every((s) => s.startsWith('photo: '))).toBe(true);
});

test('every download has a checksum, each tree\'s pictures too', () => {
  const sums = [BLOODSHOT.sha256, DENOISER.sha256, SKY.sha256, ...Object.values(GROUNDS).flatMap((g) => g.sha256), ...Object.values(TREES).flatMap((t) => [t.gltf, t.geometry, ...Object.values(t.pictures)])];
  for (const s of sums) expect(s).toMatch(/^[0-9a-f]{64}$/);
  for (const t of Object.values(TREES)) expect(Object.keys(t.pictures)).toContain(t.shapes);
});

test('a renderer from an earlier version is said to need a new build, not that nothing is set up (#933)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-photo-'));
  try {
    expect(await notReady(dir)).toContain('not set up on this Mac yet');
    for (const f of [denoiserPath(dir), join(assetDir(dir), 'sky.json')]) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, ''); }
    expect(await notReady(dir)).toContain('has changed since it was built');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
