// Task #368: the roof level, the last entry of floors (`kind: roof`) holding every roof. The old
// site.roofs / site.roof still load and build the same; commands work on the level; migrate moves them.
import { expect, test, describe } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { unrecognized } from '../src/core/unrecognized.ts';
import { rawRoofs } from '../src/core/roof-level.ts';
import { migrateRoofLevel } from '../src/migrate/roof-level.ts';
import { buildRoofs } from '../src/geom/roof.ts';
import { Materials } from '../src/geom/materials.ts';

const floors = `floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
  - id: upper
    z: 2.7
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, thickness: 0.25}
      - {from: [8, 0], to: [8, 6], outer: true, thickness: 0.25}
      - {from: [8, 6], to: [0, 6], outer: true, thickness: 0.25}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.25}
`;
const main = '{name: Main, type: gable, pitch: 35, chimney: {at: [6, 4]}, dormers: [{side: s, at: 3, width: 1.2, pitch: 15}], windows: [{side: n, at: 5}]}';
const bay = '{name: Bay, floor: ground, type: shed, rect: [2, -1.5, 5, 0], eave: 2.4, low: s, pitch: 12}';
const oldForm = `house: Old\nsite:\n  ground: false\n  roofs:\n    - ${main}\n    - ${bay}\n${floors}`;
const newForm = `house: New\nsite: {ground: false}\n${floors}  - id: roof\n    kind: roof\n    roofs:\n      - ${main}\n      - ${bay}\n`;
const bare = `house: Bare\nsite: {ground: false}\n${floors}`;

/** The built roofs, as their names and boxes (what the builder makes, independent of where the file keeps them). */
const shapes = (text: string) => {
  const h = HouseDocument.parse(text).house();
  return buildRoofs(h, [], new Materials(h.materials)).nodes.map((n: any) => [n.name, JSON.stringify(n.mesh?.positions?.length ?? n.children?.length ?? 0)]);
};

describe('the roof level in the file', () => {
  test('the old site.roofs loads and builds; it is read as a roof level not written yet', () => {
    const { house, problems } = loadHouse(oldForm);
    expect(problems).toEqual([]);
    expect(house.floors.map((f) => f.id)).toEqual(['ground', 'upper']);
    expect(house.site.roofs.map((r) => r.src)).toEqual(['site.roofs[0]', 'site.roofs[1]']);
    expect(house.roofLevel).toEqual({ id: 'roof', name: 'Roof', z: 5.1, on: 'upper', src: null });
    expect(shapes(oldForm).length).toBeGreaterThan(0);
    // the single site.roof too
    const one = loadHouse(`house: One\nsite:\n  roof: {type: hip}\n${floors}`).house;
    expect(one.site.roofs).toHaveLength(1);
    expect(one.roofLevel?.src).toBeNull();
  });

  test('a roof level loads, passes the schema and builds the same roofs as the old form', () => {
    const { house, problems } = loadHouse(newForm);
    expect(problems).toEqual([]);
    expect(unrecognized(HouseDocument.parse(newForm).raw())).toEqual([]);
    expect(house.floors.map((f) => f.id)).toEqual(['ground', 'upper']);   // not a floor of walls
    expect(house.site.roofs.map((r) => [r.name, r.src])).toEqual([['Main', 'roof.roofs[0]'], ['Bay', 'roof.roofs[1]']]);
    expect(house.roofLevel).toEqual({ id: 'roof', name: 'Roof', z: 5.1, on: 'upper', src: 'floors[2]' });
    expect(shapes(newForm)).toEqual(shapes(oldForm));
    // the editor finds a roof's lines by its src
    expect(HouseDocument.parse(newForm).pathOf('roof.roofs[1]')).toEqual(['floors', 2, 'roofs', 1]);
  });

  test('a house without roofs has no roof level', () => {
    expect(loadHouse(bare).house.roofLevel).toBeUndefined();
  });

  test('refused: a roof level that is not last, one with walls or a z, roofs in both places, another kind', () => {
    const level = '  - {id: roof, kind: roof, roofs: []}\n';
    const notLast = `house: X\n${floors.replace('  - id: upper', `${level}  - id: upper`)}`;
    expect(() => loadHouse(notLast)).toThrow(/comes last/);
    expect(() => loadHouse(`house: X\n${floors}  - {id: roof, kind: roof, z: 5, roofs: []}\n`)).toThrow(/roofs only/);
    expect(() => loadHouse(`house: X\n${floors}  - {id: roof, kind: roof, walls: []}\n`)).toThrow(/roofs only/);
    expect(() => loadHouse(newForm.replace('site: {ground: false}', `site:\n  roofs:\n    - ${bay}`))).toThrow(/roof level.*migrate/);
    expect(() => loadHouse(`house: X\n${floors}  - {id: attic, kind: attic, z: 5}\n`)).toThrow(/kind/);
  });
});

describe('commands on the roof level', () => {
  const stage = (cmds: unknown[], text = newForm) => stageCommands(text, cmds as any);

  test('roof.add puts a roof on the roof level (on the top floor floor is left out); without one, in site.roofs', () => {
    const empty = `${bare}  - id: roof\n    kind: roof\n`;
    const r = stage([{ op: 'roof.add', type: 'hip', pitch: 30 }], empty);
    const raw = r.document.raw();
    expect(raw.floors.at(-1)).toEqual({ id: 'roof', kind: 'roof', roofs: [{ name: 'Roof', type: 'hip', pitch: 30 }] });
    expect(r.changes[0]).toMatchObject({ src: 'roof.roofs[0]' });
    expect(shapes(r.document.toString()).length).toBeGreaterThan(0);
    // a lower roof names its floor; "on the roof level" is the default floor
    const s = stage([{ op: 'roof.add', name: 'Porch', floor: 'ground', type: 'flat', rect: [2, -1.5, 5, 0] }, { op: 'roof.add', name: 'Top', floor: 'roof', type: 'flat' }], r.document.toString());
    expect(rawRoofs(s.document.raw()).map((x: any) => [x.name, x.floor])).toEqual([['Roof', undefined], ['Porch', 'ground'], ['Top', undefined]]);
    // a file without a roof level keeps its roofs in site.roofs (until migrate, or the editor makes the level)
    const old = stage([{ op: 'roof.add', type: 'hip' }], bare).document.raw();
    expect(old.site.roofs).toEqual([{ name: 'Roof', floor: 'upper', type: 'hip' }]);
    expect(old.floors).toHaveLength(2);
  });

  test('roof.set, dormers, roof windows and canopies by name, roof.roofs[i] or site.roofs[i]', () => {
    const r = stage([
      { op: 'roof.set', roof: 'roof.roofs[0]', pitch: 40 },
      { op: 'roof.set', roof: 'site.roofs[1]', pitch: 10 },
      { op: 'dormer.add', roof: 'Main', side: 's', at: 6 },
      { op: 'dormer.set', dormer: 'roof.roofs[0].dormers[0]', at: 2.5 },
      { op: 'roof_window.add', roof: 'Main', side: 'n', at: 2 },
      { op: 'roof_window.set', window: 'roof.roofs[0].windows[1]', at: 2.2 },
      { op: 'canopy.add', name: 'Porch', floor: 'ground', type: 'shed', rect: [5.5, 6.125, 7.5, 7.5], low: 'n', against: 's', eave: 2.3, pitch: 12, overhang: 0.1 },
    ]);
    const roofs = rawRoofs(r.document.raw());
    expect(roofs.map((x: any) => x.pitch)).toEqual([40, 10, 12]);
    expect(roofs[0].dormers.map((d: any) => d.at)).toEqual([2.5, 6]);
    expect(roofs[0].windows.map((w: any) => w.at)).toEqual([5, 2.2]);
    expect(roofs[2].posts).toBe(true);
    expect(r.changes.map((c: any) => c.id).filter((x: any) => /dormers|windows/.test(String(x)))).toEqual(['roof.roofs[0].dormers[1]', 'roof.roofs[0].dormers[0]', 'roof.roofs[0].windows[1]', 'roof.roofs[0].windows[1]']);
    expect(r.document.raw().site.roofs).toBeUndefined();
    expect(shapes(r.document.toString()).length).toBeGreaterThan(shapes(newForm).length);
  });

  test('roof.delete keeps the level; floor.add and building.add go under it', () => {
    const r = stage([{ op: 'roof.delete', roof: 'Bay' }, { op: 'roof.delete', roof: 'Main' }, { op: 'floor.add', id: 'attic' },
      { op: 'building.add', building: 'Garage', rect: [12, 0, 18, 5] }]);
    const raw = r.document.raw();
    expect(raw.floors.map((f: any) => f.id)).toEqual(['ground', 'upper', 'attic', 'garage', 'roof']);
    expect(raw.floors.at(-1)).toEqual({ id: 'roof', kind: 'roof' });
    expect(raw.floors[2].z).toBe(5.1);
    const h = r.document.house();
    expect(h.roofLevel).toMatchObject({ on: 'attic', src: 'floors[4]' });
  });

  test('an old file is changed where its roofs are', () => {
    const r = stage([{ op: 'roof.set', roof: 'Main', pitch: 38 }, { op: 'roof.add', name: 'Shed', floor: 'ground', type: 'flat', rect: [5.5, 6.125, 7.5, 7.5] }], oldForm);
    expect(r.document.raw().site.roofs.map((x: any) => x.name)).toEqual(['Main', 'Bay', 'Shed']);
    expect(r.document.raw().floors).toHaveLength(2);
  });
});

describe('home-studio migrate', () => {
  test('site.roofs moves onto a roof level at the end of floors; the rest of the file stays as it was', () => {
    const { text, moved } = migrateRoofLevel(oldForm);
    expect(moved).toBe(2);
    const raw = HouseDocument.parse(text).raw();
    expect(raw.site).toEqual({ ground: false });
    expect(raw.floors.at(-1)).toMatchObject({ id: 'roof', name: 'Roof', kind: 'roof' });
    expect(rawRoofs(raw).map((r: any) => r.name)).toEqual(['Main', 'Bay']);
    expect(text.startsWith(`house: Old\nsite:\n  ground: false\n${floors}`)).toBe(true);
    expect(shapes(text)).toEqual(shapes(oldForm));
    expect(loadHouse(text).problems).toEqual([]);
    expect(migrateRoofLevel(text)).toEqual({ text, moved: 0 });   // once
  });

  test('the single site.roof gets its name; a house with no roofs is left alone', () => {
    const { text, moved } = migrateRoofLevel(`house: One\nsite:\n  grade: -0.3\n  roof: {type: hip, pitch: 22}\n${floors}`);
    expect(moved).toBe(1);
    const raw = HouseDocument.parse(text).raw();
    expect(raw.site).toEqual({ grade: -0.3 });
    expect(rawRoofs(raw)).toEqual([{ name: 'Roof', type: 'hip', pitch: 22 }]);
    expect(migrateRoofLevel(bare)).toEqual({ text: bare, moved: 0 });
  });

  const stage = (cmds: unknown[], text: string) => stageCommands(text, cmds as any);
  test('roof.level moves site.roofs onto a new roof level, as migrate does; an empty file gets an empty level (#559)', () => {
    const r = stage([{ op: 'roof.level' }], oldForm);
    const raw = r.document.raw();
    expect(raw.site.roofs).toBeUndefined();
    expect(raw.floors.at(-1)).toMatchObject({ id: 'roof', kind: 'roof' });
    expect(rawRoofs(raw).map((q: any) => q.name)).toEqual(['Main', 'Bay']);
    expect(r.document.toString()).toBe(migrateRoofLevel(oldForm).text);
    expect(shapes(r.document.toString())).toEqual(shapes(oldForm));
    const again = stage([{ op: 'roof.level' }], r.document.toString());
    expect(again.document.toString()).toBe(r.document.toString());
    const none = stage([{ op: 'roof.level', id: 'top' }], bare).document.raw();
    expect(none.floors.at(-1)).toEqual({ id: 'top', name: 'Roof', kind: 'roof', roofs: [] });
    expect(() => stage([{ op: 'roof.level', id: 'ground' }], bare)).toThrow();
  });
});
