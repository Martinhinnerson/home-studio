import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/app/document.ts';
import { floorWalls, setFinish } from '../src/app/edits.ts';
import { houseFile, houseFolders } from '../src/app/server.ts';
import { wallUnder } from '../src/app/snap.ts';
import { WALL_PARTS } from '../src/app/three-scene.ts';
import { hashWire, toWire, wireRoots } from '../src/app/wire.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const LIB = resolve(import.meta.dir, '..', 'library');
const readFrom = (dir: string) => async (p: string) =>
  new Uint8Array(await readFile(p.startsWith('library:') ? join(LIB, p.slice(8)) : resolve(dir, p)));

const TEXT = `house: Test
floors:
  - id: ground
    name: Ground floor
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, openings: [{type: window, offset: 2, width: 1.2}, {type: door, offset: 6, name: Front}]}
      - {from: [10, 0], to: [10, 8], outer: true}
      - {from: [10, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
      - [4, 0, 4, 8]
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 4, 8]]}
    furniture:
      - {type: sofa, at: [2, 1], size: [2, 0.9], name: Sofa}
  - id: upper
    name: Upper floor
    z: 2.7
    walls:
      - {from: [0, 0], to: [10, 0], outer: true}
      - {from: [10, 0], to: [10, 8], outer: true}
      - {from: [10, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
`;
const none = readFrom(import.meta.dir);

function all(n: SceneNode, out: SceneNode[] = []): SceneNode[] {
  out.push(n);
  for (const c of n.children ?? []) all(c, out);
  return out;
}

describe('the editor on build()', () => {
  test('only the floors whose model changed are sent again', async () => {
    const d = HouseDocument.parse(TEXT);
    const sent = new Map<string, string>();
    const a = wireRoots((await build(d.house(), { readFile: none })).nodes, sent);
    expect(a.map((r) => r.key)).toEqual(['ground', 'upper']);
    expect(a.every((r) => r.node)).toBe(true);
    const b = wireRoots((await build(d.house(), { readFile: none })).nodes, sent);
    expect(b.map((r) => !!r.node)).toEqual([false, false]);
    expect(b.map((r) => r.hash)).toEqual(a.map((r) => r.hash));
    setFinish(d, 'upper.walls[0]', 'n', '#112233');
    const c = wireRoots((await build(d.house(), { readFile: none })).nodes, sent);
    expect(c.map((r) => !!r.node)).toEqual([false, true]);
  });

  test('the house crosses to the worker (structured clone) and the model comes back whole', async () => {
    const house = HouseDocument.parse(TEXT).house();
    expect(structuredClone(house)).toEqual(house);
    const r = await build(house, { readFile: none });
    const w = toWire(r.nodes[0]);
    const back = structuredClone(w);
    expect(hashWire(back)).toBe(hashWire(w));
  });

  test('every object that shows can be picked: src or uid, else a wall part found by position', async () => {
    const d = HouseDocument.parse(TEXT);
    const r = await build(d.house(), { readFile: none });
    const roles = new Set<string>();
    for (const root of r.nodes) for (const c of root.children ?? []) {
      if (c.extras?.exterior) continue;
      for (const n of all(c)) {
        const x = n.extras ?? {};
        if (!n.mesh || n.mesh.empty || x.src || x.uid) continue;
        roles.add(String(x.role));
      }
    }
    for (const role of roles) expect(WALL_PARTS.has(role) || ['ground', 'ceiling', 'ceiling_low', 'base_slab'].includes(role)).toBe(true);
    // a point on each wall's face finds that wall
    const raw = d.raw();
    for (const fi of [0, 1]) {
      const walls = floorWalls(raw, fi);
      for (const w of walls) {
        const mx = (w.from[0] + w.to[0]) / 2, my = (w.from[1] + w.to[1]) / 2;
        const L = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
        const nx = -(w.to[1] - w.from[1]) / L, ny = (w.to[0] - w.from[0]) / L;
        for (const s of [1, -1]) {
          const p: [number, number] = [mx + s * nx * (w.thickness / 2), my + s * ny * (w.thickness / 2)];
          expect(wallUnder(p, walls)?.wall.src).toBe(w.src);
        }
      }
    }
  });

  test('the cut: the walls above it are their own objects (upper), so the editor only hides them', async () => {
    const r = await build(HouseDocument.parse(TEXT).house(), { readFile: none });
    const objs = all(r.nodes[0]);
    const below = objs.filter((n) => n.extras?.role === 'walls');
    const upper = objs.filter((n) => n.extras?.upper === 1 && n.extras?.role === 'wall_upper');
    expect(below.length).toBeGreaterThan(0);
    expect(upper.length).toBeGreaterThan(0);
    const cut = HouseDocument.parse(TEXT).house().floors[0].cut;
    for (const n of below) expect(n.mesh!.bounds()!.max[2]).toBeLessThanOrEqual(cut + 1e-3);
  });

  // by the home folder, as elsewhere: a path beside the checkout is not there in worktrees and checkpoint's copy
  const ex = join(homedir(), 'Projects/ha-home-studio/examples');
  test.skipIf(!existsSync(ex))('the example houses build with build() (needs the ha-home-studio checkout)', async () => {
    for (const [name, dir] of houseFolders(ex)) {
      const text = await readFile(join(dir, 'house.yaml'), 'utf8');
      const r = await build(HouseDocument.parse(text).house({ dir }), { readFile: readFrom(dir) });
      expect(r.nodes.length, name).toBeGreaterThan(0);
    }
  });
});

describe('the dev server', () => {
  test('extra house folders are offered by name, read only inside them', () => {
    const base = mkdtempSync(join(tmpdir(), 'hs-'));
    const ex = join(base, 'examples');
    mkdirSync(join(ex, 'villa'), { recursive: true });
    writeFileSync(join(ex, 'villa', 'house.yaml'), 'house: v\n');
    mkdirSync(join(base, 'mine', 'villa'), { recursive: true });
    writeFileSync(join(base, 'mine', 'villa', 'house.yaml'), 'house: m\n');
    mkdirSync(join(base, 'empty'));
    const h = houseFolders(ex, [join(base, 'mine', 'villa'), join(base, 'empty')]);
    expect([...h.keys()]).toEqual(['villa', 'mine-villa']);
    expect(houseFile('mine-villa/house.yaml', h)).toBe(join(base, 'mine', 'villa', 'house.yaml'));
    expect(houseFile('mine-villa/../../examples/villa/house.yaml', h)).toBeNull();
    expect(houseFile('mine-villa/%2e%2e/%2e%2e/x', h)).toBeNull();
    expect(houseFile('nope/house.yaml', h)).toBeNull();
  });
});
