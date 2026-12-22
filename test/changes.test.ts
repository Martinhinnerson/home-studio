import { expect, test } from 'bun:test';
import { History } from '../src/app/history.ts';
import { describeChange } from '../src/app/changes.ts';

test('bounded changes follow snapshots through undo, redo and branching', () => {
  const h = new History<string>(2);
  h.push('a', 'first');
  h.push('b', 'second');
  h.push('c', 'third');
  expect(h.changes).toEqual(['third', 'second']);
  expect(h.undo('d', 3)).toBeNull();
  expect(h.undo('d', 2)).toBe('b');
  expect(h.changes).toEqual([]);
  expect(h.redo('b')).toBe('c');
  expect(h.changes).toEqual(['second']);
  h.push('c', 'replacement');
  expect(h.canRedo).toBeFalse();
  expect(h.changes).toEqual(['replacement', 'second']);
});

test('bulk and ambiguous edits have no unique target', () => {
  const house = (...ids: string[]) => ({ floors: [{ id: 'main', furniture: ids.map(id => ({ id })) }] });
  expect(describeChange(house(), house('a', 'b')).target).toBeUndefined();
  expect(describeChange(house('a'), house('a', 'a')).target).toBeUndefined();
  expect(describeChange(house('a'), house('b')).shifted).toContain('main.furniture');
});
