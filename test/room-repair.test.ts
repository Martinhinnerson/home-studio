import { describe, expect, test } from 'bun:test';
import { stageCommands, type EditCommand } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { changeBoundary, cutRing, roomChangeFor, unionRings } from '../src/core/room-repair.ts';

const wrap = (walls: string[], rooms: string[], extra = '') => `# a made-up floor
house: Test
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
${walls.map((w) => `      - ${w}`).join('\n')}
    rooms:
${rooms.map((r) => `      - ${r}`).join('\n')}
${extra}`;
const w = (x0: number, y0: number, x1: number, y1: number) => `{from: [${x0}, ${y0}], to: [${x1}, ${y1}]}`;
const SHELL = [w(0, 0, 10, 0), w(10, 0, 10, 8), w(10, 8, 0, 8), w(0, 8, 0, 0)];
const ONE = wrap(SHELL, ['{key: living, name: Living room, rects: [[0, 0, 10, 8]], floor: oak, area: living_room}   # by the garden']);
const rooms = (doc: HouseDocument) => Object.fromEntries((doc.raw().floors[0].rooms as any[]).map((r) => [r.key, r]));

describe('roomChangeFor', () => {
  test('a wall across a room splits it; the larger part keeps the key, nothing changes yet', () => {
    const doc = HouseDocument.parse(ONE), before = doc.toString();
    const c = roomChangeFor(doc, { op: 'wall.add', floor: 'main', from: [6, 0], to: [6, 8] });
    expect(doc.toString()).toBe(before);
    expect(c.split).toHaveLength(1);
    const s = c.split[0];
    expect(s.key).toBe('living');
    expect(s.parts.map((p) => p.area)).toEqual([48, 32]);
    expect(s.keep).toBe(0);
    expect(s.ambiguous).toBe(false);
    expect(s.parts.map((p) => p.key)).toEqual(['living', 'living_2']);
    expect(c.merge).toEqual([]);
    expect(c.unchanged).toEqual([]);
  });

  test('a stub that does not cross the room splits nothing; a wall ending on a face still does', () => {
    const doc = HouseDocument.parse(ONE);
    expect(roomChangeFor(doc, { op: 'wall.add', floor: 'main', from: [6, 0], to: [6, 5] }).split).toEqual([]);
    expect(roomChangeFor(doc, { op: 'wall.add', floor: 'main', from: [6, 0.05], to: [6, 7.95] }).split).toHaveLength(1);
  });

  test('an L-shaped chain cuts a corner off', () => {
    const parts = cutRing([[0, 0], [10, 0], [10, 8], [0, 8]], [[4, -0.2], [4, 3], [10.2, 3]]);
    expect(parts.map((p) => Math.abs(p.reduce((a, q, i) => a + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0) / 2)).sort((a, b) => a - b)).toEqual([18, 62]);
  });

  test('the part holding the motion sensor keeps the room, even when smaller', () => {
    const doc = HouseDocument.parse(ONE + '    motion:\n      - {entity: binary_sensor.living_motion, room: living, at: [8, 4]}\n');
    const s = roomChangeFor(doc, { op: 'wall.add', floor: 'main', from: [6, 0], to: [6, 8] }).split[0];
    expect(s.keep).toBe(1);
    expect(s.parts[1].bound.map((b) => b.entity)).toEqual(['binary_sensor.living_motion']);
    expect(s.why).toContain('sensors');
  });

  test('a bound room cut in two equal halves is ambiguous', () => {
    const c = roomChangeFor(HouseDocument.parse(ONE), { op: 'wall.add', floor: 'main', from: [5, 0], to: [5, 8] });
    expect(c.ambiguous).toBe(true);
    expect(c.split[0].choices).toEqual([0, 1]);
  });

  test('removing the wall between two rooms merges them; the bound room wins; conflicts listed', () => {
    const text = wrap([...SHELL, w(6, 0, 6, 8)], [
      '{key: living, name: Living room, rects: [[0, 0, 6, 8]], floor: oak}',
      '{key: kitchen, name: Kitchen, rects: [[6, 0, 10, 8]], floor: tile, area: kitchen}',
    ]);
    const c = roomChangeFor(HouseDocument.parse(text), { op: 'wall.delete', wall: 'main.walls[4]' });
    expect(c.merge).toHaveLength(1);
    const m = c.merge[0];
    expect(m.keys).toEqual(['living', 'kitchen']);
    expect(m.keep).toBe('kitchen');
    expect(m.area).toBe(80);
    expect(m.outline).toEqual([[0, 0], [10, 0], [10, 8], [0, 8]]);
    expect(m.conflicts.map((x) => x.field)).toEqual(['floor']);
    expect(m.ambiguous).toBe(false);
  });

  test('rooms drawn on wall faces merge across the wall centre line', () => {
    const out = unionRings([[[0.05, 0.05], [5.95, 0.05], [5.95, 7.95], [0.05, 7.95]], [[6.05, 0.05], [9.95, 0.05], [9.95, 7.95], [6.05, 7.95]]]);
    expect(out).toBeNull();   // they do not touch until the edges go onto the wall
    const text = wrap([...SHELL, `{from: [6, 0], to: [6, 8], thickness: 0.1}`], ['{key: a, rects: [[0.05, 0.05, 5.95, 7.95]]}', '{key: b, rects: [[6.05, 0.05, 9.95, 7.95]]}']);
    const m = roomChangeFor(HouseDocument.parse(text), { op: 'wall.delete', wall: 'main.walls[4]' }).merge[0];
    expect(m.outline).toEqual([[0.05, 0.05], [9.95, 0.05], [9.95, 7.95], [0.05, 7.95]]);
  });

  test('wall.move lists the rooms that follow', () => {
    const text = wrap([...SHELL, w(6, 0, 6, 8)], ['{key: a, rects: [[0, 0, 6, 8]]}', '{key: b, rects: [[6, 0, 10, 8]]}', '{key: c, rects: [[20, 0, 22, 2]]}']);
    const c = roomChangeFor(HouseDocument.parse(text), { op: 'wall.move', wall: 'main.walls[4]', by: [0.5, 0] });
    expect(c.reshaped.map((r) => [r.key, r.was, r.area])).toEqual([['a', 48, 52], ['b', 32, 28]]);
    expect(c.unchanged).toEqual(['c']);
  });
});

describe('changeBoundary', () => {
  test('split: the room keeps key, name and HA area on the larger part; undo restores', () => {
    const doc = HouseDocument.parse(ONE), before = doc.toString();
    const r = changeBoundary(doc, { op: 'wall.add', floor: 'main', from: [6, 0], to: [6, 8] });
    expect(r.rooms.split).toEqual([{ key: 'living', keys: ['living', 'living_2'], kept: 0 }]);
    const rs = rooms(doc);
    expect(rs.living).toMatchObject({ name: 'Living room', area: 'living_room', floor: 'oak', rects: [[0, 0, 6, 8]] });
    expect(rs.living_2).toEqual({ key: 'living_2', name: 'Living room 2', rects: [[6, 0, 10, 8]], floor: 'oak' });
    expect(doc.toString()).toContain('# by the garden');
    expect(HouseDocument.parse(doc.toString()).house().floors[0].rooms).toHaveLength(2);   // reloads
    expect(HouseDocument.parse(before).toString()).toBe(ONE);                                // undo is the text before
  });

  test('split with a choice: the smaller part keeps the HA binding; its motion sensor goes with it', () => {
    const text = ONE + '    motion:\n      - {entity: binary_sensor.a, room: living, at: [2, 4]}\n      - {entity: binary_sensor.b, room: living, at: [8, 4]}\n';
    const doc = HouseDocument.parse(text);
    expect(roomChangeFor(doc, { op: 'wall.add', floor: 'main', from: [6, 0], to: [6, 8] }).split[0].ambiguous).toBe(true);
    changeBoundary(doc, { op: 'wall.add', floor: 'main', from: [6, 0], to: [6, 8] }, { split: { living: { keep: 1, names: ['Study', null] } } });
    const rs = rooms(doc);
    expect(rs.living).toMatchObject({ area: 'living_room', rects: [[6, 0, 10, 8]], name: 'Living room' });
    expect(rs.living_2).toMatchObject({ name: 'Study', rects: [[0, 0, 6, 8]] });
    expect(rs.living_2.area).toBeUndefined();
    expect(doc.raw().floors[0].motion.map((m: any) => m.room)).toEqual(['living_2', 'living']);
  });

  test('merge: one room, the losers motion sensors move over, through the command path too', () => {
    const text = wrap([...SHELL, w(6, 0, 6, 8)], [
      '{key: living, name: Living room, rects: [[0, 0, 6, 8]], area: living_room}',
      '{key: kitchen, name: Kitchen, rects: [[6, 0, 10, 8]], temperature: sensor.kitchen_t}',
    ], '    motion:\n      - {entity: binary_sensor.k, room: kitchen, at: [8, 4]}\n');
    const doc = HouseDocument.parse(text);
    const r = changeBoundary(doc, { op: 'wall.delete', wall: 'main.walls[4]' });
    expect(r.rooms.merged).toEqual([{ into: 'living', from: ['kitchen'] }]);
    const rs = rooms(doc);
    expect(Object.keys(rs)).toEqual(['living']);
    expect(rs.living).toMatchObject({ rects: [[0, 0, 10, 8]], area: 'living_room', temperature: 'sensor.kitchen_t' });
    expect(doc.raw().floors[0].motion[0].room).toBe('living');
    expect(doc.raw().floors[0].walls).toHaveLength(4);
    // the other way round by choice
    const d2 = HouseDocument.parse(text);
    changeBoundary(d2, { op: 'wall.delete', wall: 'main.walls[4]' }, { merge: [{ keep: 'kitchen', name: 'Kitchen and living' }] });
    expect(rooms(d2).kitchen).toMatchObject({ name: 'Kitchen and living', area: 'living_room' });
    // staged as before (no repair) the plain op still leaves both rooms
    const plain = stageCommands(text, [{ op: 'wall.delete', wall: 'main.walls[4]' } as EditCommand]);
    expect(plain.document.raw().floors[0].rooms).toHaveLength(2);
  });
});

describe('wall.move keeps neighbours straight (#397)', () => {
  const move = (walls: string[], wall: number, by: [number, number]) =>
    (stageCommands(wrap(walls, ['{key: a, rects: [[0, 0, 10, 8]]}']), [{ op: 'wall.move', wall: `main.walls[${wall}]`, by } as EditCommand]).document.raw().floors[0].walls as any[])
      .map((x) => [x.from, x.to]);

  test('an oblique drag of a joined wall moves it across only: no stem slants, nothing leaves its host', () => {
    expect(move([...SHELL, w(5, 0, 5, 8)], 4, [0.5, 0.3])[4]).toEqual([[5.5, 0], [5.5, 8]]);
    const r = move([...SHELL, w(0, 4, 5, 4), w(5, 4, 10, 4), w(5, 4, 5, 8)], 4, [0.3, 0.5]);
    expect(r[4]).toEqual([[0, 4.5], [5, 4.5]]);
    expect(r[5]).toEqual([[5, 4], [10, 4]]);   // the other wall of the straight line stays straight
    expect(r[6]).toEqual([[5, 4], [5, 8]]);
  });

  test('a diagonal wall slides its joints along its neighbours, which keep their direction', () => {
    const r = move([w(0, 0, 6, 0), w(6, 0, 8, 2), w(8, 2, 8, 8), w(8, 8, 0, 8), w(0, 8, 0, 0)], 1, [0.5, -0.5]);
    expect(r.slice(0, 3)).toEqual([[[0, 0], [7, 0]], [[7, 0], [8, 1]], [[8, 1], [8, 8]]]);
  });

  test('a free wall moves as dragged', () => {
    expect(move([...SHELL, w(2, 2, 4, 2)], 4, [0.3, 0.5])[4]).toEqual([[2.3, 2.5], [4.3, 2.5]]);
  });
});
