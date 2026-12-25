// Wires and pipes drawn on the plan follow what moves (#654): group.move and structure.mirror, and pins for the
// building operations, which already took them along.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { COTTAGE } from './fixtures/building/cottage-text.ts';

const HOUSE = `house: T
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {id: s, from: [0, 0], to: [4, 0], outer: true}
      - {id: e, from: [4, 0], to: [4, 3], outer: true}
      - {id: n, from: [4, 3], to: [0, 3], outer: true}
      - {id: w, from: [0, 3], to: [0, 0], outer: true}
      # a shed drawn on the same floor
      - {id: s2, from: [10, 0], to: [13, 0], outer: true}
      - {id: e2, from: [13, 0], to: [13, 2], outer: true}
      - {id: n2, from: [13, 2], to: [10, 2], outer: true}
      - {id: w2, from: [10, 2], to: [10, 0], outer: true}
    rooms:
      - {key: a, rects: [[0.15, 0.15, 3.85, 2.85]]}
      - {key: shed, rects: [[10.15, 0.15, 12.85, 1.85]]}
    hidden:
      # the floor loop
      - {id: loop, kind: heating, path: [[1, 1], [3, 1], [3, 2]], z: 0.1} # in the slab
      - {id: stud, kind: stud, in_wall: {wall: s, along: 1, side: left, depth: 0.02}}
      - {id: by-place, kind: wire, in_wall: {wall: "main.walls[1]", along: [0.5, 1], side: right}}
      - {id: feed, kind: wire, path: [[3, 1], [11, 1]]}
      - {id: shed-wire, kind: wire, path: [[11, 1], [12, 1]], z: 2}
`;
const HOUSE_WALLS = ['s', 'e', 'n', 'w'], SHED = ['s2', 'e2', 'n2', 'w2'];
const run = (text: string, cmds: unknown[]) => stageCommands(text, cmds as any);
const runs = (r: ReturnType<typeof run>, fi = 0): Record<string, any> => Object.fromEntries((r.document.raw() as any).floors[fi].hidden.map((h: any) => [h.id, h]));

describe('group.move takes the wires and pipes of what it moves (#654)', () => {
  test('a run wholly in the moved walls and rooms follows; one that reaches outside stays and is named', () => {
    const r = run(HOUSE, [{ op: 'group.move', refs: HOUSE_WALLS, by: [0, 10] }]);
    expect(runs(r).loop.path).toEqual([[1, 11], [3, 11], [3, 12]]);
    expect(runs(r).loop.z).toBe(0.1);
    expect(runs(r).feed.path).toEqual([[3, 1], [11, 1]]);
    expect(runs(r)['shed-wire'].path).toEqual([[11, 1], [12, 1]]);
    expect(runs(r).stud.in_wall).toEqual({ wall: 's', along: 1, side: 'left', depth: 0.02 });
    expect((r.changes[0] as any).runs).toEqual(['loop']);
    expect((r.changes[0] as any).runs_left).toEqual(['feed']);
    const text = r.document.toString();
    expect(text).toContain('# the floor loop');
    expect(text).toContain('# in the slab');
  });

  test('the shed takes its own run, the whole floor takes every run', () => {
    expect(runs(run(HOUSE, [{ op: 'group.move', refs: SHED, by: [0, 5] }]))['shed-wire'].path).toEqual([[11, 6], [12, 6]]);
    const all = run(HOUSE, [{ op: 'group.move', refs: [...HOUSE_WALLS, ...SHED], by: [1, 0] }]);
    expect(runs(all).feed.path).toEqual([[4, 1], [12, 1]]);
    expect(runs(all).loop.path).toEqual([[2, 1], [4, 1], [4, 2]]);
  });

  test('one wall that only stretches the room leaves the floor runs', () => {
    const r = run(HOUSE, [{ op: 'group.move', refs: ['n'], by: [0, 1] }]);
    expect(runs(r).loop.path).toEqual([[1, 1], [3, 1], [3, 2]]);
    expect((r.changes[0] as any).runs).toBeUndefined();
  });

  test('a confirmed position needs its unlock, as the confirmed things there do', () => {
    const marked = HOUSE.replace('z: 0.1}', 'z: 0.1, confirmed: [position]}');
    const move = { op: 'group.move', refs: HOUSE_WALLS, by: [0, 10] };
    expect(() => run(marked, [move])).toThrow(/loop position is confirmed/);
    const kept = runs(run(marked, [{ op: 'unlock', quantities: ['loop:position'], reconfirm: true }, move])).loop;
    expect(kept.path[0]).toEqual([1, 11]);
    expect(kept.confirmed).toEqual(['position']);
    expect(runs(run(marked, [{ op: 'unlock', quantities: ['loop:position'] }, move])).loop.confirmed).toBeUndefined();
  });
});

describe('structure.mirror and the hidden runs (#654)', () => {
  test('in place: the face swaps, along stays, and a path in the mirrored room is mirrored', () => {
    const r = run(HOUSE, [{ op: 'select.mirror', ids: ['main.rooms[0]'], axis: 'x' }]);
    const h = runs(r);
    expect(h.stud.in_wall).toEqual({ wall: 's', along: 1, side: 'right', depth: 0.02 });
    expect(h['by-place'].in_wall).toEqual({ wall: 'main.walls[1]', along: [0.5, 1], side: 'left' });
    expect(h.loop.path).toEqual([[3, 1], [1, 1], [1, 2]]);
    expect(h.feed.path).toEqual([[3, 1], [11, 1]]);
    expect(h['shed-wire'].path).toEqual([[11, 1], [12, 1]]);
    const change = r.changes.find((c: any) => c.op === 'structure.mirror') as any;
    expect(change.runs).toEqual(['loop']);
    expect(change.runs_left).toEqual(['feed']);
  });

  test('a copy leaves the runs as they are and gets none', () => {
    const r = run(HOUSE, [{ op: 'select.mirror', ids: ['main.rooms[0]'], axis: { line: [[0, -4], [4, -4]] }, copy: true }]);
    expect((r.document.raw() as any).floors[0].hidden).toEqual((HouseDocument.parse(HOUSE).raw() as any).floors[0].hidden);
  });
});

describe('the building operations take the runs along (#654)', () => {
  const T = COTTAGE.replace('    plan_dimensions: [{a: [12, 1]', `    hidden:
      - {id: loop, kind: heating, path: [[13, 2], [15, 2]], z: 0.1, confirmed: [position]}
      - {id: stud, kind: stud, in_wall: {wall: w-south, along: 2, side: left}}
    plan_dimensions: [{a: [12, 1]`);
  const at = (text: string, building: string) => {
    const f = (HouseDocument.parse(text).raw() as any).floors.find((x: any) => x.building === building);
    return { walls: f.walls, h: Object.fromEntries(f.hidden.map((x: any) => [x.kind, x])) as Record<string, any> };
  };
  const after = (text: string, cmd: Record<string, unknown>) => run(text, [cmd]).document.toString();

  test('move and turn: the path goes, height and mark stay', () => {
    const moved = at(after(T, { op: 'building.move', building: 'Cottage', by: [-3, 2] }), 'Cottage').h;
    expect(moved.heating).toMatchObject({ path: [[10, 4], [12, 4]], z: 0.1, confirmed: ['position'] });
    const turned = at(after(T, { op: 'building.turn', building: 'Cottage', deg: 90 }), 'Cottage').h;
    expect(turned.heating.path).toEqual([[16.5, 0.5], [16.5, 2.5]]);
    expect(turned.stud.in_wall).toEqual({ wall: 'w-south', along: 2, side: 'left' });
  });

  test('copy, placing from a file and refreshing: own ids, renamed wall, same place in the building', () => {
    const copy = at(after(T, { op: 'building.copy', building: 'Cottage', name: 'Two', by: [12, 0] }), 'Two');
    expect(copy.h.heating.path).toEqual([[25, 2], [27, 2]]);
    expect(copy.h.heating.confirmed).toBeUndefined();
    expect(copy.h.heating.id).not.toBe('loop');
    expect(copy.h.stud.in_wall.wall).toBe(copy.walls[0].id);
    expect(copy.h.stud.in_wall.wall).not.toBe('w-south');

    const placed = after(COTTAGE, { op: 'building.import', text: T, file: 'a/b.yaml', building: 'Cottage', name: 'Imp', at: [30, 20] });
    const imp = at(placed, 'Imp');
    expect(imp.h.heating.path).toEqual([[27.5, 19], [29.5, 19]]);
    expect(imp.h.stud.in_wall.wall).toBe(imp.walls[0].id);
    const turned = after(placed, { op: 'building.turn', building: 'Imp', deg: 90 });
    const fresh = at(after(turned, { op: 'building.refresh', building: 'Imp', text: T }), 'Imp');
    expect(fresh.h).toEqual(at(turned, 'Imp').h);
  });
});
