// The open model library (library/models/<id>/): each model builds, its glb and metadata match what its
// generator makes, its size is in its metadata, a house can place it and `library --json` lists it.
import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildAll, footprintOfGlb, generator, glbOf, ids, importedIds, infoOf, MODELS, sizeOf } from '../tools/library/build.ts';
import { readGlb } from '../src/io/glb-read.ts';
import { buildThing, type ThingContext } from '../src/geom/furniture.ts';
import { Materials } from '../src/geom/materials.ts';
import type { House, Item } from '../src/core/spec.ts';

const listed = async () => {
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'library', '--json']);
  expect(p.exitCode).toBe(0);
  return JSON.parse(p.stdout.toString());
};

/** The same model: the same materials and triangles in the same order. Not the same bytes: sin and cos may differ in their last
 *  digit from one kind of computer to another, and the files are made on one kind and checked on others. */
export function sameModel(a: Uint8Array, b: Uint8Array): boolean {
  if (Buffer.from(a).equals(Buffer.from(b))) return true;
  const [p, q] = [a, b].map((x) => readGlb(x, { name: 'm' }).nodes.flatMap((n) => [...n.mesh!.groups.values()]));
  const near = (x: ArrayLike<number>, y: ArrayLike<number>, by: number) => x.length === y.length && Array.prototype.every.call(x, (v: number, i: number) => Math.abs(v - y[i]!) <= by);
  return p!.length === q!.length && p!.every((g, i) => Bun.deepEquals(g.material, q![i]!.material) && near(g.pos, q![i]!.pos, 1e-5) && near(g.nrm, q![i]!.nrm, 0.01));
}

describe('library models', async () => {
  const all = await ids();
  test('the first two models exist', () => {
    expect(all).toContain('sofa-jattebo');
    expect(all).toContain('cabinet-blue');
  });

  for (const id of all) {
    describe(id, () => {
      test('builds, with a size close to the measured one', async () => {
        const g = await generator(id);
        const mesh = g.build();
        expect(mesh.triangles()).toBeGreaterThan(100);
        const size = sizeOf(mesh);
        const info = JSON.parse(await readFile(join(MODELS, id, 'model.json'), 'utf8'));
        expect(info.size).toEqual(size);
        expect(info.licence).toBe('CC0-1.0');
        expect(info.id).toBe(id);
        const { footprint: _, ...rest } = info;                          // the footprint comes from model.glb (below)
        expect(rest).toEqual(JSON.parse(JSON.stringify(infoOf(g, size))));
      });

      test('model.glb is what the generator makes now (run bun run library:build)', async () => {
        const g = await generator(id);
        const bytes = new Uint8Array(await readFile(join(MODELS, id, 'model.glb')));
        expect(sameModel(bytes, glbOf(g.build(), id))).toBe(true);
        const m = await readGlb(bytes, { name: id });
        const info = JSON.parse(await readFile(join(MODELS, id, 'model.json'), 'utf8'));
        const names = new Set<string>();
        let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
        for (const n of m.nodes) for (const grp of n.mesh.groups.values()) {
          names.add(grp.material.name);
          for (let i = 0; i < grp.pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], grp.pos[i + k]); hi[k] = Math.max(hi[k], grp.pos[i + k]); }
        }
        hi.forEach((v, k) => expect(Math.abs(v - lo[k] - info.size[k])).toBeLessThan(0.002));
        expect(lo[2]).toBeCloseTo(0, 3);                                   // stands on the floor
        for (const n of names) expect(info.roles[n]).toBeTruthy();         // every material has a role
      });
    });
  }

  test('every model\'s footprint in model.json and the index is what its model.glb gives (run bun run library:build, #529)', async () => {
    const index = JSON.parse(await readFile(join(MODELS, 'index.json'), 'utf8')) as { models: { id: string; footprint?: unknown }[] };
    for (const id of [...all, ...await importedIds()]) {
      const fp = footprintOfGlb(new Uint8Array(await readFile(join(MODELS, id, 'model.glb'))), id) ?? undefined;
      const info = JSON.parse(await readFile(join(MODELS, id, 'model.json'), 'utf8'));
      expect([id, info.footprint]).toEqual([id, fp]);
      expect([id, index.models.find(m => m.id === id)?.footprint]).toEqual([id, fp]);
    }
    const sofa = JSON.parse(await readFile(join(MODELS, 'sofa-jattebo', 'model.json'), 'utf8'));
    expect(sofa.footprint.length).toBeGreaterThan(1);                  // a corner sofa is not its box
  });

  test('library --json lists them under the Library category', async () => {
    const lib = await listed();
    for (const id of all) {
      const m = lib.models.find((x: { id: string }) => x.id === id);
      expect(m).toBeTruthy();
      expect(m.library).toBe('Library');
      expect(m.model).toBe('lib:' + id);
      expect(m.size).toHaveLength(3);
    }
  });

  test('a house file can place each one with `model: lib:<id>`, at its size, in its own paint', async () => {
    const house = { defaults: { furniture: 'library' }, site: { grade: -0.3, roofs: [], outdoor: [] }, floors: [], materials: {} } as unknown as House;
    const readFileLib = async (p: string) => new Uint8Array(await Bun.file(join(import.meta.dir, '../library', p.slice('library:'.length))).arrayBuffer());
    for (const id of all) {
      const info = JSON.parse(await readFile(join(MODELS, id, 'model.json'), 'utf8'));
      const ctx: ThingContext = { house, floor: null, z: 0, zBase: 0, ground: false, mats: new Materials(), readFile: readFileLib };
      const item: Item = { uid: 'ground:box:t', src: 'ground.furniture[0]', type: 'box', model: 'lib:' + id };
      const { nodes } = await buildThing(item, ctx);
      const bb = nodes[0].mesh!.bounds()!;
      [0, 1, 2].forEach(k => expect(bb.max[k] - bb.min[k]).toBeCloseTo(info.size[k], 2));
      const painted = await buildThing({ ...item, keep_materials: false, frame: '#aa0000', fabric: '#00aa00', material: '#0000aa' }, ctx);
      const colours = (n: typeof nodes) => [...n[0].mesh!.groups.keys()].map(m => m.color).sort().join();
      expect(colours(painted.nodes)).not.toBe(colours(nodes));         // the house's materials paint the roles
    }
  });

  // over 200 models: the usual 5 s is short when the machine is busy
  test('regenerating changes nothing', { timeout: 20_000 }, async () => {
    const before = await Promise.all(all.map(id => readFile(join(MODELS, id, 'model.glb'))));
    await buildAll();
    const after = await Promise.all(all.map(id => readFile(join(MODELS, id, 'model.glb'))));
    before.forEach((b, i) => expect(sameModel(b, after[i]!)).toBe(true));
  });

  test('another computer\'s last digit is the same model, a moved corner is not', async () => {
    const g = await generator('sofa-2-seat'), was = { sin: Math.sin, cos: Math.cos }, mac = glbOf(g.build(), 'm');
    let other: Uint8Array;
    try {
      let n = 0; const off = (f: (x: number) => number) => (x: number) => f(x) * (1 + ((n++ % 3) - 1) * 2 ** -40);
      Math.sin = off(was.sin); Math.cos = off(was.cos);
      other = glbOf(g.build(), 'm');
    } finally { Object.assign(Math, was); }
    expect(Buffer.from(mac).equals(Buffer.from(other))).toBe(false);
    expect(sameModel(mac, other)).toBe(true);
    const moved = g.build(), first = [...moved.groups.values()][0]!; first.pos[0]! += 0.001;
    expect(sameModel(mac, glbOf(moved, 'm'))).toBe(false);
  });

  // models that came in as a .glb (tools/library/import-glb.ts)
  describe('imported models', async () => {
    const imported = await importedIds();
    const readFileLib = async (p: string) => new Uint8Array(await Bun.file(join(import.meta.dir, '../library', p.slice('library:'.length))).arrayBuffer());
    test('the dehumidifier is there, and the index lists every one', async () => {
      expect(imported).toContain('dehumidifier');
      const index = JSON.parse(await readFile(join(MODELS, 'index.json'), 'utf8')).models.map((m: { id: string }) => m.id);
      for (const id of [...all, ...imported]) expect(index).toContain(id);
    });
    for (const id of imported) {
      test(`${id}: size, weight, licence, English names, no entity ids`, async () => {
        const bytes = new Uint8Array(await readFile(join(MODELS, id, 'model.glb')));
        const info = JSON.parse(await readFile(join(MODELS, id, 'model.json'), 'utf8'));
        expect(bytes.length).toBeLessThan(200_000);
        expect(info.triangles).toBeLessThan(10_000);
        expect(info.licence).toBe('CC0-1.0');
        expect(info.id).toBe(id);
        const m = await readGlb(bytes, { name: id });
        const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
        const names = new Set<string>();
        for (const n of m.nodes) for (const g of n.mesh.groups.values()) {
          names.add(g.material.name);
          for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], g.pos[i + k]); hi[k] = Math.max(hi[k], g.pos[i + k]); }
        }
        hi.forEach((v, k) => expect(Math.abs(v - lo[k] - info.size[k])).toBeLessThan(0.002));
        expect(lo[2]).toBeCloseTo(0, 3);
        for (const n of names) { expect(info.roles[n]).toBeTruthy(); expect(n).toMatch(/^[\x20-\x7e]+$/); expect(n).not.toMatch(/light\./); }
        expect(JSON.stringify(info)).not.toMatch(/light\.|sensor\.|binary_sensor\./);
      });
      test(`${id}: places at its size with its own materials, and a lamp link names its glow`, async () => {
        const house = { defaults: { furniture: 'library' }, site: { grade: -0.3, roofs: [], outdoor: [] }, floors: [], materials: {} } as unknown as House;
        const info = JSON.parse(await readFile(join(MODELS, id, 'model.json'), 'utf8'));
        const ctx: ThingContext = { house, floor: null, z: 0, zBase: 0, ground: false, mats: new Materials(), readFile: readFileLib };
        const item: Item = { uid: 'ground:box:t', src: 'ground.furniture[0]', type: 'box', model: 'lib:' + id, lamp: 'light.test_lamp' };
        const { nodes } = await buildThing(item, ctx);
        const bb = nodes[0].mesh!.bounds()!;
        [0, 1, 2].forEach(k => expect(bb.max[k] - bb.min[k]).toBeCloseTo(info.size[k], 2));
        const mats = [...nodes[0].mesh!.groups.keys()].map(x => x.name);
        if (info.roles.Glow) expect(mats).toContain('Glow light.test_lamp'); else expect(mats).not.toContain('Glow light.test_lamp');
        expect(mats).not.toContain('Glow');
      });
    }
  });
});
