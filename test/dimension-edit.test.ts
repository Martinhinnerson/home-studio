// Edit dimensions directly (A1, #208): the unit-aware expression evaluator and dimension.edit (resize a joined
// wall with a fixed end, offset an opening, set a height, preview the neighbours, refuse bad edits, one undo).
import { expect, test } from 'bun:test';
import { evalLength } from '../src/core/length-expr.ts';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';
import { loadHouse } from '../src/core/index.ts';
import { History } from '../src/app/history.ts';

test('length expressions: units, arithmetic, relative edits and clear errors', () => {
  const ok: [string, number, number?][] = [
    ['3.2 m + 40 cm', 3.6], ['=+0.3', 2.7, 2.4], ['*2', 4.8, 2.4], ['/3', 0.8, 2.4], [`2'6"`, 0.762], ['1200 mm - 2*45 mm', 1.11],
    ['+10cm', 2.5, 2.4], ['-5 cm', 2.35, 2.4], ['1,5 m', 1.5], ['3 + 40 cm', 3.4], ['(1 m + 2 m) / 2', 1.5], ['1 m 20 cm', 1.2],
    ['2 m² / 4 m', 0.5], ['90', 90], ['= 2.4 m', 2.4], ['6 in', 0.1524], ['3 × 30 cm', 0.9],
  ];
  for (const [s, want, current] of ok) {
    const r = evalLength(s, { current, max: 100 });
    expect(r.ok ? r.metres : r.message).toBe(want);
  }
  expect(evalLength('+10 cm', { current: 1 })).toMatchObject({ relative: true });
  const bad: [string, string, RegExp][] = [
    ['4 furlong', 'unknown-unit', /unknown unit "furlong"/], ['5 m / 0', 'div-zero', /division by zero/], ['*2', 'no-current', /current value/],
    ['2 m² + 1 m', 'mixed-units', /cannot add a length to an area/], ['2 m * 3 m', 'not-length', /area/], ['', 'empty', /enter a length/],
    ['1.2.3', 'syntax', /decimal separator/], ['((1 m', 'syntax', /"\)" is missing/], ['m', 'syntax', /no number/], ['0 - 30 cm', 'negative', /below zero/],
    ['1 m + ', 'syntax', /too early/],
  ];
  for (const [s, code, msg] of bad) {
    const r = evalLength(s);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.code).toBe(code as any); expect(r.message).toMatch(msg); }
  }
  expect(evalLength('0 - 30 cm', { signed: true })).toMatchObject({ ok: true, metres: -0.3 });
});

const YAML = `house: Box
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 2, width: 1.2}]}
      - {from: [8, 0], to: [8, 6], outer: true, openings: [{type: door, offset: 1, width: 0.9}]}
      - {from: [8, 6], to: [0, 6], outer: true, openings: [{type: window, offset: 3.4, width: 1.2}]}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]]}
`;
const edit = (text: string, ops: any[]) => stageWithConstraints(text, ops).document.toString();
const raw = (text: string) => loadHouse(text).document.raw();
const one = (text: string, c: Record<string, unknown>) => stageWithConstraints(text, [{ op: 'dimension.edit', ...c } as any]);

test('resize a joined wall keeping its start or its end: the corner wall moves across, the rooms follow', () => {
  const t1 = edit(YAML, [{ op: 'dimension.edit', wall: 'main.walls[0]', value: '8 m + 1 m' }]);
  const w = raw(t1).floors[0].walls;
  expect([w[0].from, w[0].to]).toEqual([[0, 0], [9, 0]]);
  expect([w[1].from, w[1].to]).toEqual([[9, 0], [9, 6]]);   // the east wall moved, still upright
  expect(w[2].from).toEqual([9, 6]);
  expect(raw(t1).floors[0].rooms[0].rects).toEqual([[0, 0, 9, 6]]);
  expect(w[0].openings[0].offset).toBe(2);                     // the start stayed: so did the window

  const t2 = edit(YAML, [{ op: 'dimension.edit', wall: 'main.walls[0]', value: '-50 cm', keep: 'end' }]);
  const v = raw(t2).floors[0].walls;
  expect([v[0].from, v[0].to]).toEqual([[0.5, 0], [8, 0]]);
  expect([v[3].from, v[3].to]).toEqual([[0.5, 6], [0.5, 0]]);
  expect(v[0].openings[0].offset).toBe(1.5);                   // the window kept its place in the plan
  expect(raw(t2).floors[0].rooms[0].rects).toEqual([[0.5, 0, 8, 6]]);

  const t3 = edit(YAML, [{ op: 'dimension.edit', wall: 'main.walls[1]', value: '*2', keep: 'centre' }]);
  const c = raw(t3).floors[0].walls[1];
  expect([c.from, c.to]).toEqual([[8, -3], [8, 9]]);

  // a free end just moves
  const free = YAML.replace('      - {from: [0, 6], to: [0, 0], outer: true}\n', '      - {from: [0, 6], to: [0, 2]}\n');
  const t4 = edit(free, [{ op: 'dimension.edit', wall: 'main.walls[3]', value: '5 m' }]);
  expect(raw(t4).floors[0].walls[3].to).toEqual([0, 1]);
});

test('offset an opening from either wall end, set its width, a window height and a door height', () => {
  const t1 = edit(YAML, [{ op: 'dimension.edit', opening: 'main.walls[0].openings[0]', measure: 'offset', value: '=+50cm' }]);
  expect(raw(t1).floors[0].walls[0].openings[0].offset).toBe(2.5);
  const t2 = edit(YAML, [{ op: 'dimension.edit', opening: 'main.walls[0].openings[0]', measure: 'offset', from: 'end', value: '1 m' }]);
  expect(raw(t2).floors[0].walls[0].openings[0].offset).toBe(5.8);
  const t3 = edit(YAML, [{ op: 'dimension.edit', opening: 'main.walls[0].openings[0]', value: '1.5 m', keep: 'end' }]);
  expect(raw(t3).floors[0].walls[0].openings[0]).toMatchObject({ offset: 1.7, width: 1.5 });

  const f = loadHouse(YAML).house.floors[0];
  const t4 = edit(YAML, [{ op: 'dimension.edit', opening: 'main.walls[0].openings[0]', measure: 'height', value: '1.4 m' }]);
  expect(raw(t4).floors[0].walls[0].openings[0].head).toBeCloseTo(f.sill + 1.4, 6);
  const t5 = edit(YAML, [{ op: 'dimension.edit', opening: 'main.walls[0].openings[0]', measure: 'height', value: '+20 cm', keep: 'end' }]);
  expect(raw(t5).floors[0].walls[0].openings[0].sill).toBeCloseTo(f.sill - 0.2, 6);
  const t6 = edit(YAML, [{ op: 'dimension.edit', opening: 'main.walls[1].openings[0]', measure: 'height', value: '2.1 m' }]);
  expect(raw(t6).floors[0].walls[1].openings[0].door.height).toBe(2.1);
});

test('a room side and a saved dimension take a value', () => {
  const t1 = edit(YAML, [{ op: 'dimension.edit', room: 'hall', side: 'n', value: '6.7 m', keep: 'end' }]);   // inside the 0.3 m walls (#712): 7 m between their centres
  expect(raw(t1).floors[0].rooms[0].rects).toEqual([[1, 0, 8, 6]]);
  expect(raw(t1).floors[0].walls[3].from).toEqual([1, 6]);

  const withDim = edit(YAML, [{ op: 'dimension.add', id: 'd1', a: { room: 'hall', side: 'w' }, b: { opening: 'main.walls[0].openings[0]', edge: 'start' } }]);
  const t2 = edit(withDim, [{ op: 'dimension.edit', id: 'd1', value: '3 m' }]);
  expect(raw(t2).floors[0].walls[0].openings[0].offset).toBe(3);
  const t3 = edit(withDim, [{ op: 'dimension.edit', id: 'd1', value: '3 m', keep: 'end' }]);   // the room's west side moves out
  expect(raw(t3).floors[0].rooms[0].rects).toEqual([[-1, 0, 8, 6]]);
});

test('preview lists the neighbours that follow and writes nothing', () => {
  const base = edit(YAML, [
    { op: 'constraint.add', kind: 'centre', opening: 'main.walls[2].openings[0]', on: 'wall' },
    { op: 'dimension.add', id: 'd1', a: { room: 'hall', side: 'w' }, b: { room: 'hall', side: 'e' } },
  ]);
  const { document, changes } = one(base, { wall: 'main.walls[0]', value: '9 m', preview: true });
  expect(document.toString()).toBe(base);
  const p = changes[0] as any;
  expect(p).toMatchObject({ op: 'dimension.edit', preview: true, before: 8, after: 9 });
  // the east wall moves across, the north wall stretches
  expect(p.walls).toEqual([{ wall: 'main.walls[1]', length: [6, 6] }, { wall: 'main.walls[2]', length: [8, 9] }]);
  expect(p.rooms).toEqual([{ room: 'hall', area: [43.89, 49.59] }]);   // 7.7 and 8.7 m by 5.7 m inside
  expect(p.dimensions).toEqual([{ id: 'd1', value: [8, 9] }]);
  expect(p.constraints.map((c: any) => c.id)).toEqual(['c1']);
  expect(p.openings.some((o: any) => o.changed.offset)).toBe(true);   // the centred window shifts
  // and the real edit does what the preview said
  const done = raw(edit(base, [{ op: 'dimension.edit', wall: 'main.walls[0]', value: '9 m' }]));
  expect(done.floors[0].walls[2].openings[0].offset).toBe(3.9);
});

test('invalid values and edits that break something are refused with a reason', () => {
  const bad = (c: Record<string, unknown>, msg: RegExp, text = YAML) => expect(() => one(text, c)).toThrow(msg);
  bad({ wall: 'main.walls[0]', value: '3 m + 2 m²' }, /cannot add an area/);
  bad({ wall: 'main.walls[0]', value: '4 furlong' }, /unknown unit/);
  bad({ wall: 'main.walls[0]', value: '/0' }, /division by zero/);
  bad({ wall: 'main.walls[0]', value: '5 cm' }, /at least 0.1 m/);
  bad({ opening: 'main.walls[0].openings[0]', measure: 'offset', value: '7.5 m' }, /past the end of (its|the)/);
  bad({ wall: 'main.walls[0]', value: '1.5 m', keep: 'end' }, /fit|off|outside|inside another wall/);   // the window would leave the wall
  bad({ opening: 'main.walls[1].openings[0]', measure: 'sill', value: '1 m' }, /only a window has a sill/);
  bad({ wall: 'main.walls[0]', room: 'hall', value: '1 m' }, /give one of/);
  const held = edit(YAML, [{ op: 'constraint.add', kind: 'centre', opening: 'main.walls[0].openings[0]', on: 'wall' }]);
  bad({ opening: 'main.walls[0].openings[0]', measure: 'offset', value: '+1 m' }, /held centred/, held);
});

test('one edit is one undo step', () => {
  const h = new History();
  h.push(YAML);
  const t1 = edit(YAML, [{ op: 'dimension.edit', wall: 'main.walls[0]', value: '+1 m', keep: 'centre' }]);
  expect(raw(t1).floors[0].walls[0].from).toEqual([-0.5, 0]);
  expect(h.undo(t1)).toBe(YAML);
});
