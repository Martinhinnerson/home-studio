// #640: a detached building's own foundation on its `buildings:` entry: the op, the figures, 3D, the check and
// what moving, copying, turning and deleting the building does to it.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageCommands, type EditCommand } from '../src/app/commands.ts';
import { History } from '../src/app/history.ts';
import { loadHouse } from '../src/core/index.ts';
import { terrainFindings } from '../src/core/inspect/terrain.ts';
import { runoffBarriers } from '../src/geom/runoff-barriers.ts';
import { analyseFoundation, buildingAlone } from '../src/geom/foundation.ts';
import { addBuildingFoundations } from '../src/geom/foundation-buildings.ts';
import { runFoundation } from '../src/cli/foundation.ts';
import { build } from '../src/build.ts';
import { Materials } from '../src/geom/materials.ts';

/** A house at z 0.3 and a garage 12 m east of it, on ground falling to the east. */
const TEXT = `house: T
site:
  grade: 0
  plot: [-10, -10, 40, 30]
  terrain:
    points:
      - {at: [0, 0], h: 0}
      - {at: [30, 0], h: -1.5}
      - {at: [30, 20], h: -1.5}
      - {at: [0, 20], h: 0}
floors:
  - id: ground
    z: 0.3
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
  - id: garage
    building: Garage
    z: 0.2
    walls:
      - {from: [20, 0], to: [26, 0], outer: true}
      - {from: [26, 0], to: [26, 5], outer: true}
      - {from: [26, 5], to: [20, 5], outer: true}
      - {from: [20, 5], to: [20, 0], outer: true}
    rooms:
      - {key: g, name: Garage, rects: [[20.1, 0.1, 25.9, 4.9]]}
`;
const house = (text = TEXT) => loadHouse(text, {}).house;
const run = (text: string, ...c: Record<string, unknown>[]) => stageCommands(text, c as EditCommand[]).document.toString();
const set = (fields: Record<string, unknown>, text = TEXT) => run(text, { op: 'foundation.set', building: 'Garage', ...fields });
const mine = (text: string) => { const b = buildingAlone(house(text), 'Garage'); return analyseFoundation(b.house, undefined, b.ground)!; };

describe("a detached building's foundation", () => {
  test('the op writes it on the buildings: entry, leaves the house alone and undoes by text', () => {
    const s = stageCommands(TEXT, [{ op: 'foundation.set', building: 'Garage', type: 'piers', spacing: 2 } as EditCommand]);
    const after = s.document.toString();
    expect(house(after).buildingFoundations).toEqual({ Garage: { type: 'piers', spacing: 2 } });
    expect(house(after).foundation).toBeUndefined();
    expect(house(after).floors[1]!.frame).toBeUndefined();
    const history = new History();                        // the editor's: one change, one step
    history.push(TEXT, 'foundation');
    expect(history.changes.length).toBe(1);
    expect(history.undo(after)).toBe(TEXT);
  });
  test('"house" and no building are the house; an unknown one is refused', () => {
    expect(house(run(TEXT, { op: 'foundation.set', building: 'house', slab: 0.2 })).foundation).toEqual({ type: 'slab', slab: 0.2 });
    expect(() => run(TEXT, { op: 'foundation.set', building: 'Shed', slab: 0.2 })).toThrow("there is no detached building 'Shed'; the buildings are Garage");
    expect(() => run(TEXT, { op: 'foundation.set', building: 3, slab: 0.2 })).toThrow('building is a detached building');
    expect(() => house(`${TEXT}buildings:\n  - {name: Garage, foundation: {type: moat}}\n`)).toThrow('buildings[0].foundation.type');
  });
  test('a second change and a removed key keep the comments', () => {
    const text = `${TEXT}buildings:\n  - name: Garage\n    foundation:\n      type: raised # kept\n      crawl: 0.5\n`;
    const after = set({ crawl: null, wall: '25 cm' }, text);
    expect(after).toContain('# kept');
    expect(house(after).buildingFoundations!.Garage).toEqual({ type: 'raised', wall: 0.25 });
  });
  test('its figures are its own, and the house does not count them', () => {
    const plain = analyseFoundation(house())!, both = house(set({ type: 'slab', slab: 0.4 }));
    expect(analyseFoundation(both)).toEqual(plain);
    const r = mine(set({ type: 'slab', slab: 0.4 }));
    expect(r.quantities.slab).toEqual({ thickness: 0.4, area: r.footprint.area, volume: Math.round(r.footprint.area * 0.4 * 1000) / 1000 });
    expect(mine(TEXT).quantities.slab.thickness).toBe(0.15);
  });
  test('a turned building stands where it is put: ground, doors and 3D in its own metres', () => {
    const straight = set({ type: 'slab' });
    const turned = run(straight, { op: 'building.turn', building: 'Garage', deg: 30 });
    expect(house(turned).floors[1]!.frame?.rot).toBe(30);
    expect(house(turned).buildingFoundations).toEqual(house(straight).buildingFoundations);
    expect(mine(turned).ground).not.toEqual(mine(straight).ground);
    const h = house(turned), floors = h.floors.map(() => ({ objects: [] as any[] }));
    addBuildingFoundations(h, floors as any, new Materials(h.materials, true));
    expect(floors.map((f) => f.objects.map((o) => o.name))).toEqual([[], ['Foundation Garage']]);
    expect(floors[1]!.objects[0].mesh.triangles()).toBeGreaterThan(0);
  });
  test('level and steps go with the building when it moves or settles; steps turn by its place', () => {
    const text = set({ type: 'stepped', level: 0.2, steps: [{ at: 23, level: -0.3 }] });
    const moved = house(run(text, { op: 'building.move', building: 'Garage', by: [4, 1] }));
    const dz = Math.round((moved.floors[1]!.z - 0.2) * 1000) / 1000;
    expect(dz).toBeLessThan(0);
    expect(moved.buildingFoundations!.Garage).toEqual({ type: 'stepped', level: Math.round((0.2 + dz) * 1000) / 1000, steps: [{ at: 27, level: -0.3 }] });
    const turned = house(run(text, { op: 'building.turn', building: 'Garage', deg: 90 }));
    expect(turned.floors[1]!.frame?.rot).toBe(90);
    expect(turned.buildingFoundations!.Garage!.steps).toEqual([{ at: 23, level: -0.3 }]);
    const settled = house(run(text, { op: 'building.settle', building: 'Garage', clearance: 1 }));
    expect(settled.buildingFoundations!.Garage!.level).toBe(settled.floors[1]!.z);
  });
  test('copy brings it, rename keeps it, delete and the last floor take it along', () => {
    const text = set({ type: 'piers' });
    const copy = house(run(text, { op: 'building.copy', building: 'Garage', name: 'Shed', by: [0, 10] }));
    expect(copy.buildingFoundations).toEqual({ Garage: { type: 'piers' }, Shed: { type: 'piers' } });
    expect(house(run(text, { op: 'building.set', building: 'Garage', name: 'Carport' })).buildingFoundations).toEqual({ Carport: { type: 'piers' } });
    expect(run(text, { op: 'building.delete', building: 'Garage' })).not.toContain('buildings:');
    expect(run(text, { op: 'floor.delete', floor: 'garage', force: true })).not.toContain('buildings:');
    expect(run(text, { op: 'building.set', floor: 'garage', building: null })).not.toContain('buildings:');
  });
  test('import brings it from the other file', () => {
    const other = set({ type: 'raised', crawl: 0.6 });
    const got = house(run(TEXT, { op: 'building.import', text: other, building: 'Garage', name: 'Shed', at: [10, 15] }));
    expect(got.buildingFoundations).toEqual({ Shed: { type: 'raised', crawl: 0.6 } });
  });
  test('settling the house takes its own level along, and leaves the building alone (#643)', () => {
    const text = set({ level: 0.2 }, run(TEXT, { op: 'foundation.set', type: 'raised', level: 0.3 }));
    const got = house(run(text, { op: 'building.settle', building: 'house', clearance: 1 }));
    expect(got.floors[0]!.z).not.toBe(0.3);
    expect(got.foundation!.level).toBeCloseTo(got.floors[0]!.z, 6);
    expect(got.buildingFoundations!.Garage!.level).toBe(0.2);
  });
  test('importing a whole house brings the foundation of the house, its level and steps moved along', () => {
    const other = run(TEXT, { op: 'foundation.set', type: 'stepped', axis: 'x', level: 0.3, steps: [{ at: 4, level: 0.1 }] });
    const got = house(run(TEXT, { op: 'building.import', text: other, name: 'Cottage', at: [10, 20] }));
    const f = got.buildingFoundations!.Cottage!, base = got.floors.find((x) => x.building === 'Cottage')!;
    expect(f.type).toBe('stepped');
    expect(f.level).toBeCloseTo(base.z, 3);                          // it was at the floor's height, and still is
    const west = (x: typeof base) => Math.min(...x.walls.map((w) => w.rect[0]));
    expect(west(base)).not.toBeCloseTo(west(house().floors[0]!), 1);
    expect(f.steps![0]!.at - west(base)).toBeCloseTo(4 - west(house().floors[0]!), 3);       // as far in from its west wall
    expect(got.foundation).toBeUndefined();
  });
  test('the check and the run-off read the building\'s own', () => {
    const floating = (text: string) => terrainFindings(house(text)).filter((f) => f.floor === 'garage' && /above the ground everywhere/.test(f.reason)).length;
    const high = TEXT.replace('    z: 0.2\n', '    z: 1.5\n');
    expect(floating(high)).toBe(1);
    expect(floating(set({ type: 'piers' }, high))).toBe(0);
    expect(runoffBarriers(house()).solid.length - runoffBarriers(house(set({ type: 'piers' }))).solid.length).toBeGreaterThan(0);
  });
  test('the command line lists each building with a foundation and the concrete of them all', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-bf-')), file = join(dir, 'house.yaml'), log = console.log;
    const out = (args: string[]) => { let s = ''; console.log = (x: string) => { s += x; }; try { expect(runFoundation([file, ...args])).toBe(0); } finally { console.log = log; } return s; };
    try {
      writeFileSync(file, TEXT);
      expect(out([])).not.toContain('building ');
      writeFileSync(file, set({ type: 'slab', slab: 0.4 }));
      const text = out([]), json = JSON.parse(out(['--json']));
      expect(text).toContain('building Garage:');
      expect(text).toContain('concrete in all foundations');
      expect(json.buildings.map((b: any) => b.building)).toEqual(['Garage']);
      expect(json.concreteTotal).toBeCloseTo(json.quantities.concrete + json.buildings[0].quantities.concrete, 2);
      expect(JSON.parse(out(['--building', 'garage', '--json'])).quantities.slab.thickness).toBe(0.4);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("the built model of a turned building", () => {
  test('its foundation hangs on the floor root that carries the frame', async () => {
    const turned = run(set({ type: 'slab' }), { op: 'building.turn', building: 'Garage', deg: 30 });
    const r = await build(house(turned), {} as any);
    const root = r.nodes.find((n) => n.extras?.floor === 'garage')!;
    expect(root.rot).toBe(30);
    const names = (n: any): string[] => [n.name, ...(n.children ?? []).flatMap(names)];
    expect(names(root)).toContain('Foundation Garage');
  });
});
