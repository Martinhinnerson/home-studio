// Garden features on a sloped ground (#155): lawns, paths and beds drape on the terrain at their layer offset,
// fence posts stand on it, a deck's top is flat over the highest ground under it with its sides down to the
// ground, a pond's water lies at the lowest ground round it, and garden things and canopy posts stand on the
// ground. Without terrain nothing changes.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import type { House, SiteFeature } from '../src/core/spec.ts';
import { build } from '../src/build.ts';
import { Materials } from '../src/geom/materials.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { buildFeature, fencePosts, footprint, shapeOf } from '../src/geom/site-features.ts';
import { groundAt, solveTerrain, type TerrainGrid } from '../src/geom/terrain.ts';
import { cellPieces, highestUnder, lowestOnOutline } from '../src/geom/terrain-drape.ts';
import type { P } from '../src/geom/site-shape.ts';
import { writeGlb } from '../src/export/glb.ts';

const FIX = join(import.meta.dir, 'fixtures/terrain/garden.yaml');
const garden = (): House => loadHouse(readFileSync(FIX, 'utf8')).house;
const read = { readFile: async () => new Uint8Array() };

/** Every vertex of a node, in house coordinates. */
function verts(n: SceneNode): [number, number, number][] {
  const l = n.loc ?? [0, 0, 0], out: [number, number, number][] = [];
  for (const g of n.mesh!.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i] + l[0], g.pos[i + 1] + l[1], g.pos[i + 2] + l[2]]);
  return out;
}
const feature = (h: House, id: string): SiteFeature => h.site.features!.find((f) => f.uid === id)!;
const node = (h: House, id: string): SceneNode => buildFeature(h, feature(h, id), new Materials(h.materials))[0];

/** The ground sampled densely along a closed outline: [lowest, highest]. */
function sampled(g: TerrainGrid, o: P[]): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < o.length; i++) {
    const a = o[i], b = o[(i + 1) % o.length];
    for (let t = 0; t <= 1; t += 0.005) { const z = groundAt(g, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t); lo = Math.min(lo, z); hi = Math.max(hi, z); }
  }
  return [lo, hi];
}

describe('garden features on a sloped ground', () => {
  const h = garden(), g = solveTerrain(h.site)!;

  test('the fixture slopes', () => {
    expect(g).not.toBeNull();
    expect(Math.max(...g.h) - Math.min(...g.h)).toBeGreaterThan(2);
  });

  test("a lawn's vertices lie at the ground plus its offset", () => {
    const vs = verts(node(h, 'lawn'));
    expect(vs.length).toBeGreaterThan(1000);
    let worst = 0, lo = Infinity, hi = -Infinity;
    for (const [x, y, z] of vs) { worst = Math.max(worst, Math.abs(z - (groundAt(g, x, y) + 0.01))); lo = Math.min(lo, z); hi = Math.max(hi, z); }
    expect(worst).toBeLessThan(1e-5);
    expect(hi - lo).toBeGreaterThan(1.5);
  });

  test('a path follows the slope: its top at the ground plus its offset, its sides down below it', () => {
    const n = node(h, 'front-path'), l = n.loc!;
    let tops = 0, lo = Infinity, hi = -Infinity;
    for (const q of n.mesh!.groups.values()) for (let i = 0; i < q.pos.length; i += 3) {
      const [x, y, z] = [q.pos[i] + l[0], q.pos[i + 1] + l[1], q.pos[i + 2] + l[2]], d = z - groundAt(g, x, y);
      expect(d).toBeGreaterThan(-0.06 - 1e-5);
      expect(d).toBeLessThan(0.03 + 1e-5);
      if (q.nrm[i + 2] > 0.5) { tops++; expect(d).toBeCloseTo(0.03, 5); lo = Math.min(lo, z); hi = Math.max(hi, z); }
    }
    expect(tops).toBeGreaterThan(100);
    expect(hi - lo).toBeGreaterThan(0.3);
  });

  test('every piece of a draped triangle lies in one of the ground mesh\'s triangles', () => {
    const pieces = cellPieces(g, [[0.1, 0.2, 0], [3.3, 0.4, 0], [1.2, 2.9, 0]]);
    expect(pieces.length).toBeGreaterThan(10);
    for (const p of pieces) {
      const cx = p.reduce((s, v) => s + v[0], 0) / p.length, cy = p.reduce((s, v) => s + v[1], 0) / p.length;
      const i = Math.floor((cx - g.x0) / g.step), j = Math.floor((cy - g.y0) / g.step);
      const below = (cx - g.x0) / g.step - i > (cy - g.y0) / g.step - j;      // south-east of the cell's diagonal
      for (const [x, y] of p) {
        const u = (x - g.x0) / g.step - i, v = (y - g.y0) / g.step - j;
        expect(u).toBeGreaterThan(-1e-6); expect(u).toBeLessThan(1 + 1e-6);
        expect(v).toBeGreaterThan(-1e-6); expect(v).toBeLessThan(1 + 1e-6);
        expect(below ? u - v > -1e-6 : u - v < 1e-6).toBe(true);
      }
    }
  });

  test("fence posts stand on the ground, and the gate's leaf hangs level from the higher end", async () => {
    const f = feature(h, 'back-fence'), vs = verts(node(h, 'back-fence'));
    const posts = fencePosts(f);
    expect(posts.length).toBeGreaterThan(20);
    for (const p of posts) {
      const near = vs.filter(([x, y]) => Math.hypot(x - p[0], y - p[1]) < 0.065);
      expect(Math.min(...near.map((v) => v[2]))).toBeCloseTo(groundAt(g, p[0], p[1]) - 0.05, 5);
    }
    const r = await build(h, read);
    const gate = r.nodes[0].children!.find((n) => n.name === 'Garden gate')!;
    expect(gate.loc![2]).toBeGreaterThan(h.site.grade + 0.5);
  });

  test("a deck's top is flat at the highest ground under it plus its height; its sides reach the ground", () => {
    for (const id of ['deck', 'terrace']) {
      const f = feature(h, id), o = shapeOf(f), vs = verts(node(h, id));
      const hi = highestUnder(g, o);
      expect(hi).toBeGreaterThanOrEqual(sampled(g, o)[1] - 1e-6);
      const top = hi + f.z + (f.height ?? 0);
      expect(Math.max(...vs.map((v) => v[2]))).toBeCloseTo(top, 6);
      // the outline's corners: the top there, and the bottom of the side 5 cm into the ground
      for (const [x, y] of o) {
        const at = vs.filter((v) => Math.hypot(v[0] - x, v[1] - y) < 1e-6).map((v) => v[2]);
        expect(Math.max(...at)).toBeCloseTo(top, 6);
        expect(Math.min(...at)).toBeCloseTo(groundAt(g, x, y) - 0.05, 5);
      }
    }
  });

  test('a floor-level terrace below the ground is a thin upward slab at its level; a floor-level deck above it has sides down to the ground', () => {
    const pts: P[] = [[1, 8.15], [9, 8.15], [9, 11.5], [1, 11.5]];
    const make = (src: House, id: string, type: 'deck' | 'terrace', z: number): SiteFeature => ({ ...feature(src, 'deck'), uid: id, id, type, points: pts, z, level: 'ground', height: 0, steps: undefined } as SiteFeature);
    const check = (src: House, grid: TerrainGrid | null) => {
      const low = make(src, 'low', 'terrace', -3), high = make(src, 'high', 'deck', 3);
      const lo = verts(buildFeature(src, low, new Materials(src.materials))[0]);
      expect(lo.length).toBeGreaterThan(0);
      expect(Math.max(...lo.map((v) => v[2]))).toBeCloseTo(-3, 6);
      expect(Math.min(...lo.map((v) => v[2]))).toBeLessThan(-3);
      const hi = verts(buildFeature(src, high, new Materials(src.materials))[0]);
      expect(Math.max(...hi.map((v) => v[2]))).toBeCloseTo(3, 6);
      for (const [x, y] of pts) {
        const at = hi.filter((v) => Math.hypot(v[0] - x, v[1] - y) < 1e-6).map((v) => v[2]);
        expect(Math.max(...at)).toBeCloseTo(3, 6);
        expect(Math.min(...at)).toBeCloseTo((grid ? groundAt(grid, x, y) : src.site.grade) - 0.05, 5);
      }
    };
    check(h, g);
    check(loadHouse(readFileSync(FIX, 'utf8').replace(/  terrain:[\s\S]*?    tension: 0.35\n/, '')).house, null);
  });

  test("a pond's water lies at the lowest ground on its outline; its sides rise to the ground", () => {
    const f = feature(h, 'pond'), o = footprint(f)[0];
    const lo = lowestOnOutline(g, o);
    expect(lo).toBeLessThanOrEqual(sampled(g, o)[0] + 1e-6);
    expect(lo).toBeGreaterThan(sampled(g, o)[0] - 1e-3);
    const n = node(h, 'pond'), l = n.loc!;
    const water = [...n.mesh!.groups.values()].find((q) => q.material.key === f.material)!;
    for (let i = 2; i < water.pos.length; i += 3) expect(water.pos[i] + l[2]).toBeCloseTo(lo + f.z - 0.1, 6);
    // the sides' tops at the outline's corners are at the ground there
    const soil = [...n.mesh!.groups.values()].find((q) => q.material.key === 'soil')!;
    for (const [x, y] of o) {
      let top = -Infinity;
      for (let i = 0; i < soil.pos.length; i += 3) if (Math.hypot(soil.pos[i] + l[0] - x, soil.pos[i + 1] + l[1] - y) < 1e-6) top = Math.max(top, soil.pos[i + 2] + l[2]);
      expect(top).toBeCloseTo(groundAt(g, x, y), 5);
    }
  });

  test('a garden thing and the canopy posts stand on the ground', async () => {
    const r = await build(h, read);
    const all: SceneNode[] = [];
    const walk = (n: SceneNode) => { all.push(n); n.children?.forEach(walk); };
    r.nodes.forEach(walk);
    const tree = all.find((n) => n.name === 'Apple tree')!;
    expect(tree.loc![2]).toBeCloseTo(groundAt(g, -4, 3), 6);
    const posts = all.find((n) => n.name === 'Carport posts')!;
    const at = h.site.roofs!.find((q) => q.name === 'Carport')!.posts!.at;
    expect(at.length).toBeGreaterThan(3);
    const vs = verts(posts);
    for (const [x, y] of at) {
      const foot = Math.min(...vs.filter((v) => Math.abs(v[0] - x) < 0.07 && Math.abs(v[1] - y) < 0.07).map((v) => v[2]));
      const corners = [[-0.06, -0.06], [0.06, -0.06], [0.06, 0.06], [-0.06, 0.06]].map(([u, v]) => groundAt(g, x + u, y + v));
      expect(foot).toBeCloseTo(Math.min(...corners), 6);
    }
  });
});

describe('without terrain', () => {
  test('the garden fixture builds the same with no terrain or a terrain without controls', async () => {
    const src = readFileSync(join(import.meta.dir, 'fixtures/site/garden.yaml'), 'utf8');
    const empty = src.replace('  ground: grass\n', '  ground: grass\n  terrain: {points: [], lines: []}\n');
    expect(empty).not.toBe(src);
    const glb = async (text: string) => {
      const h = loadHouse(text).house;
      return Buffer.from(writeGlb((await build(h, { ...read, now: new Date(0) })).nodes)).toString('base64');
    };
    expect(await glb(empty)).toBe(await glb(src));
  });

  test('a flat terrain (zero corners) puts every feature where the flat build does', async () => {
    const src = readFileSync(join(import.meta.dir, 'fixtures/site/garden.yaml'), 'utf8');
    const flat = loadHouse(src).house;
    const level = loadHouse(src.replace('  ground: grass\n', '  ground: grass\n  terrain: {corners: [0, 0, 0, 0]}\n')).house;
    expect(solveTerrain(level.site)).not.toBeNull();
    const mats = new Materials(flat.materials);
    for (const f of flat.site.features!) {
      if (f.level) continue;
      const a = buildFeature(flat, f, mats), b = buildFeature(level, level.site.features!.find((q) => q.uid === f.uid)!, mats);
      expect(b.length).toBe(a.length);
      a.forEach((n, i) => {
        const ba = n.mesh!.bounds()!, bb = b[i].mesh!.bounds()!;
        for (let k = 0; k < 3; k++) {
          expect(bb.min[k] + b[i].loc![k]).toBeCloseTo(ba.min[k] + n.loc![k], 5);
          expect(bb.max[k] + b[i].loc![k]).toBeCloseTo(ba.max[k] + n.loc![k], 5);
        }
      });
    }
  });
});
