import { expect, test } from 'bun:test';
import { dragEscape, escapeDrag } from '../src/app/drag-escape.ts';

const key = (k: string, repeat = false) => {
  const e = { key: k, repeat, stopped: 0, preventDefault() { e.stopped++; }, stopImmediatePropagation() { e.stopped++; } };
  return e;
};

test('Escape gives up the newest drag and nothing else hears the key (#866)', () => {
  const given: string[] = [];
  let dragging = true;
  const offTool = dragEscape(() => { if (!dragging) return false; dragging = false; given.push('tool'); return true; });
  const offDialog = dragEscape(() => { given.push('dialog'); return true; });
  const first = key('Escape');
  expect([escapeDrag(first), first.stopped, given]).toEqual([true, 2, ['dialog']]);
  offDialog();
  expect(escapeDrag(key('Escape'))).toBe(true);
  expect(given).toEqual(['dialog', 'tool']);
  // held down: still the drag's, so it does not go on to deselect
  expect(escapeDrag(key('Escape', true))).toBe(true);
  // no drag: Escape is everyone else's again
  const after = key('Escape');
  expect([escapeDrag(after), after.stopped]).toEqual([false, 0]);
  expect(escapeDrag(key('a'))).toBe(false);
  offTool();
});
