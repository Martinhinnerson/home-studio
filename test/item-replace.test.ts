// item.replace (#724): another piece in the same place, keeping what makes the entry the same thing.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';

const TEXT = `# a test house
house: Test
components:
  dining: {type: chair, keys: {material: oak}}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], outer: true}
    furniture:
      - {type: sofa, at: [2, 1], rot: 90, z: 0.1, size: [2, 0.9, 0.8], material: "#aa0000", fabric: oak, name: Our sofa, entity: media_player.x, note: Bought 2019}   # the sofa
      - {type: chair, at: [5, 1], component: dining}
      - {type: chair, at: [6, 1], component: dining}
      - {type: closet, rect: [7, 1, 9, 1.6], sensor_doors: [2], entity: binary_sensor.closet, doors: 3}
      - {type: tv, at: [4, 4], size: [1.2, 0.06, 0.7], confirmed: [size], id: tv}
      - {type: box, at: [8, 4], size: [1, 1, 1], lamp: light.shelf, id: shelf}
`;
const stage = (cmds: unknown[]) => stageCommands(TEXT, cmds as any);
const fur = (r: any) => r.document.raw().floors[0].furniture;

describe('item.replace', () => {
  test('keeps place, turn, height, name, link, note and id; the old size and colours go', () => {
    const r = stage([{ op: 'item.replace', id: 'ground:sofa:our-sofa', type: 'armchair' }]);
    expect(fur(r)[0]).toEqual({ id: 'ground:sofa:our-sofa', type: 'armchair', at: [2, 1], rot: 90, z: 0.1, name: 'Our sofa', entity: 'media_player.x', note: 'Bought 2019' });
    expect(r.changes[0]).toMatchObject({ op: 'item.replace', id: 'ground:sofa:our-sofa', was: { type: 'sofa' }, type: 'armchair' });
    expect(r.document.toString()).toContain('# the sofa');
  });
  test('a given name is written, and what has no id of its own keeps the one it had (#728)', () => {
    const r = stage([{ op: 'item.replace', id: 'ground:sofa:our-sofa', type: 'armchair', name: 'Armchair' }]);
    expect(fur(r)[0]).toMatchObject({ id: 'ground:sofa:our-sofa', name: 'Armchair', entity: 'media_player.x' });
    expect(r.document.findItem('ground:sofa:our-sofa')).toBeTruthy();
    expect(() => stage([{ op: 'item.replace', id: 'shelf', type: 'bed', name: ' ' }])).toThrow(/non-empty/);
  });
  test('a name with a comma or a bracket stays one name in a one-line entry', () => {
    for (const name of ['Armchair, oak and upholstery', 'a} [b']) {
      const r = stage([{ op: 'item.replace', id: 'shelf', type: 'armchair', name }]);
      expect(fur(r)[5]).toEqual({ id: 'shelf', type: 'armchair', at: [8, 4], lamp: 'light.shelf', name });
    }
  });
  test('a library model brings its own size; a given size, colour and option are used', () => {
    const lib = fur(stage([{ op: 'item.replace', id: 'shelf', model: 'lib:cabinet-blue' }]))[5];
    expect(lib).toMatchObject({ id: 'shelf', type: 'box', model: 'lib:cabinet-blue', at: [8, 4], lamp: 'light.shelf' });
    expect(lib.size).toHaveLength(3);
    expect(lib.size).not.toEqual([1, 1, 1]);
    expect(fur(stage([{ op: 'item.replace', id: 'shelf', type: 'kitchen', size: ['240 cm', 0.62, 2.2], units: 4, material: 'oak' }]))[5])
      .toMatchObject({ type: 'kitchen', size: [2.4, 0.62, 2.2], units: 4, material: 'oak' });
  });
  test('a thing placed by a rect stands at its middle; a closet keeps the sensors of its doors', () => {
    const id = 'ground:closet:closet';
    const other = fur(stage([{ op: 'item.replace', id, type: 'bookcase' }]))[3];
    expect(other).toEqual({ id, type: 'bookcase', at: [8, 1.3], entity: 'binary_sensor.closet' });
    expect(fur(stage([{ op: 'item.replace', id, type: 'closet', size: [1.8, 0.6, 2.2] }]))[3]).toEqual({ type: 'closet', at: [8, 1.3], size: [1.8, 0.6, 2.2], sensor_doors: [2], entity: 'binary_sensor.closet' });
  });
  test('several in one batch: each keeps its own id, though the ids came from the old type', () => {
    const r = stage(['ground:chair:chair', 'ground:chair:chair-2'].map((id) => ({ op: 'item.replace', id, type: 'armchair' })));
    expect(fur(r).slice(1, 3)).toEqual([{ id: 'ground:chair:chair', type: 'armchair', at: [5, 1] }, { id: 'ground:chair:chair-2', type: 'armchair', at: [6, 1] }]);
  });
  test('a confirmed size is refused, and allowed with unlock', () => {
    const cmd = { op: 'item.replace', id: 'tv', type: 'tv', size: [1.5, 0.06, 0.9] };
    expect(() => stage([cmd])).toThrow(/tv size is confirmed/);
    expect(fur(stage([{ op: 'unlock', quantities: ['tv:size'] }, cmd]))[4].size).toEqual([1.5, 0.06, 0.9]);
    expect(() => stage([{ op: 'item.replace', id: 'tv', type: 'sofa' }])).toThrow(/tv size is confirmed/);
  });
  test('bad input is refused in words', () => {
    expect(() => stage([{ op: 'item.replace', id: 'tv' }])).toThrow(/give the new piece/);
    expect(() => stage([{ op: 'item.replace', id: 'tv', type: 'sofaa' }])).toThrow(/unknown type 'sofaa'/);
    expect(() => stage([{ op: 'item.replace', id: 'tv', model: 'lib:nope' }])).toThrow(/no library model/);
    expect(() => stage([{ op: 'item.replace', id: 'tv', type: 'sofa', at: [1, 1] }])).toThrow(/unknown field 'at'/);
    expect(() => stage([{ op: 'item.replace', id: 'nope', type: 'sofa' }])).toThrow(/unknown item/);
  });
});
