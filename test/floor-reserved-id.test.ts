// #903: a floor called `site`, or with an id starting with @, cannot be reached by some commands. Making or changing
// to such an id is refused in plain words; a file that already has one opens, with a warning.
import { expect, test } from 'bun:test';
import { HouseDocument, loadHouse } from '../src/core/index.ts';
import { renameBuilding } from '../src/core/ops/building-rename.ts';
import { applyCommands } from '../src/app/commands.ts';

const house = (id = 'ground') => `house: D
floors:
  - id: ${JSON.stringify(id)}
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms: []
`;

test('a file with such an id still opens, with a warning', () => {
  for (const [id, words] of [['site', 'means the garden'], ['@top', 'cannot start with @']] as const) {
    const { house: h, warnings } = loadHouse(house(id), { lenient: true });
    expect(h.floors[0]!.id).toBe(id);
    expect(warnings.filter((w) => w.includes(words)).length).toBe(1);
  }
  expect(loadHouse(house(), { lenient: true }).warnings).toEqual([]);
});

test('a new floor or level cannot be given such an id', () => {
  const doc = () => HouseDocument.parse(house());
  const site: [string, object][] = [
    ['floor.add', { op: 'floor.add', id: 'site' }],
    ['floor.insert', { op: 'floor.insert', above: 'ground', id: 'site' }],
    ['floor.copy', { op: 'floor.copy', from: 'ground', id: 'site' }],
    ['building.add', { op: 'building.add', building: 'shed', id: 'site', rect: [10, 0, 14, 3] }],
    ['roof.level', { op: 'roof.level', id: 'site' }],
  ];
  for (const [name, c] of site) {
    expect(() => applyCommands(doc(), [c as never]), name).toThrow('that word means the garden');
    expect(() => applyCommands(doc(), [{ ...c, id: '@x' } as never]), name).toThrow('cannot start with @');
  }
});

test('a building called Site, or an imported floor called site, gets another id', () => {
  const d = HouseDocument.parse(house());
  applyCommands(d, [{ op: 'building.add', building: 'site', rect: [10, 0, 14, 3] } as never]);
  expect((d.raw().floors as any[]).map((f) => f.id)).toEqual(['ground', 'site_building']);
  const made = renameBuilding({ raw: HouseDocument.parse(house()).raw(), floors: [{ id: 'site', walls: [] }], roofs: [], to: 'cottage' });
  expect(made.floorId.get('site')).toBe('cottage_site');
});
