// Offset, extend, trim and split walls (#212): T junctions, openings on the right piece, conflicts at a
// cut, reversed walls, previews that change nothing, one undo per op.
import { describe, expect, test } from 'bun:test';
import { applyCommands, stageCommands, type EditCommand } from '../src/app/commands.ts';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { analyzeWalls } from '../src/geom/wall-graph.ts';

const w = (x0: number, y0: number, x1: number, y1: number, extra = '') => `{from: [${x0}, ${y0}], to: [${x1}, ${y1}]${extra}}`;
const wrap = (walls: string[]) => `# a made-up floor
house: Test
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
${walls.map((x) => `      - ${x}`).join('\n')}
`;
const stage = (text: string, ...c: unknown[]) => {
  const r = stageCommands(text, c as EditCommand[]);
  const floor = r.document.raw().floors[0];
  return { text: r.document.toString(), change: r.changes[0] as any, walls: floor.walls as any[], house: r.document.house() };
};
const ends = (x: any) => [...x.from, ...x.to];
const SHELL = [w(0, 0, 10, 0), w(10, 0, 10, 8), w(10, 8, 0, 8), w(0, 8, 0, 0)];
const DOOR = ', openings: [{type: door, offset: 1, width: 0.9}]';

describe('wall.extend', () => {
  test('runs an end on to another wall: a T junction; openings keep their place in the plan', () => {
    const r = stage(wrap([...SHELL, w(0, 4, 6, 4, DOOR)]), { op: 'wall.extend', wall: 'main.walls[4]', end: 'to', to: 'main.walls[1]' });
    expect(ends(r.walls[4])).toEqual([0, 4, 10, 4]);
    expect(r.walls[4].openings[0].offset).toBe(1);
    expect(r.change).toMatchObject({ id: 'main.walls[4]', end: 'to', at: [10, 4], by: 4, meets: 'main.walls[1]' });
    const g = analyzeWalls(r.house.floors[0].walls);
    expect(g.tJunctions.some((t) => t.stem.index === 4 && t.host.index === 1)).toBe(true);
  });

  test('a reversed wall: its from end goes, the door stays where it was', () => {
    const r = stage(wrap([...SHELL, w(6, 4, 0, 4, ', openings: [{type: door, offset: 4, width: 0.9}]')]), { op: 'wall.extend', wall: 'main.walls[4]', end: 'from', to: 'main.walls[1]' });
    expect(ends(r.walls[4])).toEqual([10, 4, 0, 4]);
    expect(r.walls[4].openings[0].offset).toBe(8);   // still at x 1.1..2.0
  });

  test('to a point on its line; refused when it already reaches or would miss the wall', () => {
    expect(ends(stage(wrap([...SHELL, w(0, 4, 6, 4)]), { op: 'wall.extend', wall: 'main.walls[4]', end: 'to', to: [8, 4.2] }).walls[4])).toEqual([0, 4, 8, 4]);
    expect(() => stage(wrap([...SHELL, w(0, 4, 6, 4)]), { op: 'wall.extend', wall: 'main.walls[4]', end: 'from', to: 'main.walls[1]' })).toThrow('already reaches');
    expect(() => stage(wrap([...SHELL, w(0, 4, 6, 4), w(12, 0, 12, 2)]), { op: 'wall.extend', wall: 'main.walls[4]', end: 'to', to: 'main.walls[5]' })).toThrow('past its ends');
  });
});

describe('wall.trim', () => {
  const HOUSE = (opening = '') => wrap([...SHELL, w(0, 4, 10, 4, opening), w(6, 0, 6, 4)]);

  test('cuts where a wall meets it and keeps one part; keep to rebases openings', () => {
    let r = stage(HOUSE(DOOR), { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'from' });
    expect(ends(r.walls[4])).toEqual([0, 4, 6, 4]);
    expect(r.walls[4].openings[0].offset).toBe(1);
    expect(r.change).toMatchObject({ id: 'main.walls[4]', at: [6, 4], keep: 'from', length: 6 });
    expect(r.change.detached).toBeUndefined();   // wall 1 runs on past the old end: nothing was joined there
    r = stage(HOUSE(', openings: [{type: door, offset: 7, width: 0.9}]'), { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'to' });
    expect(ends(r.walls[4])).toEqual([6, 4, 10, 4]);
    expect(r.walls[4].openings[0].offset).toBe(1);   // still at x 7
  });

  test('reversed: keep names the wall\'s own ends', () => {
    const r = stage(wrap([...SHELL, w(10, 4, 0, 4), w(6, 0, 6, 4)]), { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'from' });
    expect(ends(r.walls[4])).toEqual([10, 4, 6, 4]);
  });

  test('an opening across the cut is a conflict; one on the part that goes needs drop_openings', () => {
    expect(() => stage(HOUSE(', openings: [{type: door, offset: 5.5, width: 0.9}]'), { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'from' })).toThrow('across the cut');
    const far = HOUSE(', openings: [{type: door, offset: 1, width: 0.9}, {type: window, offset: 8, width: 1}]');
    expect(() => stage(far, { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'from' })).toThrow('drop_openings');
    const r = stage(far, { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'from', drop_openings: true });
    expect(r.walls[4].openings.map((o: any) => o.type)).toEqual(['door']);
  });

  test('preview reports the conflict and leaves the file as it was', () => {
    const text = HOUSE(', openings: [{type: door, offset: 5.5, width: 0.9}]');
    const r = stage(text, { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'from', preview: true });
    expect(r.text).toBe(text);
    expect(r.change).toMatchObject({ op: 'wall.trim', preview: true, ok: false, conflicts: [{ opening: 'main.walls[4].openings[0]', kind: 'door', span: [5.5, 6.4] }] });
    const ok = stage(HOUSE(DOOR), { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'from', preview: true });
    expect(ok.text).toBe(HOUSE(DOOR));
    expect(ok.change).toMatchObject({ preview: true, ok: true, conflicts: [], would: { length: 6 } });
  });
});

describe('wall.split', () => {
  const text = wrap([...SHELL, w(0, 4, 10, 4, ', openings: [{type: door, offset: 1, width: 0.9}, {type: window, offset: 7, width: 1}]')]);

  test('each opening stays on the piece it is on, in the same place', () => {
    const r = stage(text, { op: 'wall.split', wall: 'main.walls[4]', at: 5 });
    expect(r.walls[4].openings.map((o: any) => [o.type, o.offset])).toEqual([['door', 1]]);
    expect(ends(r.walls[5])).toEqual([5, 4, 10, 4]);
    expect(r.walls[5].openings.map((o: any) => [o.type, o.offset])).toEqual([['window', 2]]);
  });

  test('preview: an opening across the cut is reported, nothing changes', () => {
    const r = stage(text, { op: 'wall.split', wall: 'main.walls[4]', at: 7.5, preview: true });
    expect(r.text).toBe(text);
    expect(r.change).toMatchObject({ preview: true, ok: false, conflicts: [{ kind: 'window', span: [7, 8] }] });
    expect(stage(text, { op: 'wall.split', wall: 'main.walls[4]', point: [5, 4], preview: true }).change).toMatchObject({ ok: true, conflicts: [] });
  });
});

describe('wall.offset', () => {
  test('a copy to the north; a reversed wall goes the same way', () => {
    for (const first of [w(0, 0, 10, 0), w(10, 0, 0, 0)]) {
      const r = stage(wrap([first, ...SHELL.slice(1)]), { op: 'wall.offset', wall: 'main.walls[0]', distance: '1 m', side: 'n', as: 'copy' }, { op: 'wall.set', wall: '@copy', material: 'brick' });
      expect(r.walls.length).toBe(5);
      expect([r.walls[4].from[1], r.walls[4].to[1]]).toEqual([1, 1]);
      expect(r.walls[4].material).toBe('brick');
      expect(r.walls[4].id).toMatch(/^w-/);
    }
    expect(() => stage(wrap(SHELL), { op: 'wall.offset', wall: 'main.walls[0]', distance: 1, side: 'e' })).toThrow('east-west');
  });

  test('a closed chain: every wall, corners mitred', () => {
    const r = stage(wrap(SHELL), { op: 'wall.offset', wall: 'main.walls[0]', distance: 1, side: 'left', chain: true });
    expect(r.walls.slice(4).map(ends)).toEqual([[1, 1, 9, 1], [9, 1, 9, 7], [9, 7, 1, 7], [1, 7, 1, 1]]);
    expect(r.change.chain).toHaveLength(4);
  });

  test('copy: false moves a single wall to the side asked for, whichever way it runs', () => {
    for (const first of [w(0, 0, 10, 0), w(10, 0, 0, 0)]) {
      const r = stage(wrap([first, ...SHELL.slice(1)]), { op: 'wall.offset', wall: 'main.walls[0]', distance: 1, side: 'n', copy: false });
      expect([r.walls[0].from[1], r.walls[0].to[1]]).toEqual([1, 1]);
    }
  });

  test('copy: false moves an open chain with a reversed wall; a stem on it and joined walls follow', () => {
    // C runs from its far end to the corner (reversed in the chain), then A, then B; D is a stem on A;
    // two walls at B's far end stop the chain there and follow it
    const text = wrap([w(0, 0, 4, 0, DOOR), w(4, 0, 4, 3), w(0, 3, 0, 0), w(2, 0, 2, -2), w(4, 3, 6, 3), w(4, 3, 4, 5)]);
    const r = stage(text, { op: 'wall.offset', wall: 'main.walls[0]', distance: 0.5, side: 'n', chain: true, copy: false });
    expect(r.walls.map(ends)).toEqual([[0.5, 0.5, 3.5, 0.5], [3.5, 0.5, 3.5, 3], [0.5, 3, 0.5, 0.5], [2, 0.5, 2, -2], [3.5, 3, 6, 3], [3.5, 3, 4, 5]]);
    expect(r.walls[0].openings[0].offset).toBe(0.5);   // still at x 1
  });
});

function editor(t: string) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
    ed.drawSelection = ed.rebuild = () => {};
    ed.load(t, null);
    return ed;
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

test('each op is one undo step', () => {
  const text = wrap([...SHELL, w(0, 4, 6, 4, DOOR), w(3, 0, 3, 4)]);
  const ed = editor(text);
  ed.toast = (m: string) => { throw new Error(m); };
  const start = ed.doc!.toString();
  for (const op of [
    { op: 'wall.extend', wall: 'main.walls[4]', end: 'to', to: 'main.walls[1]' },
    { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'from' },
    { op: 'wall.offset', wall: 'main.walls[0]', distance: 0.5, side: 'n', chain: true },
  ]) {
    const before = ed.doc!.toString();
    expect(ed.edit((d) => { applyCommands(d, [op as EditCommand]); })).toBe(true);
    expect(ed.doc!.toString()).not.toBe(before);
    ed.undo();
    expect(ed.doc!.toString()).toBe(before);
  }
  expect(ed.doc!.toString()).toBe(start);
});

describe('rooms follow wall.extend and wall.trim (#397)', () => {
  const withRooms = (walls: string[], rooms: string) => wrap(walls) + `    rooms:\n${rooms}`;
  test('a wall extended across a room splits it; rooms: false leaves it', () => {
    const text = withRooms([...SHELL, w(0, 4, 6, 4)], '      - {key: hall, name: Hall, rects: [[0, 0, 10, 8]]}\n');
    const r = stage(text, { op: 'wall.extend', wall: 'main.walls[4]', end: 'to', to: 'main.walls[1]' });
    const rooms = r.house.floors[0].rooms;
    expect(rooms.length).toBe(2);
    expect(rooms.map((x) => x.key)).toContain('hall');
    expect(r.change.rooms.split[0]).toMatchObject({ key: 'hall' });
    const off = stage(text, { op: 'wall.extend', wall: 'main.walls[4]', end: 'to', to: 'main.walls[1]', rooms: false });
    expect(off.house.floors[0].rooms.length).toBe(1);
    expect(off.change.rooms).toBeUndefined();
  });

  test('a wall extended into a room without crossing it changes no room', () => {
    const r = stage(withRooms([...SHELL, w(0, 4, 3, 4)], '      - {key: hall, rects: [[0, 0, 10, 8]]}\n'), { op: 'wall.extend', wall: 'main.walls[4]', end: 'to', to: [6, 4] });
    expect(r.house.floors[0].rooms.length).toBe(1);
    expect(r.change.rooms).toBeUndefined();
  });

  test('trimming away the part of a wall that kept two rooms apart merges them', () => {
    // the dividing wall runs from the west wall to x 10; a cross wall at x 6 from y 0 to 4 cuts it, keep the west part
    const text = withRooms([...SHELL, w(0, 4, 10, 4), w(6, 0, 6, 4)],
      '      - {key: south-w, rects: [[0, 0, 6, 4]]}\n      - {key: south-e, rects: [[6, 0, 10, 4]]}\n      - {key: north, rects: [[0, 4, 10, 8]]}\n');
    const r = stage(text, { op: 'wall.trim', wall: 'main.walls[4]', at: 'main.walls[5]', keep: 'from' });
    expect(ends(r.walls[4])).toEqual([0, 4, 6, 4]);
    const keys = r.house.floors[0].rooms.map((x) => x.key);
    expect(keys.length).toBe(2);
    expect(keys).toContain('south-w');
    expect(r.change.rooms.merged[0].from.length).toBe(1);
  });
});
