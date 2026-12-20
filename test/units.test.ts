import { describe, expect, test } from 'bun:test';
import { displayedLength, formatElevation, formatLength, parseLength, parseLengthOrThrow, roundDecimal } from '../src/core/units.ts';

const ok = (s: string, o?: Parameters<typeof parseLength>[1]) => { const r = parseLength(s, o); if (!r.ok) throw new Error(r.message); return r.metres; };
const code = (s: string, o?: Parameters<typeof parseLength>[1]) => { const r = parseLength(s, o); return r.ok ? 'ok' : r.code; };

describe('parseLength', () => {
  test('units and separators', () => {
    expect(ok('1.5')).toBe(1.5);
    expect(ok('1,5')).toBe(1.5);
    expect(ok('1,5 m')).toBe(1.5);
    expect(ok('150cm')).toBe(1.5);
    expect(ok('150 CM')).toBe(1.5);
    expect(ok('1500 mm')).toBe(1.5);
    expect(ok('.5')).toBe(0.5);
    expect(ok('5.')).toBe(5);
    expect(ok('0,12m')).toBe(0.12);
    expect(ok('  2  ')).toBe(2);
  });
  test('exact decimal conversion: no float multiplication error', () => {
    expect(ok('1.1 cm')).toBe(0.011);
    expect(ok('7 mm')).toBe(0.007);
    expect(ok('0.29 m')).toBe(0.29);
    expect(ok('29 cm')).toBe(0.29);
    expect(ok('290 mm')).toBe(0.29);
    expect(ok('1.005 m')).toBe(1.005);
    expect(ok('123.45 cm')).toBe(1.2345);
  });
  test('default unit', () => {
    expect(ok('120', { defaultUnit: 'cm' })).toBe(1.2);
    expect(ok('35', { defaultUnit: 'mm' })).toBe(0.035);
    expect(ok('2 m', { defaultUnit: 'cm' })).toBe(2);
    const r = parseLength('3', { defaultUnit: 'cm' });
    expect(r.ok && r.unit).toBe(null);
    const r2 = parseLength('3 mm');
    expect(r2.ok && r2.unit).toBe('mm');
  });
  test('signed elevations', () => {
    expect(ok('-0.35', { signed: true })).toBe(-0.35);
    expect(ok('+0,12 m', { signed: true })).toBe(0.12);
    expect(ok('\u22122 cm', { signed: true })).toBe(-0.02);
    expect(Object.is(ok('-0', { signed: true }), 0)).toBe(true);
    expect(ok('+3')).toBe(3);
  });
  test('forbidden negatives', () => {
    expect(code('-1')).toBe('negative');
    expect(code('-5 cm')).toBe('negative');
    expect(ok('-0')).toBe(0);
    expect(code('-0.1', { signed: false })).toBe('negative');
  });
  test('rejects ambiguous and malformed input', () => {
    expect(code('')).toBe('empty');
    expect(code('   ')).toBe('empty');
    expect(code('1.234,5')).toBe('ambiguous-separator');
    expect(code('1,234.5')).toBe('ambiguous-separator');
    expect(code('1.2.3')).toBe('ambiguous-separator');
    expect(code('1,,2')).toBe('ambiguous-separator');
    expect(code('1 234')).toBe('syntax');
    expect(code('1e3')).toBe('syntax');
    expect(code('0x10')).toBe('syntax');
    expect(code('NaN')).toBe('syntax');
    expect(code('Infinity')).toBe('syntax');
    expect(code('abc')).toBe('syntax');
    expect(code('1 m 20 cm')).toBe('syntax');
    expect(code('--1', { signed: true })).toBe('syntax');
    expect(code('1.5 ft')).toBe('unknown-unit');
    expect(code('.')).toBe('syntax');
    expect(code('-')).toBe('syntax');
    expect(code('m')).toBe('syntax');
    expect(code(undefined as unknown as string)).toBe('empty');
  });
  test('a bare large number in metres is ambiguous, with a unit it is not', () => {
    expect(code('150')).toBe('ambiguous-unit');
    expect(code('150 m')).toBe('ok');
    expect(code('150', { defaultUnit: 'cm' })).toBe('ok');
    expect(code('50')).toBe('ok');
  });
  test('range', () => {
    expect(code('3', { max: 2 })).toBe('out-of-range');
    expect(code('1', { min: 2 })).toBe('out-of-range');
    expect(code('2', { min: 2, max: 2 })).toBe('ok');
    expect(code('5000 m')).toBe('out-of-range');
  });
  test('throwing variant', () => {
    expect(parseLengthOrThrow('2,5')).toBe(2.5);
    expect(() => parseLengthOrThrow('x')).toThrow();
  });
});

describe('formatLength', () => {
  test('units, trimming, separator', () => {
    expect(formatLength(1.5)).toBe('1.5 m');
    expect(formatLength(2)).toBe('2 m');
    expect(formatLength(1.5, { unit: 'cm' })).toBe('150 cm');
    expect(formatLength(1.5, { unit: 'mm' })).toBe('1500 mm');
    expect(formatLength(0.1234)).toBe('0.123 m');
    expect(formatLength(1.5, { separator: ',' })).toBe('1,5 m');
    expect(formatLength(1.5, { suffix: false })).toBe('1.5');
    expect(formatLength(1.5, { trim: false })).toBe('1.500 m');
    expect(formatLength(0.004, { unit: 'mm' })).toBe('4 mm');
    expect(formatLength(0.0123, { unit: 'cm' })).toBe('1.2 cm');
    expect(formatLength(0.05, { unit: 'cm', decimals: 0 })).toBe('5 cm');
  });
  test('auto unit', () => {
    expect(formatLength(0.004, { unit: 'auto' })).toBe('4 mm');
    expect(formatLength(0.35, { unit: 'auto' })).toBe('35 cm');
    expect(formatLength(2.4, { unit: 'auto' })).toBe('2.4 m');
    expect(formatLength(0, { unit: 'auto' })).toBe('0 m');
  });
  test('rounding is decimal, half away from zero', () => {
    expect(formatLength(1.0005)).toBe('1.001 m');
    expect(formatLength(-1.0005)).toBe('-1.001 m');
    expect(formatLength(1.005, { decimals: 2 })).toBe('1.01 m');
    expect(roundDecimal(1.005, 2)).toBe(1.01);
    expect(roundDecimal(-2.5, 0)).toBe(-3);
    expect(formatLength(-0.0001)).toBe('0 m');
  });
  test('signed elevation', () => {
    expect(formatElevation(0.12)).toBe('+0.12 m');
    expect(formatElevation(-0.35)).toBe('-0.35 m');
    expect(formatElevation(0)).toBe('+0 m');
    expect(formatElevation(-0.35, { unit: 'cm', separator: ',' })).toBe('-35 cm');
  });
  test('non-finite', () => { expect(formatLength(NaN)).toBe('NaN'); expect(formatLength(Infinity)).toBe('NaN'); });
});

describe('round trip', () => {
  test('display then parse is stable for every unit', () => {
    for (const unit of ['m', 'cm', 'mm'] as const) {
      for (let i = -3000; i <= 3000; i += 7) {
        const v = i / 1000 + i * 1e-7;       // awkward doubles
        const text = formatLength(v, { unit });
        const back = ok(text, { signed: true });
        expect(formatLength(back, { unit })).toBe(text);
        expect(back).toBe(displayedLength(v, { unit }));
      }
    }
  });
  test('repeated display and re-parse never drifts', () => {
    for (const start of [0.1 + 0.2, 1.005, 2.675, 0.29, 1 / 3, 1e-4 * 3, 123.456789]) {
      for (const sep of ['.', ','] as const) {
        let v = start;
        let first: string | null = null;
        for (let k = 0; k < 200; k++) {
          const text = formatLength(v, { unit: 'cm', separator: sep, decimals: 1 });
          first ??= text;
          expect(text).toBe(first);
          v = ok(text, { signed: true, ambiguousAbove: 1e9 });
        }
      }
    }
  });
  test('exact values survive: metres typed as cm or mm', () => {
    for (const mm of [0, 1, 7, 90, 120, 290, 2050, 2100, 123456]) {
      expect(ok(`${mm} mm`)).toBe(Number(`${mm}e-3`));
      expect(ok(formatLength(mm / 1000, { unit: 'mm' }))).toBe(Number(`${mm}e-3`));
    }
  });
});
