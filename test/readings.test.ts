// The parser of laser-meter readings (#588): what meters, their apps and people write; what it refuses to guess.
import { describe, expect, test } from 'bun:test';
import type { DisplayUnits } from '../src/core/display-units.ts';
import { parseReading, parseReadings } from '../src/core/readings.ts';

/** "3.42m*" (a star: no unit given), "!ambiguous", with "[name]". */
const read = (text: string, u: DisplayUnits = 'm') => parseReadings(text, u).readings
  .map((r) => (r.problem ? `!${r.problem}` : `${r.value}${r.unit}${r.assumed ? '*' : ''}`) + (r.name ? ` [${r.name}]` : '')).join(' | ');

describe('readings', () => {
  test('one value: units, decimal comma or point, feet, inches and fractions (value in metres)', () => {
    expect(['3.42', '3,42 m', '342 cm', '3420mm', '.5 m'].map((s) => read(s))).toEqual(['3.42m*', '3.42m', '3.42cm', '3.42mm', '0.5m']);
    expect(['11\' 2 1/2"', '11ft 2in', '2 1/2 in', '11 ft', '5 3/4"', '11′ 2″'].map((s) => read(s))).toEqual(['3.4163ft', '3.4036ft', '0.0635in', '3.3528ft', '0.1461in', '3.4036ft']);
  });
  test('a number without a unit is in the display unit and is marked', () => {
    expect(read('342', 'cm')).toBe('3.42cm*');
    expect(read('3420', 'mm')).toBe('3.42mm*');
    expect(read('11', 'ft-in')).toBe('3.3528ft*');
    expect(read('3.42 m', 'ft-in')).toBe('3.42m');
  });
  test('numbered and named lines', () => {
    expect(read('1: 3.423 m\n#2  2,10m\n3) 2.5\n4. 3.42')).toBe('3.423m [1] | 2.1m [2] | 2.5m* [3] | 3.42m* [4]');
    expect(read('Kitchen width 3.42 m\nD1 = 3.42\nDistance: 3.423 m\n3.42 m hall')).toBe('3.42m [Kitchen width] | 3.42m* [D1] | 3.423m [Distance] | 3.42m [hall]');
  });
  test('spreadsheet columns, CSV and meter exports', () => {
    expect(read('1\t3.423\tm\r\n2\t2.100\tm')).toBe('3.423m [1] | 2.1m [2]');
    expect(read('Kitchen wall; 3,42; m')).toBe('3.42m [Kitchen wall]');
    expect(read('1,3.423,m')).toBe('3.423m [1]');
    expect(read('"1","3.423","m"')).toBe('3.423m [1]');
    expect(read('"Hall, north","2,35 m"')).toBe('2.35m [Hall, north]');
    expect(read('Wall,3,42')).toBe('3.42m* [Wall]');
    expect(read('2024-05-01 10:22\t3.42 m')).toBe('3.42m');
    expect(read('42\tin')).toBe('1.0668in');
    expect(read('1\t11\' 2"')).toBe('3.4036ft [1]');
    expect(read('south:wall.length\t5,9')).toBe('5.9m* [south:wall.length]');
    expect(read('win1:opening.width\t130 cm\nwin1:opening.sill 0,9')).toBe('1.3cm [win1:opening.width] | 0.9m* [win1:opening.sill]');
    expect(read('Room 2\t3.42\nD1:3.42')).toBe('3.42m* [Room 2] | 3.42m* [D1]');
  });
  test('several values on a line, each with its unit or decimals', () => {
    expect(read('3.42 2.10 4.00')).toBe('3.42m* | 2.1m* | 4m*');
    expect(read('3,42, 2,10')).toBe('3.42m* | 2.1m*');
    expect(read('3,42\t2,10')).toBe('3.42m* | 2.1m*');
    expect(read('3.42m,2.10m')).toBe('3.42m | 2.1m');
  });
  test('what can be read two ways is never guessed', () => {
    for (const s of ['150', '3420', '3 420', '1 234 mm', '1.234,5', '1,234.5 mm', '3,420 mm', '1,3,42', '3.42.5', '11\' 2', '3 m 20 cm', '1 3.42', '3\t4', '1\t3423\tmm'])
      expect([s, read(s).split(' [')[0]]).toEqual([s, '!ambiguous']);
  });
  test('what is not a length says so and keeps its place', () => {
    expect(['0', '500 m', '-3.4', '12.5 m²', '45.2°', 'Err 204', '---', '~3.4', 'ca 3.4', '3.42 x 2.10'].map((s) => read(s).split(' [')[0]))
      .toEqual(['!range', '!range', '!negative', '!not-length', '!not-length', '!error-code', '!error-code', '!unreadable', '!unreadable', '!unreadable']);
    expect(read('3.1\nErr\n2.2')).toBe('3.1m* | !error-code | 2.2m*');
  });
  test('lines with no number are listed, not dropped in silence', () => {
    const r = parseReadings('No\tDistance\tUnit\n\nKitchen\n1\t3.4\tm');
    expect(r.unread).toEqual([{ line: 1, text: 'No\tDistance\tUnit' }, { line: 3, text: 'Kitchen' }]);
    expect(r.readings.map((x) => x.line)).toEqual([4]);
  });
  test('one typed value', () => {
    expect(parseReading('3,42')).toMatchObject({ reading: { value: 3.42, assumed: true } });
    expect([parseReading(''), parseReading('abc'), parseReading('3.4 2.1'), parseReading('150')]).toEqual([{ problem: 'empty' }, { problem: 'unreadable' }, { problem: 'several' }, { problem: 'ambiguous' }]);
  });
  test('hostile and odd input comes back as data, quickly', () => {
    const t = Date.now();
    for (const s of ['<img src=x onerror=alert(1)>\t3.4', ' '.repeat(5000) + '3', '1'.repeat(5000), 'a '.repeat(3000) + '3.4', ','.repeat(3000), '"'.repeat(3000), '3'.repeat(20) + ' m', '= : = 3.4', '\u00a03,42\u00a0m'])
      expect(() => parseReadings(s)).not.toThrow();
    expect(Date.now() - t).toBeLessThan(2000);
    expect(read('\u00a03,42\u00a0m')).toBe('3.42m');
  });
});
