import { test, expect } from 'bun:test';
import { HouseDocument } from '../src/app/document.ts';
import { elevation, setElevation } from '../src/app/elevation.ts';

const path = ['floors', 0, 'furniture', 0];
const item = (fields: string) => HouseDocument.parse(`floors:
  - id: loft
    z: 3
    furniture:
      - {at: [1, 2], ${fields}} # original
`);

test('editing default base and height preserves location, floor and comments', () => {
  const d = item('type: sideboard');
  expect(elevation(d, path)).toMatchObject({ base: 0, height: 0.6, worldTop: 3.6 });
  setElevation(d, path, 'base', 0.12);
  setElevation(d, path, 'height', 0.8);
  expect(elevation(d, path)).toMatchObject({ top: 0.92, worldTop: 3.92 });
  setElevation(d, path, 'top', 1);
  expect(d.get(path)).toMatchObject({ at: [1,2], size: [1.6,0.45,0.8], z: 0.2 });
  expect(d.toString()).toContain('# original');
  expect(elevation(HouseDocument.parse(d.toString()), path)?.worldTop).toBe(4);
});

test('outdoor cylinder uses grade and h', () => {
  const d = HouseDocument.parse('site: {grade: -1, outdoor: [{type: cylinder, at: [0,0]}]}');
  const p = ['site','outdoor',0];
  setElevation(d, p, 'height', 2);
  expect(d.get([...p,'h'])).toBe(2);
  expect(elevation(d, p)?.worldTop).toBe(1);
});

test('explicit footprint survives and simple style overrides catalogue height', () => {
  const d = item('type: sideboard, style: simple, size: [2, 1]');
  expect(elevation(d, path)?.height).toBe(0.75);
  setElevation(d, path, 'height', 0.9);
  setElevation(d, path, 'height', 1.2);
  expect(d.get([...path, 'size'])).toEqual([2,1,1.2]);
});

test('reject unsupported or invalid transforms without mutation', () => {
  for (const fields of ['type: sofa, style: simple','type: sideboard, model: lib:oak','type: import']) {
    const d = item(fields);
    const before = d.toString();
    expect(() => setElevation(d, path, 'height', 1)).toThrow();
    expect(d.toString()).toBe(before);
  }
  const d = item('type: box');
  expect(() => setElevation(d, path, 'height', 0)).toThrow();
  expect(() => setElevation(d, path, 'base', NaN)).toThrow();
  expect(elevation(d, ['floors',0,'lamps',0])).toBeNull();
});
