import { afterEach, describe, expect, test } from 'bun:test';
import { DISPLAY_UNITS, feetInches, fieldLength, lengthsIn, pairText, parseFeetInches, saidIn, setDisplayUnits, showArea, showLength } from '../src/core/display-units.ts';
import { lengthInput } from '../src/app/length-input.ts';
import { lengthLabel, scaleBar } from '../src/app/plan-dims.ts';
import { gridSpacing, spacingLabel } from '../src/app/grid.ts';

afterEach(() => setDisplayUnits('m'));
const read = (s: string, o = {}) => { const r = lengthInput(s, o); return r.ok ? r.metres : r.code; };

describe('display units (#474)', () => {
  test('feet and inches to 1/16 inch, reduced, carried over', () => {
    expect([3.81, 0.1, 0.3048, 0, 3.6575, 0.0016, -1.27, 0.30479].map((m) => feetInches(m)))
      .toEqual([`12' 6"`, `3 15/16"`, `1'`, `0"`, `12'`, `1/16"`, `-4' 2"`, `1'`]);
  });
  test('carpenters’ spellings', () => {
    const m = 12.5 * 0.3048;
    for (const s of [`12'6"`, `12' 6"`, `12 ft 6 in`, `12ft6in`, `12’ 6”`, `12.5'`, `12.5 ft`, `12 feet 6 inches`, `150"`, `150 in`]) expect(parseFeetInches(s)).toBeCloseTo(m, 6);
    expect(parseFeetInches(`6' 3 1/2"`)).toBeCloseTo(75.5 * 0.0254, 6);
    expect(parseFeetInches(`3/4"`)).toBeCloseTo(0.75 * 0.0254, 6);
    expect(parseFeetInches(`-1' 2"`)).toBeCloseTo(-14 * 0.0254, 6);
    for (const s of ['', '12', '1.2 m', `1/0"`, 'min', `'`, '"', '3 in 2 ft']) expect(parseFeetInches(s)).toBeNull();
  });
  test('what a field shows reads back: exactly to the millimetre, feet and inches to 1/32 inch', () => {
    for (const u of DISPLAY_UNITS) {
      setDisplayUnits(u);
      for (let mm = -2500; mm <= 12_000; mm += 37) {
        const text = fieldLength(mm / 1000), back = read(text, { signed: true });
        expect(typeof back).toBe('number');
        expect(Math.abs((back as number) - mm / 1000)).toBeLessThan(u === 'ft-in' ? 0.0254 / 32 + 1e-6 : 0.0002);
        expect(fieldLength(back as number)).toBe(text);       // and shows the same again
      }
    }
  });
  test('a number without a unit is in the chosen units; one with a unit never depends on them', () => {
    for (const [u, bare, sum] of [['m', 3, 3.5], ['cm', 0.03, 0.035], ['mm', 0.003, 0.0035], ['ft', 0.9144, 1.0668], ['ft-in', 0.9144, 1.0668]] as const) {
      setDisplayUnits(u);
      expect(read('3')).toBeCloseTo(bare, 6);
      expect(read('3+0.5')).toBeCloseTo(sum, 6);
      expect(read('150 cm')).toBeCloseTo(1.5, 9);
      expect(read('1.2 m')).toBeCloseTo(1.2, 9);
      expect(read(`12'6"`)).toBeCloseTo(3.81, 6);
      expect(read('-3')).toBe('negative');
      expect(read('-3', { signed: true })).toBeCloseTo(-bare, 6);
      expect(typeof read('x')).toBe('string');
      expect(read('3', { defaultUnit: 'm' })).toBe(3);        // commands
    }
  });
  test('labels: metres as before, others converted', () => {
    expect([lengthLabel(0.9), lengthLabel(3.81), showArea(36)]).toEqual(['90 cm', '3.81 m', '36.00 m²']);
    setDisplayUnits('ft-in');
    expect([lengthLabel(0.9), lengthLabel(3.81), showArea(36), showArea(2)]).toEqual([`2' 11 7/16"`, `12' 6"`, '388 ft²', '21.5 ft²']);
    setDisplayUnits('ft');
    expect(lengthLabel(3.81)).toBe('12.5 ft');
    setDisplayUnits('cm');
    expect([lengthLabel(3.81), showLength(1.2345), showArea(36)]).toEqual(['381 cm', '123.5 cm', '36.00 m²']);
    setDisplayUnits('mm');
    expect(lengthLabel(3.81)).toBe('3810 mm');
  });
  test('a translated sentence with numbers in its own rounding (#535)', () => {
    const text = '2 m och 0.5 m, 12 m² och 2 m³', said = [[2, 2], ['0.5', 0.5], [12, 12.04, 'm²'], [2, 2, 'm³']] as const;
    expect(saidIn(text, said)).toBe(text);
    expect(saidIn(text, said, 'cm')).toBe('200 cm och 50 cm, 12.04 m² och 2.00 m³');
    expect(saidIn('from 1 m to 1 m', [[1, 1], [1, 1.004]], 'mm')).toBe('from 1000 mm to 1004 mm');
    expect(saidIn('nothing here', [[1, 1]], 'cm')).toBe('nothing here');
  });
  test('sentences, pairs, the grid and the scale bar', () => {
    expect([lengthsIn('flyttad 1.30 m', [1.3]), pairText(3, 4)]).toEqual(['flyttad 1.30 m', '3.00 × 4.00 m']);
    setDisplayUnits('ft-in');
    expect(lengthsIn('0.91 m från början · 1.22 m från slutet', [0.9144, 1.2192])).toBe(`3' från början · 4' från slutet`);
    expect(pairText(3.048, 0.9144)).toBe(`10' × 3'`);
    expect(gridSpacing(0.0254, 0.01)).toBeCloseTo(0.1524, 9);       // 6"
    expect(spacingLabel(0.1524)).toBe('6"');
    const bar = scaleBar(0.0123, 90).metres / 0.3048;
    expect([1, 2, 5, 10].some((n) => Math.abs(bar - n) < 1e-9)).toBe(true);
  });
});
