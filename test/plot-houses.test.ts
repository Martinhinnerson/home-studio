// Several houses on the plot and trying houses there (#746, #748): the pure parts, checked by hand.
import { describe, expect, test } from 'bun:test';
import { revisionOf } from '../src/core/sha256.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { normalize } from '../src/core/normalize.ts';
import { composeDesigns, mergeDesign } from '../src/core/designs.ts';
import { canBeHouse, SHED_PITCH } from '../src/core/ops/from-shed.ts';
import { plotHouses } from '../src/core/house-list.ts';
import { addedHouses, countTried, edgeDistance, freeSpotName, houseFileOf, overlaps, spotsOf, standing, totalFootprint } from '../src/core/tryout.ts';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { titleOfAlternative, tryDesign } from '../src/app/tryout-logic.ts';
import { buildingFigures, checkLimits } from '../src/geom/building-figures.ts';
import { groundFloorOf, soilWarnings } from '../src/geom/settle.ts';
import { buildingSize } from '../src/app/designs-logic.ts';

const PLOT = readFileSync(join(import.meta.dir, 'fixtures/plot-houses/house.yaml'), 'utf8');
const run = (text: string, ...cmds: Record<string, unknown>[]) => { const doc = HouseDocument.parse(text); applyCommands(doc, cmds as unknown as EditCommand[]); return doc.toString(); };
const house = (text: string) => loadHouse(text, { lenient: true }).house;
const shed = (extra: Record<string, unknown> = {}) => run(PLOT, { op: 'building.from-shed', item: 'old_cottage', ...extra });
const template = { kind: 'template' as const, id: 'small-cottage', params: { width: 6, depth: 5 } };

describe('a shed made a house (#746)', () => {
  test('same place, size, angle, height and roof; no door unless asked', () => {
    const h = house(shed()), floor = h.floors.find((f) => f.building === 'Old cottage')!;
    expect(floor.frame?.rot).toBe(30);
    const rs = floor.walls.map((w) => w.rect);
    expect([Math.min(...rs.map((r) => r[0])), Math.max(...rs.map((r) => r[2])), Math.min(...rs.map((r) => r[1])), Math.max(...rs.map((r) => r[3]))]).toEqual([-12.5, -7.5, 4.2, 7.8]);
    expect(floor.height).toBe(2.4);
    const roof = h.site.roofs.find((r) => r.floor === floor.id)!;
    expect([roof.type, roof.ridge, roof.pitch, roof.overhang]).toEqual(['gable', 'x', SHED_PITCH, 0.25]);
    expect(floor.walls.flatMap((w) => w.ops)).toHaveLength(0);
    expect(floor.rooms).toHaveLength(1);
    expect(h.site.outdoor.map((i) => i.id)).toEqual(['birch', 'pine']);
    expect(shed()).toContain('{id: pine, type: tree, at: [-14, -6], r: 1.4}   # keep');
  });
  test('the floor is at the level the shed stood on: the ground at its middle', () => {
    // the ground falls to the west: at x = -10 it is below the house's 0
    expect(house(shed()).floors.find((f) => f.building)!.z).toBeLessThan(-0.2);
  });
  test('the door and window a shed is drawn with, when asked', () => {
    const ops = house(shed({ doors: true })).floors.find((f) => f.building)!.walls.flatMap((w) => w.ops);
    expect(ops.map((o) => o.kind)).toEqual(["door", "window"]);
  });
  test('refused for what is not box-like, and a taken name', () => {
    expect(() => run(PLOT, { op: 'building.from-shed', item: 'birch' })).toThrow(/only a shed/);
    expect(() => run(shed(), { op: 'building.from-shed', item: 'birch', name: 'x' })).toThrow();
    expect(canBeHouse({ type: 'box', at: [0, 0], size: [2, 2, 0.8] } as never)).toBe(false);
  });
});

describe('the list of houses (#746)', () => {
  test('main house, sheds, then a building after the change', () => {
    expect(plotHouses(house(PLOT)).map((x) => [x.kind, x.name, x.size, x.floors])).toEqual([
      ['main', null, [8.3, 6.3], 1], ['shed', 'Old cottage', [5, 3.6], 1]]);
    expect(plotHouses(house(shed())).map((x) => x.kind)).toEqual(['main', 'building']);
  });
});

describe('houses to try (#748)', () => {
  const a = tryDesign(PLOT, { name: 'a', title: 'Small cottage', spot: 'Attefall', at: [14, -5], rot: 15, source: template });
  test('a design of a building that is not there: the house is untouched until it is chosen', () => {
    expect(a.building).toBe('Attefall');
    expect(a.base.text).toBe(PLOT);
    expect(spotsOf(HouseDocument.parse(PLOT).raw(), [a]).map((s) => s.name)).toEqual(['Attefall']);
    const shown = composeDesigns(PLOT, [{ alt: a, text: a.text! }]);
    expect(shown.applied).toHaveLength(1);
    expect(house(shown.text).floors.some((f) => f.building === 'Attefall')).toBe(true);
    expect(mergeDesign(a, a.text!, PLOT).conflicts).toEqual([]);
  });
  test('two spots stand at once, each counted by the limits that name no such house', () => {
    const b = tryDesign(PLOT, { name: 'b', title: 'B', spot: 'House 2', at: [14, 8], rot: 0, source: template });
    const shown = composeDesigns(PLOT, [{ alt: a, text: a.text! }, { alt: b, text: b.text! }]);
    expect(shown.applied).toHaveLength(2);
    const h = house(shown.text);
    expect(totalFootprint(h, ['Attefall', 'House 2'])).toBe(60);
    const counted = countTried(h, ['Attefall', 'House 2']);
    expect(counted.counted.get('Small houses')).toEqual(['House 2']);
    expect(checkLimits(counted.house)[0]!.status).not.toBe('unknown');
  });
  test('the distance to the plot edge, negative when outside', () => {
    const at = (x: number) => { const d = tryDesign(PLOT, { name: 'e', title: 'e', spot: 'E', at: [x, 0], rot: 0, source: template }); return edgeDistance(house(d.text!), 'E')!; };
    expect(at(16)).toBeCloseTo(22 - 19, 2);        // 6 m wide: its east face at 19, the line at 22
    expect(at(21)).toBeCloseTo(-2, 2);
  });
  test('My houses: one building as a file of its own, which places again', () => {
    const file = houseFileOf(shed({ doors: true }), 'Old cottage', 'Red cottage');
    const h = house(file);
    expect(h.floors.every((f) => !f.building)).toBe(true);
    expect(h.floors[0]!.z).toBe(0);
    const again = tryDesign(PLOT, { name: 'c', title: 'c', spot: 'Again', at: [14, 8], rot: 0, source: { kind: 'text', text: file, building: null } });
    expect(house(again.text!).floors.find((f) => f.building === 'Again')!.walls).toHaveLength(4);
  });
  test('an old whole-house alternative: the buildings it adds, with where they stand', () => {
    const alt = run(PLOT, { op: 'building.import', name: 'Guest', template: 'small-cottage', params: { width: 6, depth: 5 }, at: [14, -5], rot: 90 });
    expect(addedHouses(PLOT, alt).map((s) => [s.building, s.at, s.rot, s.size])).toEqual([['Guest', [14, -5], 90, [6, 5]]]);
    const s = addedHouses(PLOT, alt)[0]!;
    expect(overlaps(s, s)).toBe(true);
    expect(overlaps(s, { ...s, at: [-10, -5] })).toBe(false);
  });
  test('a free name for a spot', () => {
    expect(freeSpotName(HouseDocument.parse(PLOT).raw(), ['Attefall'], 'Attefall')).toBe('Attefall 2');
  });
});

describe('the ground floor where the ground is not at level 0', () => {
  // a 6 × 5 m house (outer faces) with a 3 × 5 m loft, on a plot whose ground is flat at `ground`
  const at = (ground: number, o: { basement?: boolean; bay?: boolean } = {}) => {
    const walls = (p: string, x0: number, y0: number, x1: number, y1: number) => `      - {id: ${p}s, from: [${x0}, ${y0}], to: [${x1}, ${y0}], outer: true, thickness: 0.2}
      - {id: ${p}e, from: [${x1}, ${y0}], to: [${x1}, ${y1}], outer: true, thickness: 0.2}
      - {id: ${p}n, from: [${x1}, ${y1}], to: [${x0}, ${y1}], outer: true, thickness: 0.2}
      - {id: ${p}w, from: [${x0}, ${y1}], to: [${x0}, ${y0}], outer: true, thickness: 0.2}
`;
    const floor = (id: string, z: number, height: number, w: string) => `  - id: ${id}
    building: Hut
    z: ${z}
    height: ${height}
    walls:
${w}`;
    return house(`house: H
site: {grade: ${ground}, plot: [-10, -10, 40, 30]}
floors:
  - id: main
    z: ${ground + 0.1}
    height: 2.5
    walls:
${walls('m', 20, 0, 28, 6)}${o.basement ? floor('cellar', ground - 2.4, 2.3, walls('c', 0, 0, 3, 3)) : ''}${floor('hut', ground + 0.1, 2.4, walls('h', 0, 0, 6, 5))}${floor('loft', ground + 2.6, 1.5, walls('l', 0, 0, o.bay ? 7 : 3, 5))}`);
  };
  for (const ground of [-2.15, 0, 3.4]) {
    for (const basement of [false, true]) {
      test(`ground at ${ground}${basement ? ', with a basement' : ''}: the size, the footprint and the loft`, () => {
        const h = at(ground, { basement });
        const hut = plotHouses(h).find((x) => x.name === 'Hut')!;
        expect(hut.size).toEqual([6.2, 5.2]);
        expect(groundFloorOf(h.floors, 'Hut', h.site)!.id).toBe('hut');
        expect(standing(h)[0]!.size).toEqual([6.2, 5.2]);
        expect(buildingSize(h, 'Hut')).toEqual([6.2, 5.2]);
        expect(totalFootprint(h, ['Hut'])).toBeCloseTo(6.2 * 5.2, 2);
        expect(buildingFigures(h, 'Hut')!.distances[0]!.distance).toBeCloseTo(13.8, 2);
      });
    }
  }
  test('a part that sticks out on one floor counts in the footprint, not in the size', () => {
    const h = at(-2.15, { bay: true });
    expect(totalFootprint(h, ['Hut'])).toBeCloseTo(7.2 * 5.2, 2);
    expect(buildingFigures(h, 'Hut')!.footprint).toBeCloseTo(7.2 * 5.2, 2);
    expect(plotHouses(h).find((x) => x.name === 'Hut')!.size).toEqual([6.2, 5.2]);
    expect(buildingFigures(h, 'Hut')!.distances[0]!.distance).toBeCloseTo(12.8, 2);
  });
});

describe('a shed on a slope', () => {
  // ground falling towards -y: 1 m over 5 m; the shed's front (+y) is uphill
  const slope = (rot = 0) => `house: S
site:
  grade: 0
  plot: [-20, -20, 20, 20]
  terrain:
    points:
      - {at: [-20, -20], h: -4}
      - {at: [20, -20], h: -4}
      - {at: [-20, 20], h: 4}
      - {at: [20, 20], h: 4}
  outdoor:
    - {id: hut, type: shed, at: [0, 0], size: [3, 4, 2.4]${rot ? `, rot: ${rot}` : ''}}
floors:
  - {id: main, z: 0.1, walls: [{id: a, from: [10, 10], to: [14, 10], outer: true}]}
`;
  const make = (text: string, o: Record<string, unknown> = {}, explicit = false) => {
    const doc = HouseDocument.parse(text), [change] = applyCommands(doc, [{ op: 'building.from-shed', item: 'hut', ...o } as unknown as EditCommand], explicit);
    return { change: change as Record<string, any>, house: house(doc.toString()), text: doc.toString() };
  };
  test('without doors the level is the ground at its middle', () => {
    expect(make(slope()).house.floors.find((f) => f.building === 'Shed')!.z).toBeCloseTo(0, 2);
  });
  test('the door goes where the ground leaves it clear, at the same level', () => {
    const r = make(slope(), { doors: true });
    expect(r.change.side).toBe('back');
    expect(r.change.raised).toBe(0);
    expect(soilWarnings(r.house)).toEqual([]);
  });
  test('or the floor is raised until the front door is clear', () => {
    const r = make(slope(), { doors: true, raise: true });
    expect([r.change.side, r.change.raised > 0.05]).toEqual(['front', true]);
    expect(soilWarnings(r.house)).toEqual([]);
  });
  test('a side that is named is used, covered or not', () => {
    const r = make(slope(), { doors: true, side: 'front' });
    expect(r.change.covered).toBeGreaterThan(0.05);
    expect(soilWarnings(r.house).length).toBeGreaterThan(0);
  });
  test('turned, the clear side follows the ground', () => {
    expect(make(slope(180), { doors: true }).change.side).toBe('front');
    expect(['left', 'right']).toContain(make(slope(90), { doors: true }).change.side);
  });
  test('as the command line runs it, references made inside need no --expect', () => {
    expect(make(slope(), { doors: true }, true).change.doors).toBe(true);
  });
});

test('a choice made from an alternative is named by its title, else its file name as words', () => {
  expect(titleOfAlternative({ name: 'max-house', title: 'The big one' }, 'The big one')).toBe('The big one');
  expect(titleOfAlternative({ name: 'max-house_a' }, 'max-house_a')).toBe('Max house a');
});

// Deleting a building's only floor removes the building (#754): the list, its designs and the spots must cope.
test('a building that is removed leaves the list, and a design of it becomes a house to try where it stood', () => {
  const made = run(shed(), { op: 'building.copy', building: 'Old cottage', name: 'Twin', by: [8, -8] });
  const bigger = run(made, { op: 'opening.add', wall: (HouseDocument.parse(made).raw() as any).floors.find((f: any) => f.building === 'Twin').walls[0].id ?? `${(HouseDocument.parse(made).raw() as any).floors.find((f: any) => f.building === 'Twin').id}.walls[0]`, kind: 'window', width: 1, from_start: 1 });
  const design = { name: 'twin-window', title: 'With a window', created: '2026-01-01T00:00:00Z', building: 'Twin', base: { revision: revisionOf(made), text: made }, text: bigger };
  const without = run(made, { op: 'building.delete', building: 'Twin' });
  const h = house(without);
  expect(plotHouses(h).map((x) => x.name)).not.toContain('Twin');
  expect(standing(h).map((x) => x.building)).not.toContain('Twin');
  expect(totalFootprint(h, ['Twin'])).toBe(0);
  expect(buildingFigures(h, 'Twin')).toBeNull();
  const spots = spotsOf(HouseDocument.parse(without).raw(), [design]);
  expect(spots.map((s) => [s.name, s.choices.length])).toEqual([['Twin', 1]]);
  const composed = composeDesigns(without, [{ alt: design, text: bigger }]);
  expect(composed.applied.length).toBe(1);
  expect(house(composed.text).floors.some((f) => f.building === 'Twin')).toBe(true);
});

// The same through floor.delete (#754), for a turned building with a roof and its own entry.
test('deleting a building\'s only floor removes it from the list, and its design stays a house to try', () => {
  const made = run(shed(), { op: 'building.copy', building: 'Old cottage', name: 'Twin', by: [8, -8] });
  const floor = house(made).floors.find((f) => f.building === 'Twin')!.id;
  const design = { name: 'twin-kept', title: 'As it was', created: '2026-01-01T00:00:00Z', building: 'Twin', base: { revision: revisionOf(made), text: made }, text: made };
  const without = run(made, { op: 'floor.delete', floor, force: true });
  const warnings: string[] = [];
  normalize(HouseDocument.parse(without).raw(), { warnings });
  expect(warnings.filter((w) => /Twin/.test(w))).toEqual([]);
  expect(plotHouses(house(without)).map((x) => x.name)).toEqual([null, 'Old cottage']);
  expect(spotsOf(HouseDocument.parse(without).raw(), [design]).map((s) => s.name)).toEqual(['Twin']);
  const shown = composeDesigns(without, [{ alt: design, text: made }]);
  expect([shown.applied.length, shown.refused, shown.conflicts]).toEqual([1, [], []]);
  const back = house(shown.text);
  expect(standing(back).find((s) => s.building === 'Twin')).toEqual(standing(house(made)).find((s) => s.building === 'Twin'));
});
