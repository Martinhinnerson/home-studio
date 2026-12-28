// #848: the chosen point belongs to one thing with one number of points; #850: the middle a shape turns about.
import { expect, test } from 'bun:test';
import { chosenPoint, choosePoint, keepPoint, onPointChosen, renumbered } from '../src/app/point-edit.ts';
import { middleOf, turned } from '../src/geom/turn-outline.ts';

const LAWN = ['site', 'features', 0], DECK = ['site', 'features', 1];
const editor = (path: (string | number)[]) => ({ selected: [{ path }], selection: { path } }) as any;

test('a chosen point is let go when points come or go elsewhere, or another thing is selected', () => {
  const ed = editor(LAWN);
  choosePoint(ed, { path: LAWN, count: 5, index: 2 });
  expect(chosenPoint(ed, LAWN, 5)).toBe(2);
  expect(chosenPoint(ed, LAWN, 4)).toBeNull();
  expect(chosenPoint(ed, DECK, 5)).toBeNull();
  keepPoint(ed);
  expect(chosenPoint(ed, LAWN, 5)).toBe(2);
  ed.selection = { path: DECK };
  keepPoint(ed);
  expect(chosenPoint(ed, LAWN, 5)).toBeNull();
});
test('who listens hears of each choice, until it says it is gone', () => {
  const ed = editor(LAWN);
  let heard = 0;
  onPointChosen(ed, () => ++heard < 2);
  choosePoint(ed, null);      // nothing was chosen: nothing to tell
  expect(heard).toBe(0);
  for (const index of [0, 1, 2]) choosePoint(ed, { path: LAWN, count: 4, index });
  expect(heard).toBe(2);
});
test('widths and heights at a numbered point follow their points', () => {
  const raw = { widths: [{ at: 0, width: 1 }, { point: 2, width: 2 }], profile: { maxSlope: 5, stations: [{ point: 0, z: 0 }, { point: 1, z: 1 }] } };
  expect(renumbered(raw, 1, 1)).toEqual({ widths: [{ at: 0, width: 1 }, { point: 3, width: 2 }], profile: { maxSlope: 5, stations: [{ point: 0, z: 0 }, { point: 2, z: 1 }] } });
  expect(renumbered(raw, 1, -1)).toEqual({ widths: [{ at: 0, width: 1 }, { point: 1, width: 2 }], profile: { maxSlope: 5, stations: [{ point: 0, z: 0 }] } });
  expect(renumbered({ widths: [{ point: 1, width: 2 }] }, 1, -1)).toEqual({ widths: null });
  expect(renumbered({ widths: [{ at: 1, width: 2 }] }, 1, 1)).toEqual({});
});
test('the middle stays where it is when the shape turns', () => {
  const L: [number, number][] = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 5], [0, 5]], c = middleOf(L, true);
  expect(c).toEqual([2.333, 1.833]);
  for (const deg of [15, 90, 133]) middleOf(turned(L, c, deg), true).forEach((v, i) => expect(Math.abs(v - c[i]!)).toBeLessThan(0.0025));
  expect(turned(turned(L, c, 90), c, -90)).toEqual(L);
});
test('a line turns about its middle by length; a shape with no size about the mean of its points', () => {
  expect(middleOf([[0, 0], [1, 0], [10, 0]], false)).toEqual([5, 0]);
  expect(middleOf([[1, 1], [1, 1], [1, 1]], true)).toEqual([1, 1]);
});
