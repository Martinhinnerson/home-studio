import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { deleteLosses, floorAfterDelete, floorBlock, tryFloor } from '../src/app/floor-change.ts';

// two storeys and a cellar, and a shed of one floor beside them
const HOUSE = `house: Test
floors:
  - id: cellar
    name: Cellar
    z: -2.5
    height: 2.5
    walls:
      - {from: [0, 0], to: [4, 0]}
  - id: ground
    name: Ground
    z: 0
    height: 2.7
    walls:
      - {from: [0, 0], to: [4, 0]}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 4, 3]]}
    stairs:
      - {rect: [0.5, 0.5, 3.5, 1.4], up: e, rise: 2.7}
  - id: upper
    name: Upper
    z: 2.7
    height: 2.5
    walls:
      - {from: [0, 0], to: [4, 0]}
      - {from: [4, 0], to: [4, 3]}
    lamps:
      - {entity: light.made_up, kind: ceiling, at: [2, 1.5]}
  - id: shed
    name: Shed
    building: Shed
    z: 0
    height: 2.2
    walls:
      - {from: [8, 0], to: [10, 0]}
  - id: roof
    kind: roof
    roofs:
      - {name: Main, type: gable, pitch: 30, floor: upper}
`;
const doc = (text = HOUSE) => HouseDocument.parse(text);
const del = (d: HouseDocument, floor: string) => tryFloor({ doc: d }, { op: 'floor.delete', floor, force: true } as any);

describe('deleting and moving a floor in the editor', () => {
  const house = doc().house({ dir: '.' });

  test('what is plainly in the way', () => {
    expect(floorBlock(house, 'upper', 'delete')).toEqual({ stairsOn: 'ground' });
    expect(floorBlock(house, 'ground', 'delete')).toBeNull();
    expect(floorBlock(house, 'upper', 'up')).toBe('top');
    expect(floorBlock(house, 'cellar', 'down')).toBe('bottom');
    expect(floorBlock(house, 'shed', 'up')).toBe('only-to-move');
    expect(floorBlock(house, 'shed', 'delete')).toBeNull();       // the building goes with it
    const one = doc('house: One\nfloors:\n  - {id: ground, z: 0, walls: [{from: [0, 0], to: [4, 0]}]}\n').house({ dir: '.' });
    expect(floorBlock(one, 'ground', 'delete')).toBe('only-floor');
  });

  test('the floor shown afterwards: below, else above, else the main house', () => {
    expect(floorAfterDelete(house, 'upper')).toBe('ground');
    expect(floorAfterDelete(house, 'cellar')).toBe('ground');
    expect(floorAfterDelete(house, 'shed')).toBe('ground');
  });

  test('what goes with a floor, on a copy', () => {
    const d = doc(), before = d.toString();
    const l = deleteLosses(house, d, 'upper', del(d, 'upper'));
    expect(d.toString()).toBe(before);
    expect(l).toMatchObject({ walls: 2, rooms: 0, things: 1, links: 1, confirmed: 0, roofsMoved: 1, roofTo: 'ground', roofsGone: 0, floorsAbove: 0, down: 0 });
  });

  test('a floor in the middle: the ones above come down', () => {
    const d = doc(), l = deleteLosses(house, d, 'ground', del(d, 'ground'));
    expect(l).toMatchObject({ rooms: 1, stairs: 1, down: 2.7, floorsAbove: 1 });
  });

  test('confirmed measurements: those on the floor are counted, another floor\'s is kept by the guard', () => {
    const own = doc(HOUSE.replace('- {from: [4, 0], to: [4, 3]}', '- {from: [4, 0], to: [4, 3], confirmed: [length]}'));
    expect(deleteLosses(house, own, 'upper', del(own, 'upper')).confirmed).toBe(1);
    const above = doc(HOUSE.replace('    z: 2.7\n', '    z: 2.7\n    confirmed: [z]\n'));
    expect(() => del(above, 'ground')).toThrow(/confirmed/);
    expect(() => tryFloor({ doc: above }, { op: 'floor.move', floor: 'upper', to: 'down' } as any)).toThrow(/confirmed/);
  });
});
