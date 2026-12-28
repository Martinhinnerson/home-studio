// What belongs to a building follows it (#857): a deck, its railing, garden steps and things. Made-up houses only.
import { describe, expect, test } from 'bun:test';
import { stageCommands, type EditCommand } from '../src/app/commands.ts';
import { tryDesign } from '../src/app/tryout-logic.ts';
import { composeDesigns, designOf, mergeDesign, outsideBuilding } from '../src/core/designs.ts';
import { loadHouse } from '../src/core/index.ts';
import { houseFileOf } from '../src/core/tryout.ts';

const HOUSE = `# a made-up house
format: 1
house: Test
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 5], outer: true}
      - {from: [6, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
  - id: cabin
    building: Cabin
    z: 0
    walls:
      - {from: [12, 0], to: [16, 0], outer: true, openings: [{type: door, offset: 1.5, width: 1}]}
      - {from: [16, 0], to: [16, 3], outer: true}
      - {from: [16, 3], to: [12, 3], outer: true}
      - {from: [12, 3], to: [12, 0], outer: true}
site:
  plot: [-20, -20, 40, 30]
  features:
    # the deck by the cabin door
    - type: deck
      name: Cabin deck
      building: Cabin
      points: [[12, -2], [16, -2], [16, -0.1], [12, -0.1]]   # in front of the door
      steps: {side: s, width: 1.2}
      railing: {style: bars, sides: [e, w]}
    - type: railing
      name: Deck rail
      on: Cabin deck
      points: [[12, -2], [12, -0.1]]
    - type: path
      name: Path
      points: [[0, -5], [8, -5]]
  outdoor:
    - {type: box, id: step1, building: Cabin, at: [13.5, -2.4], size: [1.2, 0.3, 0.15], confirmed: [position, size]}
    - {type: box, id: step2, building: Cabin, at: [13.5, -2.8], size: [1.2, 0.3, 0.1], rot: 0}
    - {type: box, id: shared, at: [2, -3], size: [1, 1, 1]}
`;

const run = (text: string, ...c: Record<string, unknown>[]) => stageCommands(text, c as unknown as EditCommand[]).document.toString();
const site = (text: string) => loadHouse(text, { lenient: true }).house.site;
const feature = (text: string, name: string) => site(text).features!.find((f) => f.name === name)!;
const item = (text: string, id: string) => site(text).outdoor.find((i) => (i as { id?: string }).id === id)!;
const sorted = (pts: readonly (readonly number[])[]) => pts.map((p) => p.map((v) => Math.round(v * 1000) / 1000 + 0)).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);

describe('what belongs to a building', () => {
  test('a house without the key is written as before', () => {
    const plain = HOUSE.replaceAll('      building: Cabin\n      points', '      points').replaceAll(' building: Cabin,', '');
    const moved = run(plain, { op: 'building.move', building: 'Cabin', by: [0, 4] });
    const back = run(moved, { op: 'building.move', building: 'Cabin', by: [0, -4] });
    expect(back).toBe(plain);
    expect(moved.slice(moved.indexOf('site:'))).toBe(plain.slice(plain.indexOf('site:')));
  });

  test('move, then turn 90 degrees: they keep their place by the door, comments kept', () => {
    // the door's middle is at (14, 0); in the wall's own terms the deck is in front of it
    const text = run(HOUSE, { op: 'building.move', building: 'Cabin', by: [2, 5] }, { op: 'building.turn', building: 'Cabin', deg: 90 });
    // moved: the building's middle is (16, 6.5); turned +90 about it: (x, y) -> (16 - (y - 6.5), 6.5 + (x - 16))
    const turn = ([x, y]: number[]) => [16 - (y! + 5 - 6.5), 6.5 + (x! + 2 - 16)];
    const was = [[12, -2], [16, -2], [16, -0.1], [12, -0.1]];
    expect(sorted(feature(text, 'Cabin deck').points)).toEqual(sorted(was.map(turn)));
    expect(sorted(feature(text, 'Deck rail').points)).toEqual(sorted([[12, -2], [12, -0.1]].map(turn)));
    expect(feature(text, 'Cabin deck').steps!.side).toBe('e');
    expect(sorted([item(text, 'step1').at!])).toEqual(sorted([turn([13.5, -2.4])]));
    expect(sorted([item(text, 'step2').at!])).toEqual(sorted([turn([13.5, -2.8])]));
    expect(item(text, 'step2').rot).toBe(90);
    expect((item(text, 'step1') as { confirmed?: unknown }).confirmed).toEqual(['position', 'size']);
    expect(item(text, 'shared').at).toEqual([2, -3]);
    expect(feature(text, 'Path').points).toEqual([[0, -5], [8, -5]]);
    expect(text).toContain('# the deck by the cabin door');
    expect(text).toContain('# in front of the door');
  });

  test('turned by any angle, and placed', () => {
    const text = run(HOUSE, { op: 'building.turn', building: 'Cabin', deg: 30 });
    const d = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!);
    // the middle of the footprint is (14, 1.5): distances from it hold
    expect(d(item(text, 'step1').at!, [14, 1.5])).toBeCloseTo(d([13.5, -2.4], [14, 1.5]), 2);
    expect(item(text, 'step1').rot).toBe(30);
    const back = run(text, { op: 'building.place', building: 'Cabin', rot: 0 });
    expect(item(back, 'step1').at![0]).toBeCloseTo(13.5, 2);
    expect(item(back, 'step1').at![1]).toBeCloseTo(-2.4, 2);
  });

  test('a copy brings copies, with references of their own', () => {
    const text = run(HOUSE, { op: 'building.copy', building: 'Cabin', name: 'Guest cabin', by: [0, 10] });
    const mine = site(text).features!.filter((f) => f.building === 'Guest cabin');
    const deck = mine.find((f) => f.type === 'deck')!, rail = mine.find((f) => f.type === 'railing')!;
    expect(deck.points).toContainEqual([12, 8]);
    expect(rail.on).toBe(deck.uid);
    expect(deck.uid).not.toBe(feature(text, 'Cabin deck').uid);
    expect(feature(text, 'Deck rail').on).toBe(site(text).features![0]!.uid);
    expect(site(text).outdoor.filter((i) => i.building === 'Guest cabin').map((i) => i.id).sort()).toEqual(['step1_2', 'step2_2']);
    expect(text).not.toMatch(/step1_2[^\n]*confirmed/);
    expect(site(text).outdoor.filter((i) => i.building === 'Cabin')).toHaveLength(2);
  });

  test('renamed with the building; deleted building keeps its things without the reference', () => {
    const renamed = run(HOUSE, { op: 'building.set', building: 'Cabin', name: 'Studio' });
    expect(feature(renamed, 'Cabin deck').building).toBe('Studio');
    expect(item(renamed, 'step1').building).toBe('Studio');
    const out = stageCommands(HOUSE, [{ op: 'building.delete', building: 'Cabin' } as unknown as EditCommand]);
    const text = out.document.toString();
    expect(JSON.stringify(out.changes)).toContain('"kept"');
    expect(text).not.toContain('building: Cabin');
    expect(site(text).features).toHaveLength(3);
    expect(site(text).outdoor).toHaveLength(3);
    const floor = run(HOUSE, { op: 'floor.delete', floor: 'cabin' });
    expect(floor).not.toContain('building: Cabin');
  });

  test('set and cleared by commands; a building that is not there is refused, and warned of in a file', () => {
    const set = run(HOUSE, { op: 'item.set', id: 'shared', building: 'house' }, { op: 'feature.set', feature: 'Path', building: 'Cabin' });
    expect(item(set, 'shared').building).toBe('house');
    expect(feature(set, 'Path').building).toBe('Cabin');
    const cleared = run(set, { op: 'item.set', id: 'shared', building: null }, { op: 'feature.set', feature: 'Path', building: null });
    expect(cleared).toBe(HOUSE);
    expect(() => run(HOUSE, { op: 'item.set', id: 'shared', building: 'Barn' })).toThrow(/Barn/);
    expect(() => run(HOUSE, { op: 'feature.set', feature: 'Path', building: 'Barn' })).toThrow(/Barn/);
    expect(loadHouse(HOUSE.replaceAll('building: Cabin,', 'building: Barn,'), { lenient: true }).warnings.join()).toContain("no building 'Barn'");
  });

  test('My houses, then tried on another spot: they come, and choosing is one change', () => {
    const saved = houseFileOf(HOUSE, 'Cabin', 'Cabin');
    const kept = site(saved);
    expect(kept.features!.map((f) => f.building)).toEqual(['house', 'house']);
    expect(kept.outdoor.map((i) => i.building)).toEqual(['house', 'house']);
    expect(saved).not.toContain('shared');
    // saved about its own middle: (14, 1.5)
    expect(kept.outdoor[0]!.at).toEqual([-0.5, -3.9]);

    const real = `format: 1\nhouse: Other\nfloors:\n  - id: ground\n    z: 0\n    walls:\n      - {from: [0, 0], to: [5, 0], outer: true}\n      - {from: [5, 0], to: [5, 4], outer: true}\n      - {from: [5, 4], to: [0, 4], outer: true}\n      - {from: [0, 4], to: [0, 0], outer: true}\n`;
    const alt = tryDesign(real, { name: 'spot-a', title: 'A', spot: 'Spot', at: [20, 10], rot: 90, source: { kind: 'text', text: saved, building: null } });
    const shown = composeDesigns(real, [{ alt, text: alt.text! }]);
    expect(shown.refused).toEqual([]);
    expect(shown.applied).toHaveLength(1);
    for (const text of [shown.text, mergeDesign(alt, alt.text!, real).text!]) {
      const s = site(text);
      expect(s.outdoor.map((i) => i.building)).toEqual(['Spot', 'Spot']);
      // turned 90 about the middle, then put at the spot: (x, y) -> (20 - y, 10 + x)
      expect(s.outdoor[0]!.at).toEqual([23.9, 9.5]);
      expect(s.outdoor[0]!.rot).toBe(90);
      const deck = s.features!.find((f) => f.type === 'deck')!;
      expect(deck.building).toBe('Spot');
      expect(s.features!.find((f) => f.type === 'railing')!.on).toBe(deck.uid);
    }
  });

  test('a file\'s main house brings what belongs to the house, and nothing else of its garden', () => {
    const src = HOUSE.replace('{type: box, id: shared,', '{type: box, id: shared, building: house,');
    const text = run(HOUSE, { op: 'building.import', name: 'Second', text: src, at: [30, 10] });
    const mine = site(text).outdoor.filter((i) => i.building === 'Second');
    expect(mine.map((i) => i.id)).toEqual(['shared_2']);
    expect(site(text).features!.filter((f) => f.building === 'Second')).toHaveLength(0);
  });

  test('a confirmed feature goes along; a deck held at its floor keeps its height when the building goes', () => {
    const src = HOUSE.replace('      steps: {side: s', '      level: cabin\n      height: 0.2\n      confirmed: [position]\n      steps: {side: s');
    const turned90 = run(src, { op: 'building.turn', building: 'Cabin', deg: 90 });
    expect(feature(turned90, 'Cabin deck').level).toBe('cabin');
    expect(turned90).toContain('confirmed: [position]');
    const gone = run(src, { op: 'building.delete', building: 'Cabin' });
    expect(feature(gone, 'Cabin deck').level).toBeUndefined();
    expect(feature(gone, 'Cabin deck').z).toBe(-0.2);       // its top stays at the floor's 0
  });

  test('a shown design: moving the tried house takes them, and a design that leaves a building out is still one', () => {
    const alt = tryDesign(HOUSE, { name: 'spot-b', title: 'B', spot: 'Spot', at: [25, 15], rot: 0, source: { kind: 'text', text: houseFileOf(HOUSE, 'Cabin', 'Cabin'), building: null } });
    const shown = composeDesigns(HOUSE, [{ alt, text: alt.text! }]).text;
    const moved = run(shown, { op: 'building.move', building: 'Spot', by: [1, 0] });
    const { design, outside } = designOf(alt, HOUSE, moved, shown);
    expect(outside).toEqual([]);
    const at = (t: string) => site(t).outdoor.filter((i) => i.building === 'Spot').map((i) => i.at![0]);
    expect(at(design.text!)).toEqual(at(shown).map((x) => x! + 1));
    const out = run(HOUSE, { op: 'building.delete', building: 'Cabin' });
    expect(outsideBuilding(HOUSE, out, 'Cabin')).toEqual([]);
  });
});
