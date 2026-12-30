// "Put it down" (#1001): what a piece comes to stand on, and what it leaves alone.
import { describe, expect, test } from 'bun:test';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { HouseDocument } from '../src/app/document.ts';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { deckTop } from '../src/geom/site-features.ts';

const HOUSE = `house: Made up
site:
  grade: -0.3
  outdoor:
    - {id: chair, type: chair, at: [2, -2], z: 0.9}      # hangs over the deck
    - {id: pot, type: cylinder, at: [9, -8], z: 0.5}
    - {id: garden-table, type: table, at: [9, -4], size: [1.6, 0.9, 0.74]}
    - {id: jug, type: cylinder, at: [9, -4], h: 0.2, z: 1.5}
    - {id: buried, type: chair, at: [3, -1.5]}
    - {id: edge, type: sofa, at: [6.05, -1], size: [0.8, 0.8, 0.8], z: 0.6}      # its middle is 5 cm off the deck
    - {id: past, type: sofa, at: [6.3, -1], size: [0.8, 0.8, 0.8], z: 0.6}
  features:
    - {type: deck, id: deck, name: Terrace, points: [[0, -3], [6, -3], [6, -0.15], [0, -0.15]], height: 0.25}
floors:
  - id: main
    name: Ground floor
    z: 0
    height: 2.5
    walls: [{from: [0, 0], to: [6, 0]}, {from: [6, 0], to: [6, 4]}, {from: [6, 4], to: [0, 4]}, {from: [0, 4], to: [0, 0]}]
    rooms: [{key: living, name: Living, rects: [[0, 0, 6, 4]]}]
    furniture:
      - {id: sofa, type: sofa, at: [1.5, 1], z: 0.4}      # too high
      - {id: table, type: table, at: [4, 2], size: [1.6, 0.9, 0.74], z: 0.3}
      - {id: bowl, type: cylinder, at: [4, 2], h: 0.1, z: 1.04}
      - {id: vase, type: cylinder, at: [4.6, 2.2], h: 0.2, z: 1.6}
      - {id: out, type: chair, at: [1, -1], z: 0}
      - {id: low, type: chair, at: [5, 3.5], z: -0.2}
      - {id: right, type: chair, at: [0.6, 3.4]}
  - id: upper
    z: 2.8
    height: 2.4
    walls: [{from: [0, 0], to: [6, 0]}, {from: [6, 0], to: [6, 4]}, {from: [6, 4], to: [0, 4]}, {from: [0, 4], to: [0, 0]}]
    rooms: [{key: bed, name: Bedroom, rects: [[0, 0, 6, 4]]}]
    balconies: [{rect: [1, 4.15, 3, 5.4], against: n}]
    voids: [{rect: [4, 0.2, 5.8, 1.8]}]
    furniture:
      - {id: seat, type: chair, at: [2, 4.8], z: 0.2}
      - {id: over, type: chair, at: [5, 1], z: 0}
`;
const drop = (...ids: string[]) => {
  const doc = HouseDocument.parse(HOUSE), changes = applyCommands(doc, ids.map((id): EditCommand => ({ op: 'item.drop-down', id }))) as any[];
  const all = (h: any): any[] => [...h.site.outdoor, ...h.floors.flatMap((f: any) => f.furniture)];
  return { changes, text: doc.toString(), z: (id: string) => all(doc.raw()).find((i) => i.id === id).z };
};

describe('what a piece comes to stand on', () => {
  for (const [id, z, on] of [
    ['sofa', 0, 'floor'], ['chair', 0.25, 'deck'], ['pot', 0, 'ground'], ['jug', 0.74, 'item'], ['buried', 0.25, 'deck'], ['vase', 1.04, 'item'],
    ['out', -0.05, 'deck'], ['low', 0, 'floor'], ['seat', 0, 'balcony'], ['edge', 0.25, 'deck'], ['past', 0, 'ground'], ['over', -2.8, 'floor'],
  ] as const) test(`${id}: ${on}`, () => {
    const r = drop(id);
    expect([r.changes[0].on, r.z(id)]).toEqual([on, z]);
  });

  test('comments stay, and so does everything else', () => {
    const lines = drop('sofa').text.split('\n'), was = HOUSE.split('\n');
    expect(lines.filter((l, i) => l !== was[i]).map((l) => l.trim())).toEqual([expect.stringMatching(/id: sofa.*z: 0 *\} +# too high/)]);
  });
  test('what stands on it comes along', () => {
    const r = drop('table');
    expect([r.z('table'), r.z('bowl'), r.z('vase'), r.changes[0].carried]).toEqual([0, 0.74, 1.6, ['bowl']]);
  });
  test('several, one after the other: the vase lands on the table that was put down before it', () => {
    const r = drop('table', 'vase');
    expect([r.z('table'), r.z('vase')]).toEqual([0, 0.74]);
  });
  test('with nothing to do nothing is written', () => {
    const r = drop('right');
    expect([r.text, r.changes[0].by]).toEqual([HOUSE, 0]);
  });
});

test('on a slope a garden thing stands on the ground at its middle', () => {
  const doc = HouseDocument.parse(`house: Slope\nsite: {grade: 0, plot: [0, 0, 20, 20], terrain: {corners: [0, 2, 2, 0], tension: 0, step: 1}, outdoor: [{id: it, type: chair, at: [10, 10], z: 0.7}]}\nfloors: [{id: main, z: 0, walls: [], rooms: []}]\n`);
  applyCommands(doc, [{ op: 'item.drop-down', id: 'it' }]);
  expect(doc.raw().site.outdoor[0].z).toBe(0);
});

test('a confirmed height is not changed without an unlock', () => {
  const doc = HouseDocument.parse(HOUSE.replace('at: [1.5, 1], z: 0.4', 'at: [1.5, 1], z: 0.4, confirmed: [z]'));
  expect(() => applyCommands(doc, [{ op: 'item.drop-down', id: 'sofa' }])).toThrow(/confirmed/);
});

test('on a slope the built model has the piece on the deck, whether it hung over it or was sunk into it', async () => {
  for (const z of [2, 0.1]) {
    const doc = HouseDocument.parse(`house: Slope\nsite: {grade: 0, plot: [0, 0, 20, 20], terrain: {corners: [0, 2, 2, 0], tension: 0, step: 1}, features: [{type: terrace, id: t, points: [[8, 8], [12, 8], [12, 12], [8, 12]], height: 0.3}], outdoor: [{id: it, type: box, at: [9, 10], z: ${z}}]}\nfloors: [{id: main, z: 0, walls: [], rooms: []}]\n`);
    applyCommands(doc, [{ op: 'item.drop-down', id: 'it' }]);
    const { house } = loadHouse(doc.toString()), r = await build(house, { modelOnly: true, readFile: async (p) => { throw new Error(p); } });
    let at: number | undefined;
    const walk = (n: any): void => { if (n.extras?.uid === 'it' && n.loc) at = n.loc[2]; (n.children ?? []).forEach(walk); };
    r.nodes.forEach(walk);
    expect(at).toBeCloseTo(deckTop(house, house.site.features![0]!), 3);
    expect(at).toBeGreaterThan(1.4);
  }
});
