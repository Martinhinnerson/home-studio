import { afterEach, describe, expect, test } from 'bun:test';
import { setDisplayUnits } from '../src/core/display-units.ts';
import { nextText, stepSize } from '../src/app/field-step.ts';

afterEach(() => setDisplayUnits('m'));
const up = (text: string, o: Partial<Parameters<typeof nextText>[0]> = {}) => nextText({ text, kind: 'length', dir: 1, ...o });

describe('stepping a number field (#334)', () => {
  test('metres step 1 cm, Shift ten times, Alt a tenth', () => {
    expect(up('0.30')).toBe('0.31');
    expect(up('0.30', { dir: -1 })).toBe('0.29');
    expect(up('0.30', { mods: { big: true } })).toBe('0.40');
    expect(up('0.30', { mods: { fine: true } })).toBe('0.301');
    expect(up('1,125')).toBe('1.135');
    expect(up('90 cm')).toBe('0.91');
    expect(up('0.00', { dir: -1 })).toBe('-0.01');
  });
  test('degrees and counts step 1', () => {
    expect(up('90°', { kind: '°' })).toBe('91');
    expect(up('90', { kind: '°', mods: { fine: true } })).toBe('90.1');
    expect(up('3', { kind: 'count' })).toBe('4');
    expect(up('3', { kind: 'count', mods: { fine: true } })).toBe('4');
  });
  test('each display unit has its step', () => {
    setDisplayUnits('cm');
    expect(up('30')).toBe('31');
    setDisplayUnits('mm');
    expect(up('300')).toBe('310');
    setDisplayUnits('ft-in');
    expect(up('1\'')).toBe('1\' 1/2"');
    expect(up('1\'', { mods: { fine: true } })).toBe('1\' 1/16"');
    expect(up('1\'', { mods: { big: true } })).toBe('1\' 5"');
    setDisplayUnits('ft');
    expect(up('10')).toBe('10.05');
    // a field that shows metres whatever the units
    expect(up('0.30', { kind: 'm' })).toBe('0.31');
    expect(stepSize('°', 'ft-in')).toBe(1);
  });
  test('limits hold, and a value outside them is not pushed further out', () => {
    expect(up('0.10', { dir: -1, min: 0.1 })).toBe('0.10');
    expect(up('0.95', { max: 1, mods: { big: true } })).toBe('1.00');
    expect(up('2.00', { max: 1 })).toBe('2.00');
    expect(up('2.00', { max: 1, dir: -1 })).toBe('1.99');
  });
  test('an empty field starts from the default it shows; nothing to start from: null', () => {
    expect(up('', { placeholder: '1.4' })).toBe('1.41');
    expect(up('', { placeholder: 'Mixed' })).toBeNull();
    expect(up('')).toBeNull();
    expect(up('two')).toBeNull();
  });
});
