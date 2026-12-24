import { expect, test } from 'bun:test';
import { identify, LookHistory, resolve } from '../src/app/look-history.ts';

const raw = () => ({ floors: [{ id: 'g', walls: [{ from: [0, 0], to: [4, 0] }, { from: [4, 0], to: [4, 3], openings: [{ type: 'door', offset: 1 }] }], rooms: [{ key: 'a' }, { key: 'b' }], motion: [{ room: 'a' }, { room: 'b' }] }] });
const wall = (i: number) => ({ kind: 'wall', path: ['floors', 0, 'walls', i] });

test('a thing is found where it is now, and a deleted one is gone', () => {
  const r = raw();
  const second = identify(r, wall(1)), room = identify(r, { kind: 'room', path: ['floors', 0, 'rooms', 1] });
  const door = identify(r, { kind: 'opening', index: 0, path: ['floors', 0, 'walls', 1, 'openings', 0] });
  const sensor = identify(r, { kind: 'entry', path: ['floors', 0, 'motion', 1] });
  r.floors[0]!.walls.shift(); r.floors[0]!.rooms.shift(); r.floors[0]!.motion.shift();
  const has = () => false;
  expect(resolve(r, second, has)).toEqual({ src: 'g.walls[0]' });
  expect(resolve(r, room, has)).toEqual({ src: 'g.rooms[0]' });
  expect(resolve(r, door, has)).toEqual({ src: 'g.walls[0].openings[0]' });
  expect(resolve(r, sensor, has)).toEqual({ src: 'g.motion[0]' });
  r.floors[0]!.walls.shift();
  expect(resolve(r, second, has)).toBeNull();
  expect(resolve(r, identify(r, { kind: 'item', uid: 'x', path: [] }), has)).toBeNull();
});

test('back and forward skips what was deleted', () => {
  const h = new LookHistory(), gone = new Set<string>(), keep = (id: string) => !gone.has(id);
  for (const id of ['a', 'b', 'c']) { h.look({ id, path: [id] }); }
  gone.add('b');
  const back = h.peek(-1, true, keep)!;
  expect(back.id).toBe('a');
  h.take(back, ['a']);
  expect(h.peek(-1, true, keep)).toBeNull();
  expect(h.peek(1, true, keep)!.id).toBe('c');
});

test('with nothing selected, back shows the last one again; an edit is not a new entry', () => {
  const h = new LookHistory(), all = () => true;
  h.look({ id: 'a', path: [1] });
  h.look({ id: 'b', path: [2] });
  h.look({ id: 'b moved', path: [2] });
  h.look(null);
  expect(h.peek(-1, false, all)!.id).toBe('b moved');
  expect(h.peek(-1, true, all)!.id).toBe('a');
  h.reset();
  expect(h.peek(-1, false, all)).toBeNull();
});
