// Realistic photos (#823) without the renderer or its downloads: the scene, the shot, the sky and the thinning of trees.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { build } from '../src/build.ts';
import { modelReader } from '../src/cli/model-files.ts';
import { runPhoto } from '../src/cli/photo.ts';
import { loadHouse } from '../src/core/index.ts';
import { Materials } from '../src/geom/materials.ts';
import { Mesh } from '../src/geom/mesh.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { readPng } from '../src/io/png-read.ts';
import { pieces, thin, trim, type TriMesh } from '../src/photo/foliage.ts';
import { grow, Ground, inSight, outcrops, RINGS, rockAt, scatter, sward } from '../src/photo/grass.ts';
import { tileNoise, writePng } from '../src/photo/image.ts';
import { surface } from '../src/photo/patterns.ts';
import { cut, gather, openWater, writeScene, type PhotoAssets } from '../src/photo/scene.ts';
import { unsupported } from '../src/photo/setup.ts';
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
