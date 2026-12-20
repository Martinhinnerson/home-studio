// site.rain: a hand-given roof for rain (when the roof is a model of its own), and convert carrying
// site.card.roof over to it.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { convertHouse3dText } from '../src/migrate/house3d.ts';

const RAIN = { axis: 'x', ridge: 4.45, half: 4.9, eave: 3.2, slope: 0.78, low: 2.6 };

const house = (site: string) => `format: 1
house: Rain
site:
${site}
floors:
- id: ground
  name: Ground
  z: 0
  height: 2.5
  walls:
  - {from: [0, 0], to: [6, 0]}
  - {from: [6, 0], to: [6, 4]}
  - {from: [6, 4], to: [0, 4]}
  - {from: [0, 4], to: [0, 0]}
`;

const noFiles = async () => { throw new Error('no files'); };

describe('site.rain', () => {
  test('given by hand, it is the twin\'s roof for rain', async () => {
    const { house: h } = loadHouse(house(`  rain: {axis: x, ridge: 4.45, half: 4.9, eave: 3.2, slope: 0.78, low: 2.6}`));
    expect(h.site.rain).toEqual(RAIN);
    const r = await build(h, { readFile: noFiles });
    expect((r.twin as any).site.roof).toEqual(RAIN);
  });

  test('without it and without roofs, the twin has none', async () => {
    const { house: h } = loadHouse(house('  grade: 0'));
    const r = await build(h, { readFile: noFiles });
    expect((r.twin as any).site.roof).toBeUndefined();
  });

  test('convert moves site.card.roof to site.rain', () => {
    const { text, notes } = convertHouse3dText(`house: Rain
site:
  card:
    lift: 4.5
    footprint: [0, 0, 6, 4]
    roof: {axis: x, ridge: 4.45, half: 4.9, eave: 3.2, slope: 0.78, low: 2.6}   # where rain stops
floors: []
`);
    expect(text).toContain('rain: {axis: x, ridge: 4.45');
    expect(text).not.toContain('card:');
    expect(notes.some((n) => n.includes('footprint'))).toBe(true);
    expect(notes.some((n) => n.includes('card.roof'))).toBe(false);
  });
});
