import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/app/document.ts';
import { addOpening, addRoom, addWall, floorWalls, moveOpening, moveWall, moveWallEnd, openingAt, setFinish, setRoomFloor, turnItem, moveItem } from '../src/app/edits.ts';
import { History } from '../src/app/history.ts';
import { previewBuild } from '../src/app/preview-build.ts';

const TEXT = `# a test house
house: Test
floors:
  - id: ground   # the ground floor
    name: Ground floor
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], outer: true, openings: [{type: window, offset: 2, width: 1.2}]}
      - {from: [10, 0], to: [10, 8], outer: true}
      - [4, 0, 4, 8]
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 4, 8]], floor: wood_floor}
    furniture:
      - {type: sofa, at: [2, 1], size: [2, 0.9], name: Sofa}
      - {type: rug, rect: [1, 3, 3, 4], name: Rug}
`;
const doc = () => HouseDocument.parse(TEXT);

describe('edits', () => {
  test('add a wall keeps comments', () => {
    const d = doc();
    const src = addWall(d, 0, [0, 8], [10, 8], { outer: true });
    expect(src).toBe('ground.walls[3]');
    expect(d.get(['floors', 0, 'walls', 3])).toEqual({ from: [0, 8], to: [10, 8], outer: true });
    expect(d.toString()).toContain('# the ground floor');
    expect(d.toString()).toContain('# a test house');
  });
  test('moving a wall end drags the corner along', () => {
    const d = doc();
    moveWallEnd(d, 'ground.walls[0]', 'to', [11, 0]);
    expect(d.get(['floors', 0, 'walls', 0, 'to'])).toEqual([11, 0]);
    expect(d.get(['floors', 0, 'walls', 1, 'from'])).toEqual([11, 0]);
    // its window stays where it was (measured from `from`)
    expect(d.get(['floors', 0, 'walls', 0, 'openings', 0, 'offset'])).toBe(2);
  });
  test('moving `from` keeps the openings in place', () => {
    const d = doc();
    moveWallEnd(d, 'ground.walls[0]', 'from', [1, 0], false);
    expect(d.get(['floors', 0, 'walls', 0, 'openings', 0, 'offset'])).toBe(1);
  });
  test('moving a whole wall stretches the walls joined to it; short form stays short', () => {
    const d = doc();
    moveWall(d, 'ground.walls[1]', [0.5, 0]);
    expect(d.get(['floors', 0, 'walls', 1])).toMatchObject({ from: [10.5, 0], to: [10.5, 8] });
    expect(d.get(['floors', 0, 'walls', 0, 'to'])).toEqual([10.5, 0]);
    moveWall(d, 'ground.walls[2]', [0.25, 0], false);
    expect(d.get(['floors', 0, 'walls', 2])).toEqual([4.25, 0, 4.25, 8]);
  });
  test('openings: add, refuse overlaps, slide', () => {
    const d = doc();
    const i = addOpening(d, 'ground.walls[0]', 6, 'door');
    expect(i).toBe(1);
    const op = d.get(['floors', 0, 'walls', 0, 'openings', 1]) as any;
    expect(op).toMatchObject({ type: 'door', offset: 5.55, width: 0.9 });
    expect(op.door.name).toBe('Door 1');
    expect(() => addOpening(d, 'ground.walls[0]', 2.5, 'window')).toThrow();
    moveOpening(d, 'ground.walls[0]', 0, 0.1);
    expect(d.get(['floors', 0, 'walls', 0, 'openings', 0, 'offset'])).toBe(0);
    expect(openingAt(d.get(['floors', 0, 'walls', 0]), 6)).toBe(1);
    // a short-form wall becomes {from, to} to take an opening
    addOpening(d, 'ground.walls[2]', 4, 'open');
    expect(d.get(['floors', 0, 'walls', 2])).toMatchObject({ from: [4, 0], to: [4, 8], openings: [{ type: 'open', offset: 3.5, width: 1 }] });
  });
  test('rooms', () => {
    const d = doc();
    const src = addRoom(d, 0, { rect: [10, 8, 4, 0] });
    expect(src).toBe('ground.rooms[1]');
    expect(d.get(['floors', 0, 'rooms', 1])).toEqual({ key: 'room1', name: 'Room 1', rects: [[4, 0, 10, 8]], floor: 'wood_floor' });
    addRoom(d, 0, { points: [[0, 0], [0, 2], [2, 2]] });
    expect((d.get(['floors', 0, 'rooms', 2]) as any).points).toEqual([[2, 2], [0, 2], [0, 0]]);
    setRoomFloor(d, 'ground.rooms[0]', 'herringbone');
    expect(d.get(['floors', 0, 'rooms', 0, 'floor'])).toBe('herringbone');
  });
  test('paint sets the wall face finish, a property of the wall', () => {
    const d = doc();
    setFinish(d, 'ground.walls[0]', 'n', '#c8d6e5');
    expect(d.get(['floors', 0, 'walls', 0, 'finish'])).toEqual({ n: '#c8d6e5' });
    setFinish(d, 'ground.walls[2]', 'e', 'wall_tiles');
    expect(d.get(['floors', 0, 'walls', 2])).toEqual({ from: [4, 0], to: [4, 8], finish: { e: 'wall_tiles' } });
    setFinish(d, 'ground.walls[0]', 'n', null);
    expect(d.get(['floors', 0, 'walls', 0, 'finish'])).toBeUndefined();
  });
  test('move and turn items', () => {
    const d = doc();
    const uid = d.house().floors[0].furniture[0].uid;
    moveItem(d, uid, [3, 2]);
    expect(d.get(['floors', 0, 'furniture', 0, 'at'])).toEqual([3, 2]);
    turnItem(d, uid, 90);
    expect(d.get(['floors', 0, 'furniture', 0, 'rot'])).toBe(90);
    const rug = d.house().floors[0].furniture[1].uid;
    turnItem(d, rug, 90);
    expect(d.get(['floors', 0, 'furniture', 1, 'rect'])).toEqual([1.5, 2.5, 2.5, 4.5]);
  });
  test('floorWalls reads both wall forms with thickness', () => {
    const w = floorWalls(doc().raw(), 0);
    expect(w.map((x) => x.thickness)).toEqual([0.3, 0.3, 0.12]);
    expect(w[2].from).toEqual([4, 0]);
  });
  test('undo and redo as text snapshots', () => {
    const h = new History();
    const d = doc();
    const before = d.toString();
    h.push(before);
    addWall(d, 0, [0, 8], [10, 8]);
    const after = d.toString();
    expect(h.undo(after)).toBe(before);
    expect(h.redo(before)).toBe(after);
    expect(h.canRedo).toBe(false);
  });
  test('the preview model rebuilds only changed floors', () => {
    const d = doc();
    const cache = new Map();
    const a = previewBuild(d.house(), cache);
    expect(a[0].extras).toMatchObject({ floor: 'ground' });
    const walls = a[0].children!.filter((c) => c.extras?.role === 'walls');
    expect(walls.length).toBe(3);
    expect(a[0].children!.some((c) => c.extras?.role === 'wall_upper' && c.extras?.upper === 1)).toBe(true);
    const b = previewBuild(d.house(), cache);
    expect(b[0]).toBe(a[0]);
    setFinish(d, 'ground.walls[0]', 'n', '#112233');
    const c = previewBuild(d.house(), cache);
    expect(c[0]).not.toBe(a[0]);
  });
});
