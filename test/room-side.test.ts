import { describe, expect, test } from 'bun:test';
import { roomChanges, roomDragCommand, shapeHandles, type Handle, type RoomShape } from '../src/app/tool-logic.ts';

const rect: RoomShape = { rects: [[0, 0, 4, 3]] };
const handle = (s: RoomShape, kind: Handle['kind'], i: number, k?: number) =>
  shapeHandles(s).find((h) => h.kind === kind && h.i === i && (h.kind === 'mid' || h.rect === k))!;

describe('roomDragCommand', () => {
  test('a rect edge moves that side, outward positive, ignoring movement along it', () => {
    const cases: [number, [number, number], number][] = [[0, [0.3, -1], 1], [1, [1, 0.3], 1], [2, [0.3, 1], 1], [3, [-1, 0.3], 1]];
    for (const [side, d, by] of cases) expect(roomDragCommand(rect, handle(rect, 'edge', side, 0), [0, 0], d)).toEqual({ op: 'room.move-side', side, by });
    expect(roomDragCommand(rect, handle(rect, 'edge', 1, 0), [4, 1], [3.5, 1])).toEqual({ op: 'room.move-side', side: 1, by: -0.5 });
    expect(roomDragCommand(rect, handle(rect, 'edge', 1, 0), [4, 1], [4, 2])).toBeNull();
  });
  test('a corner of a one-rect room moves its two sides', () => {
    expect(roomDragCommand(rect, handle(rect, 'vertex', 2, 0), [4, 3], [5, 3.5])).toEqual({ op: 'room.move-side', sides: [{ side: 1, by: 1 }, { side: 2, by: 0.5 }] });
    expect(roomDragCommand(rect, handle(rect, 'vertex', 0, 0), [0, 0], [-1, 0.5])).toEqual({ op: 'room.move-side', sides: [{ side: 3, by: 1 }, { side: 0, by: -0.5 }] });
    expect(roomDragCommand(rect, handle(rect, 'vertex', 2, 0), [4, 3], [5, 3])).toEqual({ op: 'room.move-side', side: 1, by: 1 });
    expect(roomDragCommand(rect, handle(rect, 'vertex', 2, 0), [4, 3], [4, 3])).toBeNull();
  });
  test('a polygon edge is outward whichever way the outline turns', () => {
    const ccw: RoomShape = { points: [[0, 0], [4, 0], [4, 3], [0, 3]] };
    const cw: RoomShape = { points: [[0, 0], [0, 3], [4, 3], [4, 0]] };
    expect(roomDragCommand(ccw, handle(ccw, 'edge', 1), [4, 1], [4.5, 2])).toEqual({ op: 'room.move-side', side: 1, by: 0.5 });
    expect(roomDragCommand(cw, handle(cw, 'edge', 2), [4, 1], [4.5, 2])).toEqual({ op: 'room.move-side', side: 2, by: 0.5 });
    expect(roomDragCommand(cw, handle(cw, 'edge', 0), [0, 1], [0.5, 1])).toEqual({ op: 'room.move-side', side: 0, by: -0.5 });
  });
  test('polygon corners, new corners and rooms of several rects reshape only this room', () => {
    const poly: RoomShape = { points: [[0, 0], [4, 0], [4, 3], [0, 3]] };
    expect(roomDragCommand(poly, handle(poly, 'vertex', 2), [4, 3], [5, 4])).toEqual({ op: 'room.reshape', points: [[0, 0], [4, 0], [5, 4], [0, 3]] });
    expect(roomDragCommand(poly, handle(poly, 'vertex', 2), [4, 3], [4, 3])).toBeNull();
    expect(roomDragCommand(rect, { kind: 'mid', i: 0, at: [2, 0] }, [2, 0], [2, -1])).toEqual({ op: 'room.reshape', points: [[0, 0], [2, -1], [4, 0], [4, 3], [0, 3]] });
    const two: RoomShape = { rects: [[0, 0, 2, 2], [2, 0, 4, 2]] };
    expect(roomDragCommand(two, handle(two, 'edge', 2, 1), [3, 2], [3, 2.5])).toEqual({ op: 'room.reshape', rects: [[0, 0, 2, 2], [2, 0, 4, 2.5]] });
    expect(roomDragCommand(two, handle(two, 'vertex', 2, 1), [4, 2], [5, 2])).toEqual({ op: 'room.reshape', rects: [[0, 0, 2, 2], [2, 0, 5, 2]] });
  });
});

test('roomChanges gives each named room its new outline and both areas', () => {
  const before = [{ key: 'a', rects: [[0, 0, 4, 3]] }, { key: 'b', rects: [[4, 0, 6, 3]] }];
  const after = [{ key: 'a', rects: [[0, 0, 5, 3]] }, { key: 'b', rects: [[5, 0, 6, 3]] }];
  expect(roomChanges(before, after, ['b', 'gone'])).toEqual([{ key: 'b', at: [5.5, 1.5], rings: [[[5, 0], [6, 0], [6, 3], [5, 3]]], from: 6, to: 3 }]);
});
