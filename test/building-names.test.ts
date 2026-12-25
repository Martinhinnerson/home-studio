// What lists floors, storeys and areas tells the buildings apart (#604).
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { loadHouse, HouseDocument } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { writeIfc } from '../src/export/ifc.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { deriveEntities } from '../src/core/derived-entities.ts';
import { floorTitle } from '../src/core/outbuild.ts';
import { analyseFoundation, buildingAlone } from '../src/geom/foundation.ts';
import { applyCommands } from '../src/app/commands.ts';
import { COTTAGE } from './fixtures/building/cottage-text.ts';

const doc = HouseDocument.parse(COTTAGE);
applyCommands(doc, [{ op: 'building.copy', building: 'Cottage', name: 'Cottage 2', by: [0, 12] }] as any);
const text = doc.toString() + '\nha_entities: {house: [floor_area]}\n';
const { house } = loadHouse(text, { lenient: true });
const readFile = async (p: string) => new Uint8Array(await Bun.file(join(import.meta.dir, '..', p.startsWith('library:') ? `library/${p.slice(8)}` : p)).arrayBuffer());

test('three buildings in IFC, each with its own storeys and ground slab', async () => {
  const ifc = writeIfc(house, await build(house, { readFile, now: new Date(0) }), { name: 't', now: new Date(0) });
  expect([...ifc.matchAll(/=\s*IFCBUILDING\('[^']+',[^,]*,'([^']+)'/g)].map((m) => m[1]).slice(1)).toEqual(['Cottage', 'Cottage 2']);
  expect([...ifc.matchAll(/IFCSLAB\(.*BASESLAB/g)].length).toBe(3);
  expect(new Set([...ifc.matchAll(/=\s*IFC\w+\('([^']{22})'/g)].map((m) => m[1])).size).toBe([...ifc.matchAll(/=\s*IFC\w+\('([^']{22})'/g)].length);
});

test('floors of different buildings have different names in drawings and sensors', () => {
  const cottages = house.floors.filter((f) => f.building);
  expect(new Set(cottages.map(floorTitle)).size).toBe(cottages.length);
  expect(drawingSvg(house, { floor: cottages.at(-1)!.id }).floorName).toContain('Cottage 2');
  const area = deriveEntities(house, HouseDocument.parse(text).raw()).filter((e: any) => /floor_area$/.test(e.unique_id));
  expect(area.map((e: any) => e.name).sort()).toEqual(['Cottage 2 floor area', 'Cottage floor area', 'House floor area']);
  const [a, b] = area.filter((e: any) => /^Cottage/.test(e.name)).map((e: any) => e.state);
  expect(a).toBeGreaterThan(10);
  expect(a).toBe(b);
});

test("the main house's foundation leaves the cottages' doors out, and a cottage has its own", () => {
  const main = analyseFoundation(house)!, alone = buildingAlone(house, 'Cottage 2');
  const mine = analyseFoundation(alone.house, undefined, alone.ground)!;
  const of = (id: string) => house.floors.find((f) => f.id === id)!.building ?? null;
  expect(main.doors.every((d) => of(d.floor) === null)).toBe(true);
  expect(mine.doors.length).toBeGreaterThan(0);
  expect(mine.doors.every((d) => of(d.floor) === 'Cottage 2')).toBe(true);
});
