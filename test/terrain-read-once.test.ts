// site.terrain is read once per terrain and plot as written (#824, src/core/terrain.ts): each read of a house compared
// all its contour lines with each other, in every step of a drag of something else. The answer is the same as a
// read from nothing, warnings and refusals included, and what is handed out is never shared.
import { expect, test } from 'bun:test';
import { terrain } from '../src/core/terrain.ts';
import { HouseDocument } from '../src/core/document.ts';

const fail = (m: string): never => { throw new Error(m); };
const plot: [number, number, number, number] = [0, 0, 40, 30];
const lines = () => ({ step: 1, lines: [
  { name: 'A', points: [[1, 1], [30, 20]], h: 1 },
  { name: 'B', points: [[1, 20], [30, 1]], h: 2 },                    // crosses A at another height: a warning
  { name: 'C', points: [[2, 25], [38, 26]], h: 3 },
], points: [{ at: [5, 5], h: 0.5 }] });

test('the same terrain read again: the same answer and the same warnings, as a copy of its own', () => {
  const said: string[][] = [[], [], []];
  const a = terrain(lines(), plot, fail, (m) => said[0]!.push(m))!;
  const b = terrain(lines(), plot, fail, (m) => said[1]!.push(m))!;
  expect(said[0]!.length).toBe(1);
  expect(said[0]![0]).toMatch(/cross at different heights/);
  expect(said[1]).toEqual(said[0]!);
  expect(b).toEqual(a);
  expect(b).not.toBe(a);
  expect(b.lines[0]!.points).not.toBe(a.lines[0]!.points);
  // what a caller does with its answer never reaches the next one
  b.lines[0]!.points[0]![0] = 99;
  b.lines.pop();
  const c = terrain(lines(), plot, fail, (m) => said[2]!.push(m))!;
  expect(c).toEqual(a);
  expect(said[2]).toEqual(said[0]!);
});

test('another plot, another number, a number that only differs in its sign of zero: read again', () => {
  const a = terrain(lines(), plot, fail)!;
  expect(() => terrain(lines(), [0, 0, 20, 30], fail)).toThrow(/outside the plot/);      // the same terrain on a smaller plot
  const moved = lines(); moved.lines[2]!.points[0] = [2, 24];
  expect(terrain(moved, plot, fail)!.lines[2]!.points[0]).toEqual([2, 24]);
  const zero = lines(); zero.points[0]!.h = 0;
  const minus = lines(); minus.points[0]!.h = -0;
  expect(Object.is(terrain(zero, plot, fail)!.points[0]!.h, 0)).toBe(true);
  expect(Object.is(terrain(minus, plot, fail)!.points[0]!.h, -0)).toBe(true);
  expect(Object.is(terrain(zero, plot, fail)!.points[0]!.h, 0)).toBe(true);
  expect(terrain(lines(), plot, fail)).toEqual(a);
});

test('a terrain that is refused is refused every time', () => {
  const bad = () => ({ lines: [{ points: [[1, 1]], h: 1 }] });
  for (let i = 0; i < 3; i++) expect(() => terrain(bad(), plot, fail)).toThrow(/at least two/);
});

test('a house read after an edit elsewhere has the terrain a read from nothing gives', () => {
  const text = `house: T
site:
  plot: [0, 0, 40, 30]
  terrain:
    step: 1
    lines:
      - {name: A, points: [[1, 1], [30, 20]], h: 1}
      - {name: B, points: [[2, 25], [38, 26]], h: 3}
  outdoor:
    - {id: t1, type: tree, at: [5, 5]}
floors:
  - id: g
    z: 0
`;
  const doc = HouseDocument.parse(text);
  const first = doc.house().site.terrain;
  doc.set(['site', 'outdoor', 0, 'at'], [6, 5]);
  expect(doc.house().site.terrain).toEqual(first);
  doc.set(['site', 'terrain', 'lines', 1, 'h'], 4);
  expect(doc.house().site.terrain!.lines[1]!.h).toBe(4);
  expect(doc.house().site.terrain).toEqual(HouseDocument.parse(doc.toString()).house().site.terrain);
});
