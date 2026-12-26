// Property lines from CSV (#708): a header decides the columns, point numbers and heights are passed over, and
// without a header east and north are told apart only where the numbers can be read one way. Made-up coordinates.
import { describe, expect, test } from 'bun:test';
import type { P2 } from '../src/core/spec.ts';
import { readCsvPoints, swapped } from '../src/io/outline-csv.ts';
import { parseOutlines, parsePoints } from '../src/io/registration.ts';

const E = [500090, 500120, 500120], N = [6500190, 6500190, 6500220];
const WANT = E.map((e, i): P2 => [e, N[i]!]);
/** Three rows made by `row`, under `head` when there is one. */
const file = (head: string, row: (e: number, n: number, i: number) => string) => [head, ...E.map((e, i) => row(e, N[i]!, i))].filter(Boolean).join('\n');

describe('a header row decides', () => {
  test('north first, in several languages, with and without accents', () => {
    for (const head of ['N,E', 'Northing;Easting', 'Nord,Öst', 'NORD;OST', 'N;Ö', 'Y,X', 'y\tx', 'N (m);E (m)', 'Nord-koordinat;Öst-koordinat', 'N E']) {
      const sep = head.includes(';') ? ';' : head.includes('\t') ? '\t' : head.includes(',') ? ',' : ' ';
      const r = readCsvPoints(file(head, (e, n) => `${n}${sep}${e}`));
      expect([head, r.points]).toEqual([head, WANT]);
      expect([head, r.read]).toEqual([head, { east: 2, north: 1, by: 'header' }]);
    }
  });
  test('and the reverse', () => {
    for (const head of ['E,N', 'Easting,Northing', 'Öst,Nord', 'x,y', 'X,Y']) expect(readCsvPoints(file(head, (e, n) => `${e},${n}`)).points).toEqual(WANT);
  });
  test('a point number, a name and a height are passed over', () => {
    const r = readCsvPoints(file('Punkt;Nord;Öst;Höjd', (e, n, i) => `${i + 1};${n},00;${e},00;12,3`));
    expect(r).toEqual({ points: WANT, read: { east: 3, north: 2, by: 'header' } });
    expect(readCsvPoints(file('name,code,x,y,z', (e, n, i) => `P${i},BP,${e},${n},4`)).points).toEqual(WANT);
  });
  test('local x,y stay as written', () => {
    expect(readCsvPoints('x,y\n-6,-5\n14,-5\n14,10\n').points).toEqual([[-6, -5], [14, -5], [14, 10]]);
    expect(readCsvPoints('N,E\n-5,-6\n-5,14\n10,14\n').points).toEqual([[-6, -5], [14, -5], [14, 10]]);
  });
  test('Swedish x for north is told by the size of the numbers', () => {
    const r = readCsvPoints(file('X;Y', (e, n) => `${n};${e}`));
    expect(r.points).toEqual(WANT);
    expect(r.read!.by).toBe('size');
  });
});

describe('without a header', () => {
  test('Swedish ranges tell north from east, whichever comes first', () => {
    for (const row of [(e: number, n: number) => `${e},${n}`, (e: number, n: number) => `${n},${e}`]) {
      const r = readCsvPoints(file('', row));
      expect([r.points, r.read!.by]).toEqual([WANT, 'size']);
    }
    expect(readCsvPoints(file('', (_e, n, i) => `${n},${150000 + i}`)).points[0]).toEqual([150000, 6500190]);   // a local zone
    expect(readCsvPoints(file('', (e, n, i) => `${100001 + i};${n};${e}`)).points).toEqual(WANT);   // long point numbers
  });
  test('point numbers, names, heights, thousands spaces and decimal commas', () => {
    for (const row of [
      (e: number, n: number, i: number) => `${i + 1},${n}.00,${e}.00,12.3`,
      (e: number, n: number, i: number) => `P${i + 1} ${e}.00 ${n}.00`,
      (e: number, n: number, i: number) => `P${i + 1} ${e},00 ${n},00`,
      (e: number, n: number) => `${spaced(e)},00;${spaced(n)},00`,
      (e: number, n: number) => `${spaced(e)},00 ${spaced(n)},00`,
      (e: number, n: number, i: number) => `${i + 1} ${spaced(n)},00 ${spaced(e)},00 12,30`,
      (e: number, n: number) => `${spaced(e).replace(/ /g, '\u00a0')};${spaced(n).replace(/ /g, '\u00a0')}`,
      (e: number, n: number, i: number) => `"Gräns ${i}";"${n},0";"${e},0"`,
    ]) expect(readCsvPoints(file('', row)).points).toEqual(WANT);
  });
  test('else x then y as written, and said to be assumed', () => {
    expect(readCsvPoints('1,2\n3, 4\n5 6')).toEqual({ points: [[1, 2], [3, 4], [5, 6]], read: { east: 1, north: 2, by: 'order' } });
    const numbered = readCsvPoints('101,0,0,2.1\n102,10,0,2.2\n103,10,8,2.0\n101,0,0,2.1\n');
    expect(numbered.points).toEqual([[0, 0], [10, 0], [10, 8], [0, 0]]);
    expect(numbered.read).toEqual({ east: 2, north: 3, by: 'order' });
    // three columns that are no point number: x, y and a height
    expect(readCsvPoints('0,0,1\n10,0,1\n10,8,1\n').points).toEqual([[0, 0], [10, 0], [10, 8]]);
  });
  test('swapping turns the corners and says which column is which', () => {
    const r = swapped(readCsvPoints('1,2\n3,4\n5,6'));
    expect(r.points[0]).toEqual([2, 1]);
    expect(r.read).toEqual({ east: 2, north: 1, by: 'order' });
  });
});

describe('what cannot be read', () => {
  test('a row is named', () => {
    expect(() => parsePoints('1,2\nthree\n')).toThrow('line 2');
    expect(() => parsePoints('N,E\n1,2\n3\n')).toThrow('line 3');
    expect(parsePoints('hello\n')).toEqual([]);
  });
  test('GeoJSON is as before, with nothing to say about columns', () => {
    const g = JSON.stringify({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] });
    expect(parseOutlines(g, 'a.geojson')[0]!.read).toBeUndefined();
  });
});

function spaced(v: number): string { return String(v).replace(/\B(?=(\d{3})+$)/g, ' '); }
