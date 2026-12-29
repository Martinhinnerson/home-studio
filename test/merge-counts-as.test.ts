// #905: how a room counts in the area totals (counts_as, #882) when two rooms become one.
import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { changeBoundary, roomChangeFor } from '../src/core/room-repair.ts';
import { deletedWallPlan, mergeLosses, mergeNeedsAsk } from '../src/app/room-choices.ts';
import { stageCommands, type EditCommand } from '../src/app/commands.ts';
import { areaTotals } from '../src/geom/area-totals.ts';

// a (larger) keeps the merged room; b vanishes
const text = (a: string, b: string) => `house: T
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [10, 0], outer: true}
      - {from: [10, 0], to: [10, 4], outer: true}
      - {from: [10, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
      - {from: [6, 0], to: [6, 4]}
    rooms:
      - {key: a, name: A, rects: [[0, 0, 6, 4]]${a}}
      - {key: b, name: B, rects: [[6, 0, 10, 4]]${b}}
`;
const del = { op: 'wall.delete', wall: 'main.walls[4]' } as const;
const merge = (a: string, b: string) => {
  const doc = HouseDocument.parse(text(a, b)), r = changeBoundary(doc, del);
  return { room: doc.raw().floors[0].rooms[0] as any, merged: r.rooms.merged[0] as any, doc };
};
const losses = (a: string, b: string) => {
  const doc = HouseDocument.parse(text(a, b)), m = deletedWallPlan(doc, del.wall)!.merge[0]!;
  return { ask: mergeNeedsAsk(doc, m), lost: mergeLosses(doc, m).filter((l) => l.field !== 'name').map((l) => [l.key, l.field, l.value]) };
};

describe('counts_as when rooms are merged', () => {
  test('both say the same: kept, nothing to tell', () => {
    const r = merge(', counts_as: none', ', counts_as: none');
    expect(r.room.counts_as).toBe('none');
    expect(r.merged).toEqual({ into: 'a', from: ['b'] });
    expect(losses(', counts_as: none', ', counts_as: none')).toEqual({ ask: false, lost: [] });
  });

  test('only the vanishing room says it, the same as worked out for the kept one: kept', () => {
    const r = merge('', ', counts_as: living');
    expect(r.room.counts_as).toBe('living');
    expect(r.merged).toEqual({ into: 'a', from: ['b'] });
    expect(losses('', ', counts_as: living')).toEqual({ ask: false, lost: [] });
  });

  test('only the vanishing room says otherwise: the kept room keeps its own, and it is told', () => {
    const r = merge('', ', counts_as: none');
    expect('counts_as' in r.room).toBe(false);
    expect(r.merged.counts_as).toEqual({ kept: 'living', dropped: { b: 'none' } });
    expect(areaTotals(r.doc.house())[0]!.living).toBeGreaterThan(35);
    expect(losses('', ', counts_as: none')).toEqual({ ask: true, lost: [['b', 'counts_as', 'none']] });
    expect(roomChangeFor(HouseDocument.parse(text('', ', counts_as: none')), del).merge[0]!.conflicts)
      .toEqual([{ field: 'counts_as', values: [{ key: 'a', value: 'living' }, { key: 'b', value: 'none' }] }]);
  });

  test('only the kept room says it: the vanishing room counts otherwise from now on, and it is told', () => {
    const r = merge(', counts_as: none', '');
    expect(r.room.counts_as).toBe('none');
    expect(r.merged.counts_as).toEqual({ kept: 'none', dropped: { b: 'living' } });
    expect(losses(', counts_as: none', '')).toEqual({ ask: true, lost: [['b', 'counts_as', 'living']] });
  });

  test('take picks the room whose value the merged one gets', () => {
    const doc = HouseDocument.parse(text('', ', counts_as: secondary'));
    const r = changeBoundary(doc, del, { merge: [{ keep: 'a', take: { counts_as: 'b' } }] });
    expect(doc.raw().floors[0].rooms[0].counts_as).toBe('secondary');
    expect((r.rooms.merged[0] as any).counts_as).toEqual({ kept: 'secondary', dropped: { a: 'living' } });
  });

  test('a trim that merges reports it in the change', () => {
    const t = `house: T
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [10, 0], outer: true}
      - {from: [10, 0], to: [10, 8], outer: true}
      - {from: [10, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
      - {from: [0, 4], to: [10, 4]}
      - {from: [6, 0], to: [6, 4]}
    rooms:
      - {key: south-w, rects: [[0, 0, 6, 4]]}
      - {key: south-e, rects: [[6, 0, 10, 4]], counts_as: none}
      - {key: north, rects: [[0, 4, 10, 8]]}
`;
    const r = stageCommands(t, [{ op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'from' } as EditCommand]);
    expect(JSON.stringify(r.changes)).toContain('"counts_as":{"kept":"living","dropped":{"south-e":"none"}}');
  });
});
