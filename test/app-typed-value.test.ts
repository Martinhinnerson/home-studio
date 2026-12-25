import { afterEach, describe, expect, test } from 'bun:test';
import { setDisplayUnits } from '../src/core/display-units.ts';
import { clipText, findMaterial, fit, readColour, readText, written, type Accepts, type Typed } from '../src/app/typed-value.ts';

const materials = [{ id: 'brick', name: 'Brick' }, { id: 'oak_floor', name: 'Oak floor' }];
const length: Accepts = { kind: 'length' }, angle: Accepts = { kind: 'angle' }, colour: Accepts = { kind: 'colour' }, material: Accepts = { kind: 'material' };
const value = (text: string, to: Accepts) => { const r = readText(text, to, materials); return r.ok ? r.typed.value : null; };
afterEach(() => setDisplayUnits('m'));

describe('text on the clipboard', () => {
  test('is readable, in the units shown', () => {
    expect(clipText({ kind: 'length', value: 0.9 })).toBe('0.90 m');
    expect(clipText({ kind: 'length', value: 1.005 })).toBe('1.005 m');
    expect(clipText({ kind: 'length', value: -2 })).toBe('-2.00 m');
    expect(clipText({ kind: 'length', value: 0.9 }, 'cm')).toBe('90 cm');
    expect(clipText({ kind: 'length', value: 0.3048 }, 'ft-in')).toBe("1'");
    expect(clipText({ kind: 'angle', value: 27 })).toBe('27°');
    expect(clipText({ kind: 'number', value: 2700, unit: 'K' })).toBe('2700');
    expect(clipText({ kind: 'colour', value: '#e0d8c8' })).toBe('#e0d8c8');
    expect(clipText({ kind: 'material', value: 'oak_floor' })).toBe('oak_floor');
  });
});

describe('reading a value', () => {
  test('lengths with units, commas, feet and inches', () => {
    for (const s of ['90 cm', '900 mm', '0,9 m', '0.9', '0.9 m', '90cm']) expect(value(s, length)).toBe(0.9);
    for (const s of [`3'-6 1/2"`, `3' 6 1/2"`, `3'6.5"`, `3 ft 6 1/2 in`]) expect(value(s, length)).toBeCloseTo(1.0795, 6);
    expect(value(`12'-6 1/2"`, length)).toBe(value(`12'6.5"`, length));
    expect(value('-0.5 m', length)).toBe(-0.5);       // the field decides whether it takes a negative one
    expect(value('1 m 20 cm', length)).toBe(1.2);
  });
  test('a bare length is in the units shown', () => {
    setDisplayUnits('cm');
    expect(value('90', length)).toBe(0.9);
    setDisplayUnits('ft');
    expect(value('2', length)).toBeCloseTo(0.6096, 6);
  });
  test('the wrong kind is refused, and says what it is', () => {
    for (const [text, to] of [['#e0d8c8', length], ['30°', length], ['90 cm', angle], ['brick', length], ['0.9 m', colour], ['brick', colour], ['0.9 m', material], ['marble?', material], ['150', length], ['lots', { kind: 'number' } as Accepts]] as [string, Accepts][]) {
      const r = readText(text, to, materials);
      expect([text, r.ok]).toEqual([text, false]);
      if (!r.ok) expect(r.message.length).toBeGreaterThan(5);
    }
    expect(readText('#e0d8c8', length, materials)).toEqual({ ok: false, message: 'This field takes a length, not a colour' });
  });
  test('colours and materials', () => {
    expect(readColour('#ABC')).toBe('#aabbcc');
    expect(readColour('rgb(224, 216, 200)')).toBe('#e0d8c8');
    expect(readColour('rgba(224 216 200 / 1)')).toBe('#e0d8c8');
    expect(readColour('rgba(0,0,0,0.5)')).toBeNull();
    expect(readColour('rgb(300,0,0)')).toBeNull();
    expect(value('rgb(224,216,200)', material)).toBe('#e0d8c8');
    expect(findMaterial('Oak floor', materials)).toBe('oak_floor');
    expect(findMaterial('BRICK', materials)).toBe('brick');
    expect(findMaterial('bri', materials)).toBeNull();
  });
  test('what a text says by itself', () => {
    expect(written('5', materials)).toBeNull();
    expect(written('20 cm', materials)).toBe('length');
    expect(written('15°', materials)).toBe('angle');
    expect(written('#fff', materials)).toBe('colour');
    expect(written('Brick', materials)).toBe('material');
  });
});

describe('a copied value in a field', () => {
  test('fits its own kind, a colour also a material', () => {
    const c: Typed = { kind: 'colour', value: '#e0d8c8' };
    expect(fit(c, material).ok).toBe(true);
    expect(fit(c, colour).ok).toBe(true);
    expect(fit(c, length).ok).toBe(false);
    expect(fit({ kind: 'material', value: 'brick' }, colour).ok).toBe(false);
    expect(fit({ kind: 'number', value: 2700, unit: 'K' }, { kind: 'number', unit: 'K' }).ok).toBe(true);
    expect(fit({ kind: 'number', value: 2700, unit: 'K' }, { kind: 'number', unit: 'lm' }).ok).toBe(false);
  });
});
