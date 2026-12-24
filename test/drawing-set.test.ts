import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { drawingSet } from '../src/export/drawing-set.ts';
import { drawingSvg, DEFAULT_LAYERS } from '../src/export/drawing.ts';

const YAML = `house: Test cottage
site: {plot: [-10, -10, 15, 14]}
floors:
  - id: main
    name: Main floor
    z: 0
    walls:
      - {from: [0, 0], to: [5, 0]}
      - {from: [5, 0], to: [5, 4]}
      - {from: [5, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: a, name: West room, rects: [[0, 0, 5, 4]]}
  - id: upper
    name: Upper floor
    z: 2.6
    walls:
      - {from: [0, 0], to: [30, 0]}
      - {from: [30, 0], to: [30, 20]}
      - {from: [30, 20], to: [0, 20]}
      - {from: [0, 20], to: [0, 0]}
    rooms:
      - {key: b, name: Big hall, rects: [[0, 0, 30, 20]]}
`;
const loaded = loadHouse(YAML, { lenient: true });
const str = (u: Uint8Array) => Buffer.from(u).toString('latin1');

test('one PDF with a page per floor, a fallback scale with its reason, and the schedules last', () => {
  const set = drawingSet(loaded.house, { date: '2026-12-24', schedules: true, raw: loaded.document.raw() });
  const text = str(set.pdf);
  expect(text.startsWith('%PDF')).toBe(true);
  const floors = set.pages.filter((p) => p.kind === 'floor');
  expect(floors.map((p) => p.name)).toEqual(['Main floor', 'Upper floor']);
  expect(floors[0].scale).toBe(50);
  expect(floors[1].scale).toBeGreaterThan(50);
  expect(floors[1].reason).toBeTruthy();
  expect(set.pages.at(-1)!.kind).toBe('schedules');
  expect((text.match(/\/Type \/Page /g) ?? []).length).toBe(set.pages.length);
  expect(text).toContain('/Count ' + set.pages.length);
});

test('the set shows inner room sizes; the default drawing does not', () => {
  expect(drawingSvg(loaded.house, { floor: 'main', layers: [...DEFAULT_LAYERS, 'sizes'] }).svg).toMatch(/data-size="a"[^>]*>[^<]*5000 × 4000/);
  expect(drawingSvg(loaded.house, { floor: 'main' }).svg).not.toContain('data-size');
});

test('site plan page is added on request', () => {
  const set = drawingSet(loaded.house, { site: true });
  expect(set.pages.map((p) => p.kind)).toEqual(['floor', 'floor', 'site']);
});

test('outdoor lamps far from the walls do not shrink a floor page', () => {
  const y = YAML.replace("    rooms:\n      - {key: a,", "    devices:\n      - {type: lamp, entity: light.far, at: [0, 40]}\n    rooms:\n      - {key: a,");
  const l = loadHouse(y, { lenient: true });
  expect(drawingSet(l.house).pages[0].scale).toBe(50);
});
