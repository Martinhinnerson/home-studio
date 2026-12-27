// Task #793: stair.free makes a deck's or terrace's steps a stair of its own (Make steps a stair): where the steps
// were, with their risers, in one step; a deck without steps is refused.
import { expect, test, describe } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { stairLayout } from '../src/geom/stair-layout.ts';
import { railingRuns } from '../src/geom/site-features.ts';

const box = `house: Box
site: {ground: false, plot: [-5, -5, 20, 15]}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
`;
// a 0.6 m high deck east of the house, steps down on its east side, 1 m wide, 0.5 m north of the edge's middle
const deck = { op: 'feature.add', type: 'deck', name: 'Deck', points: [[8, 0], [12, 0], [12, 4], [8, 4]], height: 0.6, steps: { side: 'e', width: 1, offset: 0.5 } };
const stage = (cmds: unknown[], text = box) => stageCommands(text, cmds as any);
const house = (r: { document: { toString(): string } }) => HouseDocument.parse(r.document.toString()).house();

describe('stair.free', () => {
  test('the steps become a stair where they were, with their risers, and the deck loses its steps', () => {
    const r = stage([deck, { op: 'stair.free', from: 'Deck', as: 'st' }, { op: 'stair.set', stair: '@st', railing: 'right' }]);
    const raw = r.document.raw();
    expect(raw.site.features[0].steps).toBeUndefined();
    const st = raw.floors[0].stairs[0];
    // 0.6 m: 4 risers of 15 cm, the deck the top one: 3 treads of 30 cm out from x = 12, 1 m wide at y 2 ± 0.5 + 0.5
    expect(st).toMatchObject({ rect: [12, 2, 12.9, 3], up: 'w', rise: 0.45, steps: 3, material: 'decking', under: 'solid', under_material: 'timber', railing: 'right' });
    const h = house(r);
    const L = stairLayout(h.floors[0].stairs[0]!, h.floors[0].height);
    expect(st.z).toBeUndefined();                                    // its foot is the floor's level, the garden's here
    expect(L.riser).toBeCloseTo(0.15, 3);
    expect(L.base + L.rise + L.riser).toBeCloseTo(0.6, 3);           // one riser more is the deck's top
    const treads = L.parts[0]!.treads;
    expect(treads[0]!.rect[2]).toBeCloseTo(12.9, 3);                 // the lowest tread is the outermost
    expect(treads.at(-1)!.rect[0]).toBeCloseTo(12, 3);               // the top one meets the deck's edge
    expect(r.changes.find((c: any) => c.op === 'stair.free')).toMatchObject({ from: 'site:deck:deck', stair: 'ground.stairs[0]', steps: 3 });
  });

  test('a deck at the floor\'s level, below the floor: z is the ground below the floor', () => {
    const text = box.replace('z: 0\n', 'z: 0.5\n');
    const r = stage([{ ...deck, level: 'ground', z: -0.02 }, { op: 'stair.free', from: 'Deck' }], text);
    const st = r.document.raw().floors[0].stairs[0];
    // top 0.48 above the garden, 3 risers of 16 cm; the stair's foot is the garden, 0.5 under the floor
    expect(st).toMatchObject({ z: -0.5, steps: 2, rise: 0.32 });
  });

  test('a low deck gets a single step (the owner\'s terrace steps: 0.1 m up, 0.2 m high, 0.76 m wide on the west)', () => {
    const low = { op: 'feature.add', type: 'deck', name: 'Terrass trappa', points: [[-2.14, 7.6], [0, 7.6], [0, 8.4], [-2.14, 8.4]], z: 0.1, steps: { side: 'w', width: 0.76 }, sides: 'lattice', material: 'decking_grey' };
    const r = stage([low, { op: 'stair.free', from: 'Terrass trappa' }]);
    expect(r.document.raw().floors[0].stairs[0]).toEqual({ rect: [-2.44, 7.62, -2.14, 8.38], up: 'e', rise: 0.15, steps: 1, material: 'decking_grey', under: 'solid', under_material: 'lattice' });
    const h = house(r), L = stairLayout(h.floors[0].stairs[0]!, h.floors[0].height);
    expect(L.parts[0]!.treads.map((t) => t.z)).toEqual([0.15]);
  });

  test('a railing on the free sides keeps leaving the steps\' edge out', () => {
    const d = { ...deck, railing: true };
    const before = railingRuns(house(stage([d])), house(stage([d])).site.features![0]!);
    const r = stage([d, { op: 'stair.free', from: 'site.features[0]' }]);
    const h = house(r);
    expect(r.document.raw().site.features[0].railing).toEqual({ gaps: [{ side: 'e', width: 4.1, offset: 0 }] });
    expect(railingRuns(h, h.site.features![0]!)).toEqual(before);
  });

  test('a deck without steps, a fence and an edge not square to the floor are refused', () => {
    const fails = (cmds: unknown[], re: RegExp) => { let e: any; try { stage(cmds); } catch (x) { e = x; } expect(String(e?.message)).toMatch(re); };
    const { steps: _s, ...bare } = deck;
    fails([bare, { op: 'stair.free', from: 'Deck' }], /has no steps/);
    fails([{ op: 'feature.add', type: 'fence', name: 'F', points: [[0, -2], [4, -2]] }, { op: 'stair.free', from: 'F' }], /takes a deck or a terrace/);
    fails([{ ...deck, points: [[8, 0], [12, 0], [13, 4], [8, 4]] }, { op: 'stair.free', from: 'Deck' }], /not square/);
    fails([bare, { op: 'stair.free', from: 'all' }], /no deck or terrace has steps/);
  });

  test('"all": every deck and terrace with steps', () => {
    const r = stage([deck, { ...deck, name: 'Terrace', type: 'terrace', points: [[0, -4], [4, -4], [4, -1], [0, -1]], steps: 's' }, { op: 'stair.free', from: 'all' }]);
    const raw = r.document.raw();
    expect(raw.floors[0].stairs.map((s: any) => s.up)).toEqual(['w', undefined]);
    expect(raw.site.features.every((f: any) => f.steps === undefined)).toBe(true);
    expect(raw.floors[0].stairs[1]).toMatchObject({ material: 'slabs', under_material: 'stone' });
  });
});
