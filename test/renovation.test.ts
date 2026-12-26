import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAlt } from '../src/cli/alt.ts';
import { renovationFor, phaseTexts } from '../src/cli/renovation.ts';
import { loadHouse } from '../src/core/index.ts';
import { renovation } from '../src/core/renovation.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { drawingSet } from '../src/export/drawing-set.ts';

// a fictional two-room cottage: knock down the wall between kitchen and living room, put a door in the east wall
const HOUSE = `house: Reno cottage
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {id: w-s, from: [0, 0], to: [8, 0], thickness: 0.3, outer: true}
      - {id: w-e, from: [8, 0], to: [8, 5], thickness: 0.3, outer: true}
      - {id: w-n, from: [8, 5], to: [0, 5], thickness: 0.3, outer: true}
      - {id: w-w, from: [0, 5], to: [0, 0], thickness: 0.3, outer: true}
      - {id: w-mid, from: [4, 0], to: [4, 5], thickness: 0.1}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 4, 5]]}
      - {key: living, name: Living, rects: [[4, 0, 8, 5]]}
    lamps:
      - {id: lamp1, type: lamp, kind: ceiling, name: Ceiling, at: [2, 2.5], entity: light.kitchen}
`;
const OPS = [
  { op: 'wall.delete', wall: 'w-mid' },
  { op: 'opening.add', wall: 'w-e', kind: 'door', from_start: 1, width: 0.9 },
];

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'reno-'));
  const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
  return { dir, house };
}

describe('renovation phases (#231)', () => {
  test('a wall removed and a door added: marks, quantities and drawings', async () => {
    const { house } = setup();
    await createAlt(house, 'open-plan', { ops: OPS });
    const before = readFileSync(house, 'utf8');
    const twin = JSON.stringify(loadHouse(before).house);
    const r = await renovationFor(house, 'open-plan');

    expect(r.demolish.walls).toEqual(['main.walls[4]']);
    expect(r.added.walls).toEqual([]);
    expect(r.added.openings).toEqual(['main.walls[1]:0']);
    expect(r.totals.wallsDemolished).toEqual({ length: 5, area: 12.5 });
    expect(r.walls.demolish).toEqual([{ material: 'wall', thickness: 0.1, count: 1, length: 5, area: 12.5 }]);
    expect(r.totals.openingsAdded).toBe(1);
    expect(r.openings.added[0]).toMatchObject({ kind: 'door', width: 0.9 });
    expect(r.totals.openingsRemoved).toBe(0);

    // the drawings: the demolition plan marks the wall on the existing house, the proposed plan the new door and no mid wall
    const demo = drawingSvg(r.existing, { phase: { view: 'demolition', marks: r.demolish }, date: 'x' }).svg;
    expect(demo).toContain('data-phase="demolish" data-wall="main.walls[4]"');
    expect(demo).toContain('stroke-dasharray');
    expect(demo).toContain('Demolition plan');
    expect(demo).not.toContain('data-phase="new"');
    const prop = drawingSvg(r.proposed, { phase: { view: 'proposed', marks: r.added }, date: 'x' }).svg;
    expect(prop).toContain('data-phase="new" data-opening="main.walls[1]:0"');
    expect(prop).not.toContain('data-phase="demolish"');
    expect(r.proposed.floors[0].walls.length).toBe(4);
    const plain = drawingSvg(r.existing, { date: 'x' }).svg;
    expect(plain).not.toContain('data-phase');

    // the set gets a demolition and a proposed page
    const set = drawingSet(r.existing, { renovation: r, date: 'x' });
    expect(set.pages.map((p) => p.kind)).toEqual(['floor', 'demolition', 'proposed']);

    // the house as it stands is untouched: same file, same build, same twin bindings
    expect(readFileSync(house, 'utf8')).toBe(before);
    expect(JSON.stringify(r.existing)).toBe(twin);
    expect(r.existing.floors[0].lamps[0]).toMatchObject({ uid: 'lamp1', entity: 'light.kitchen' });
  });

  test('a changed wall is demolished and built new; room areas change', () => {
    const moved = HOUSE.replace('{id: w-mid, from: [4, 0], to: [4, 5], thickness: 0.1}', '{id: w-mid, from: [5, 0], to: [5, 5], thickness: 0.1}')
      .replace('[[0, 0, 4, 5]]', '[[0, 0, 5, 5]]').replace('[[4, 0, 8, 5]]', '[[5, 0, 8, 5]]');
    const r = renovation(HOUSE, moved);
    expect(r.demolish.walls).toEqual(['main.walls[4]']);
    expect(r.added.walls).toEqual(['main.walls[4]']);
    expect(r.rooms.map((x) => [x.key, x.delta])).toEqual([['kitchen', 4.7], ['living', -4.7]]);
    expect(r.totals.floorArea.delta).toBe(0);
    // a finish alone is no demolition
    const painted = HOUSE.replace('thickness: 0.1}', 'thickness: 0.1, finish: {e: "#ffeecc"}}');
    expect(renovation(HOUSE, painted).demolish.walls).toEqual([]);
  });

  test('the demolition plan draws removed openings as removed, also those in a demolished wall, with no door swing', () => {
    const withDoors = HOUSE.replace('{id: w-mid, from: [4, 0], to: [4, 5], thickness: 0.1}', '{id: w-mid, from: [4, 0], to: [4, 5], thickness: 0.1, openings: [{type: door, offset: 2, width: 0.9}]}')
      .replace('{id: w-n, from: [8, 5], to: [0, 5], thickness: 0.3, outer: true}', '{id: w-n, from: [8, 5], to: [0, 5], thickness: 0.3, outer: true, openings: [{type: door, offset: 5.5, width: 1.0}, {type: door, offset: 1, width: 0.8}]}');
    // the mid wall (and its door) goes; of the north wall's two doors the one at offset 1 is walled up
    const proposed = withDoors.replace(/\n {6}- \{id: w-mid.*\n/, '\n').replace(', {type: door, offset: 1, width: 0.8}', '');
    const r = renovation(withDoors, proposed);
    expect(r.demolish.walls).toEqual(['main.walls[4]']);
    expect(r.demolish.openings.sort()).toEqual(['main.walls[2]:1', 'main.walls[4]:0']);   // ops sorted along x: the wall runs west, offset 1 is the east one
    expect(r.totals.openingsRemoved).toBe(2);
    const demo = drawingSvg(r.existing, { phase: { view: 'demolition', marks: r.demolish }, date: 'x' }).svg;
    expect(demo).toContain('data-phase="demolish" data-opening="main.walls[4]:0"');
    expect(demo).toContain('data-phase="demolish" data-opening="main.walls[2]:1"');
    // one door stays (the north wall's other one): one swing, not three
    expect((demo.match(/class="plan-door"/g) ?? []).length).toBe(1);
    expect((drawingSvg(r.existing, { date: 'x' }).svg.match(/class="plan-door"/g) ?? []).length).toBe(3);
  });

  test('phaseTexts refuses a conflicting alternative', async () => {
    const { house } = setup();
    await createAlt(house, 'a', { ops: [{ op: 'wall.move', wall: 'w-mid', by: [1, 0] }] });
    writeFileSync(house, HOUSE.replace('from: [4, 0], to: [4, 5]', 'from: [3, 0], to: [3, 5]'));
    await expect(phaseTexts(house, 'a')).rejects.toThrow(/conflicts/);
  });
});
