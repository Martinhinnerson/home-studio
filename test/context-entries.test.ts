import { expect, test } from 'bun:test';
import { menuEntries, placeMenu, typeAhead, type MenuContext } from '../src/app/context-entries.ts';

const base: MenuContext = { on: 'selection', kinds: ['item'], duplicable: true, turnable: true, locked: 'none', level: 'floor', hidden: 0, isolated: false, canPaste: false, atPoint: true };
const ids = (c: Partial<MenuContext>) => menuEntries({ ...base, ...c }).map((e) => e.id);
const held = (c: Partial<MenuContext>) => menuEntries({ ...base, ...c }).filter((e) => e.held).map((e) => e.id);

test('a piece of furniture', () => {
  expect(ids({})).toEqual(['turn', 'turn-back', 'duplicate', 'delete', 'hide', 'isolate', 'lock', 'frame', 'properties']);
});
test('Edit piece comes before Replace with, and a lock holds it (#856)', () => {
  const all = ids({ piece: true, replaceable: true });
  expect(all.indexOf('edit-piece')).toBe(all.indexOf('replace') - 1);
  expect(ids({})).not.toContain('edit-piece');
  expect(held({ piece: true, locked: 'all' })).toContain('edit-piece');
});
test('a wall, a room, a door and a window each have their own', () => {
  expect(ids({ kinds: ['wall'], turnable: false }).slice(0, 6)).toEqual(['add-door', 'add-window', 'offset', 'extend', 'trim', 'split-joints']);
  expect(ids({ kinds: ['wall'], turnable: false, atPoint: false })).not.toContain('add-door');
  const room = ids({ kinds: ['room'], turnable: false, duplicable: false });
  expect(room).toEqual(['isolate-room', 'rename', 'split-room', 'merge-room', 'delete', 'hide', 'lock', 'frame', 'properties']);
  expect(ids({ kinds: ['room'], isolated: true, thisRoom: true })[0]).toBe('whole-house');
  expect(ids({ kinds: ['opening'], opening: 'door', turnable: false, duplicable: false })).toEqual(['flip-hinge', 'flip-swing', 'select-wall', 'delete', 'lock', 'frame', 'properties']);
  expect(ids({ kinds: ['opening'], opening: 'window', turnable: false, duplicable: false })).not.toContain('flip-hinge');
});
test('a garden thing: a point on the edge that was clicked, or the point itself away (#848), and turning (#850)', () => {
  const c: Partial<MenuContext> = { kinds: ['entry'], level: 'site' };
  expect(ids({ ...c, point: 'edge' }).slice(0, 3)).toEqual(['add-point', 'turn', 'turn-back']);
  expect(ids({ ...c, point: 'point' })[0]).toBe('remove-point');
  expect(ids({ ...c, point: 'point', fewest: true })[0]).toBe('turn');
  expect(ids(c)[0]).toBe('turn');
});
test('several things: only what works on all of them', () => {
  expect(ids({ kinds: ['wall', 'item'], turnable: false })).toEqual(['duplicate', 'delete', 'hide', 'isolate', 'lock', 'frame', 'properties']);
});
test('a lock holds what would change the thing, not what only looks at it', () => {
  expect(held({ locked: 'all' })).toEqual(['turn', 'turn-back', 'delete']);
  expect(ids({ locked: 'all' })).toContain('unlock');
  expect(held({ kinds: ['wall'], locked: 'all', turnable: false })).toEqual(['add-door', 'add-window', 'offset', 'extend', 'trim', 'split-joints', 'delete']);
  // some of them locked: delete takes the rest, and Lock locks them all
  expect(held({ kinds: ['item', 'item'], locked: 'some', turnable: false })).toEqual([]);
  expect(ids({ kinds: ['item', 'item'], locked: 'some' })).toContain('lock');
});
test('empty canvas', () => {
  const empty: Partial<MenuContext> = { on: 'empty', kinds: [] };
  expect(ids(empty)).toEqual(['fit', 'measure']);
  expect(ids({ ...empty, canPaste: true, hidden: 2, isolated: true })).toEqual(['paste', 'fit', 'show-all', 'whole-house', 'measure']);
  expect(ids({ ...empty, canPaste: true, level: 'roof' })).not.toContain('paste');
});

test('the menu stays inside the window at every edge', () => {
  expect(placeMenu(100, 100, 200, 300, 1280, 800)).toEqual({ left: 100, top: 100 });
  expect(placeMenu(1270, 790, 200, 300, 1280, 800)).toEqual({ left: 1070, top: 490 });
  expect(placeMenu(2, 2, 200, 300, 390, 700)).toEqual({ left: 8, top: 8 });
  // a click in the middle of a window too small to hold it either way
  expect(placeMenu(150, 200, 300, 390, 390, 400)).toEqual({ left: 8, top: 8 });
  for (const [x, y] of [[0, 0], [390, 0], [0, 700], [390, 700], [195, 350]]) {
    const p = placeMenu(x!, y!, 230, 420, 390, 700);
    expect(p.left >= 8 && p.top >= 8 && p.left + 230 <= 382 && p.top + 420 <= 692).toBe(true);
  }
});

test('type-ahead', () => {
  const labels = ['Turn 90°', 'Duplicate', 'Delete', 'Hide'];
  expect(typeAhead(labels, 0, 'd')).toBe(1);
  expect(typeAhead(labels, 1, 'd')).toBe(2);
  expect(typeAhead(labels, 1, 'dd')).toBe(2);        // the same letter again steps on
  expect(typeAhead(labels, 0, 'del')).toBe(2);
  expect(typeAhead(labels, 2, 'z')).toBe(-1);
});

test('an automation starts from what can be part of one, locked or not (#286)', () => {
  expect(ids({ kinds: ['item'], automatable: true, locked: 'all' })).toContain('automate');
  expect(held({ kinds: ['item'], automatable: true, locked: 'all' })).not.toContain('automate');
  expect(ids({ kinds: ['item'] })).not.toContain('automate');
});

test('furniture of one kind can be replaced, and a lock holds it (#724)', () => {
  expect(ids({ replaceable: true }).slice(0, 4)).toEqual(['turn', 'turn-back', 'replace', 'duplicate']);
  expect(ids({ kinds: ['item', 'item'], turnable: false, replaceable: true })[0]).toBe('replace');
  expect(held({ kinds: ['item', 'item'], turnable: false, replaceable: true, locked: 'some' })).toEqual(['replace']);
});
