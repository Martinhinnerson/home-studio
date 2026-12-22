// Floor build-up layers (#37): the layered parts stack down from the floor's level, the slab check
// warns, a room's and a zone's build-up win where they lie, IFC gets layer sets, floor.set and
// room.set write them, and a house without a build-up builds exactly as before.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODEL, buildModel } from './model-helpers.ts';
import { boundsOf } from './site-ref.ts';
import { buildupWarnings } from '../src/core/buildup.ts';
import { buildupRegions } from '../src/geom/buildup.ts';
import { writeIfc } from '../src/export/ifc.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';

const TEXT = readFileSync(join(MODEL, 'buildup.yaml'), 'utf8');
const area = (polys: number[][][]) => polys.reduce((s, p) => {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length]; a += x0 * y1 - x1 * y0; }
  return s + a / 2;
}, 0);
const layers = (m: Awaited<ReturnType<typeof buildModel>>, id: string) => m.nodes.filter((n) => n.extras?.role === 'floor_layer' && n.extras.buildup === id);
const hash = async (raw: unknown) => {
  const r = await build(normalize(raw), { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
  return createHash('sha1').update(writeHouseGlb(r)).update(JSON.stringify(r.twin)).update(JSON.stringify(r.building)).digest('hex');
};

describe('floor build-up (#37)', () => {
  test('one part per layer, stacked down from the floor level, named and with extras', async () => {
    const m = await buildModel('buildup.yaml');
    const fl = layers(m, 'floor');
    expect(fl.map((n) => n.name)).toEqual(['Build-up Upper: Oak parquet', 'Build-up Upper: Screed', 'Build-up Upper: Insulation', 'Build-up Upper: Concrete slab']);
    expect(fl.map((n) => n.extras!.layer)).toEqual([0, 1, 2, 3]);
    expect(fl.every((n) => n.extras!.layers === 4)).toBe(true);
    const spans = fl.map((n) => { const b = boundsOf(n); return [+(b.min[2] - 2.8).toFixed(4), +(b.max[2] - 2.8).toFixed(4)]; });
    expect(spans).toEqual([[-0.015, 0], [-0.065, -0.015], [-0.1, -0.065], [-0.3, -0.1]]);
    // the layers' materials
    const mats = fl.map((n) => [...n.mesh!.groups.values()].map((g) => g.material.name));
    expect(mats.map((x) => x[0])).toEqual(['Oak', 'Screed', 'Insulation', 'Concrete']);
    // the bottom meets the ceiling of the floor under it
    expect(boundsOf(fl[3]).min[2]).toBeCloseTo(2.5, 6);
  });

  test('a room overrides the floor, a zone overrides both', async () => {
    const m = await buildModel('buildup.yaml');
    const regs = buildupRegions(m.house.floors[1]);
    expect(regs.map((r) => r.id)).toEqual(['floor', 'room:bath', 'zone:0']);
    const by = Object.fromEntries(regs.map((r) => [r.id, area(r.polys)]));
    expect(by['room:bath']).toBeCloseTo(18, 6);       // 3 x 6
    expect(by['zone:0']).toBeCloseTo(4, 6);           // 2 x 2, out of the living room
    expect(by.floor).toBeCloseTo(26, 6);              // 5 x 6 less the zone
    expect(layers(m, 'room:bath').map((n) => n.extras!.layer_name)).toEqual(['Tiles', 'Screed', 'Membrane', 'Insulation', 'Concrete slab']);
    expect(layers(m, 'zone:0').length).toBe(3);
    expect(layers(m, 'zone:0')[0].extras!.src).toBe('upper.buildup_zones[0]');
    // "5 mm" is read as a length
    expect(m.house.floors[1].buildup_zones![0].buildup[0].thickness).toBeCloseTo(0.005, 9);
    // the ground floor has none
    expect(buildupRegions(m.house.floors[0])).toEqual([]);
    // twin.json: additive, per floor
    const tw = (m.result.twin as any).floors;
    expect(tw.ground.buildup).toBeUndefined();
    expect(tw.upper.buildup.map((b: any) => [b.id, b.total])).toEqual([['floor', 0.3], ['room:bath', 0.3], ['zone:0', 0.3]]);
    expect(tw.upper.buildup[0].layers[3]).toMatchObject({ name: 'Concrete slab', top: -0.1, bottom: -0.3, object: 'Build-up Upper: Concrete slab' });
  });

  test('layers that do not fill the slab between the floors are a warning; levels stay', () => {
    const raw = HouseDocument.parse(TEXT).raw();
    expect(buildupWarnings(normalize(raw))).toEqual([]);
    raw.floors[1].rooms[1].buildup[1].thickness = 0.1;      // the bathroom 4 cm too thick
    const warnings: string[] = [];
    const h = normalize(raw, { warnings });
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain('upper.rooms[1].buildup');
    expect(warnings[0]).toContain('34 cm');
    expect(warnings[0]).toContain('30 cm');
    expect(h.floors[1].z).toBe(2.8);
    expect(() => normalize({ ...raw, floors: [raw.floors[0], { ...raw.floors[1], buildup: [{ name: 'x', thickness: -1 }] }] })).toThrow(/thickness/);
    expect(() => normalize({ ...raw, floors: [raw.floors[0], { ...raw.floors[1], buildup_zones: [{ points: [[0, 0], [4, 0], [1, 1], [0, 4]], buildup: [{ name: 'a', thickness: 0.3 }] }] }] })).toThrow(/convex/);
  });

  test('IFC: the slabs get layer sets', async () => {
    const m = await buildModel('buildup.yaml');
    const ifc = writeIfc(m.house, m.result, { name: 'buildup', now: new Date(0) });
    expect((ifc.match(/IFCMATERIALLAYERSETUSAGE\(/g) ?? []).length).toBe(3);
    expect((ifc.match(/IFCMATERIALLAYER\(/g) ?? []).length).toBe(4 + 5 + 3);
    expect(ifc).toContain("IFCMATERIALLAYERSET((");
    expect(ifc).toContain("'Oak parquet'");
    expect(ifc).toContain("'Slab Bathroom'");
    expect(ifc).toContain("'Slab Renovated corner'");
    expect(ifc).toMatch(/IFCMATERIALLAYERSETUSAGE\(#\d+,\.AXIS3\.,\.NEGATIVE\.,0\.,\$\)/);
  });

  test('floor.set and room.set write a build-up', () => {
    const doc = HouseDocument.parse(TEXT);
    applyCommands(doc, [{ op: 'floor.set', floor: 'ground', buildup: [{ name: 'Slab on grade', thickness: '15 cm' }] } as EditCommand]);
    expect(doc.raw().floors[0].buildup).toEqual([{ name: 'Slab on grade', thickness: 0.15, material: 'concrete' }]);
    applyCommands(doc, [{ op: 'room.set', room: 'bath', floor: 'upper', buildup: null } as EditCommand]);
    expect(doc.raw().floors[1].rooms[1].buildup).toBeUndefined();
    applyCommands(doc, [{ op: 'room.set', room: 'hall', floor: 'ground', buildup: [{ name: 'Tiles', thickness: 0.15, material: 'tiles' }] } as EditCommand]);
    expect(doc.raw().floors[0].rooms[0].buildup[0].name).toBe('Tiles');
    expect(() => applyCommands(doc, [{ op: 'room.set', room: 'hall', floor: 'ground', buildup: [{ thickness: 1 }] } as EditCommand])).toThrow(/name/);
    applyCommands(doc, [{ op: 'floor.set', floor: 'upper', buildup_zones: [{ rect: [0, 0, 1, 1], buildup: [{ name: 'A', thickness: 0.3 }] }] } as EditCommand]);
    expect(doc.raw().floors[1].buildup_zones).toEqual([{ rect: [0, 0, 1, 1], buildup: [{ name: 'A', thickness: 0.3, material: 'concrete' }] }]);
    applyCommands(doc, [{ op: 'floor.set', floor: 'upper', buildup: null } as EditCommand]);
    expect(doc.raw().floors[1].buildup).toBeUndefined();
  });

  test('without a build-up the build is identical', async () => {
    const raw = HouseDocument.parse(TEXT).raw();
    const plain = structuredClone(raw);
    delete plain.floors[1].buildup; delete plain.floors[1].buildup_zones; delete plain.floors[1].rooms[1].buildup;
    // the same house written without the keys, and with them null, build the same
    const nulls = structuredClone(plain);
    nulls.floors[1].buildup = null; nulls.floors[1].rooms[1].buildup = null; nulls.floors[1].buildup_zones = [];
    const a = await hash(plain), b = await hash(nulls);
    expect(b).toBe(a);
    const r = await build(normalize(plain), { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
    expect(JSON.stringify(r.building)).not.toContain('buildup');
    expect(JSON.stringify(r.twin)).not.toContain('buildup');
  });
});
