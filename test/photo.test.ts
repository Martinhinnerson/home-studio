// Realistic photos (#823) without the renderer or its downloads: the scene, the shot, the sky and the thinning of trees.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { build } from '../src/build.ts';
import { modelReader } from '../src/cli/model-files.ts';
import { runPhoto } from '../src/cli/photo.ts';
import { loadHouse } from '../src/core/index.ts';
import { Materials } from '../src/geom/materials.ts';
import { Mesh } from '../src/geom/mesh.ts';
import { readPng } from '../src/io/png-read.ts';
import { pieces, thin, trim, type TriMesh } from '../src/photo/foliage.ts';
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
const assets: PhotoAssets = { trees: { pine: tree, spruce: tree, leafy: tree }, grounds: { grass: ground, earth: ground, rock: ground, gravel: ground } };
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
