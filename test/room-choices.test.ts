// What the editor does with the rooms after a wall change (#421): the DOM-free part.
import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { neighbourRooms } from '../src/core/room-repair.ts';
import { applyMerge, applySplit, deletedWallPlan, drawnWallPlan, lineSplit, mergeLosses, mergeNeedsAsk, mergePlan, goneWallPlan, planNeedsAsk, trimmedWallPlan, extendedWallPlan, roomsByKey } from '../src/app/room-choices.ts';

const house = (rooms: string) => HouseDocument.parse(`house: T # keep me
floors:
  - id: main
    name: Main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0]}
      - {from: [8, 0], to: [8, 4]}
      - {from: [8, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
      - {from: [4, 0], to: [4, 4]}
    rooms:
${rooms}
`);
const TWO = `      - {key: a, name: A, floor: wood_floor, area: kitchen, rects: [[0, 0, 4, 4]]}
      - {key: b, name: B, floor: tile, area: hall, rects: [[4, 0, 8, 4]]}`;
const PLAIN = `      - {key: a, name: A, floor: wood_floor, rects: [[0, 0, 4, 4]]}
      - {key: b, name: B, floor: wood_floor, rects: [[4, 0, 8, 4]]}`;

describe('room choices', () => {
  test('a chain splits the room with its last wall, and does not ask again for a split already answered', () => {
    const doc = house(PLAIN);
    expect(drawnWallPlan(doc, 'main', [[0, 2], [2, 2]]).split).toEqual([]);
    expect(drawnWallPlan(doc, 'main', [[0, 2], [2, 2], [2, 0]]).split.map((s) => s.key)).toEqual(['a']);
    expect(drawnWallPlan(doc, 'main', [[0, 2], [4, 2], [4, 2.5]]).split).toEqual([]);
  });

  test('a merge that drops more than a name is asked, and says what goes', () => {
    const doc = house(TWO), m = deletedWallPlan(doc, 'main.walls[4]')!.merge[0]!;
    expect(mergeNeedsAsk(doc, m)).toBe(true);
    expect(mergeLosses(doc, m, 'a').map((l) => `${l.key}.${l.field}`).sort()).toEqual(['b.area', 'b.floor', 'b.name']);
    expect(mergeLosses(doc, m, 'b').map((l) => `${l.key}.${l.field}`).sort()).toEqual(['a.area', 'a.floor', 'a.name']);
    expect(mergeLosses(doc, m, 'a', 'Both').map((l) => l.field).filter((f) => f === 'name')).toHaveLength(2);
    expect(doc.toString()).toBe(house(TWO).toString());          // trying changes nothing
    const plain = house(PLAIN);
    expect(mergeNeedsAsk(plain, deletedWallPlan(plain, 'main.walls[4]')!.merge[0]!)).toBe(false);
  });

  test('"Merge with": neighbours, the kept room and its name', () => {
    const doc = house(TWO);
    expect(neighbourRooms(doc, 'main', 'a')).toEqual(['b']);
    const m = mergePlan(doc, 'main', ['a', 'b'])!;
    applyMerge(doc, m.plan, m.merge, { keep: 'b', name: 'Big' });
    expect([...roomsByKey(doc, 'main').keys()]).toEqual(['b']);
    expect(roomsByKey(doc, 'main').get('b')).toMatchObject({ name: 'Big', floor: 'tile', area: 'hall' });
    expect(doc.toString()).toContain('# keep me');
  });

  test('a split line makes two rooms; a line that stops short makes none', () => {
    const doc = house(TWO);
    expect(lineSplit(doc, 'main', 'a', [[0, 2], [2, 2]])).toBeNull();
    const s = lineSplit(doc, 'main', 'a', [[0, 2], [4, 2]])!;
    applySplit(doc, s.plan, s.split, { keep: 1, names: ['Nook', null] });
    const rooms = roomsByKey(doc, 'main');
    expect(rooms.size).toBe(3);
    expect(rooms.get('a')).toMatchObject({ area: 'kitchen', floor: 'wood_floor' });
    expect([...rooms.values()].map((r) => r.name)).toContain('Nook');
  });

  test('a wall already deleted, a trimmed piece and an extended wall give the same plans as a delete or a drawn wall', () => {
    const doc = house(TWO), wall = doc.raw().floors[0].walls[4], was = deletedWallPlan(doc, 'main.walls[4]')!;
    expect(planNeedsAsk(doc, was)).toBe(true);
    expect(trimmedWallPlan(doc, 'main', 4, [[4, 0], [4, 4]])!.merge[0]!.keys).toEqual(was.merge[0]!.keys);
    doc.remove(['floors', 0, 'walls', 4]);
    const now = doc.toString();
    expect(goneWallPlan(doc, 'main', wall)!.merge).toEqual(was.merge);
    expect(doc.toString()).toBe(now);                            // worked out on a copy
    expect(extendedWallPlan(doc, 'main', [2, 0], [2, 4])!.split.map((s) => s.key)).toEqual(['a']);
  });
});
