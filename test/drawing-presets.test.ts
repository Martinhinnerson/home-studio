// Drawing presets (B5, #228): the same preset gives the same SVG; two presets differ only in their layer
// groups; layer overrides are local to the export; the drawing set takes a preset for its floor pages.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { drawingSet } from '../src/export/drawing-set.ts';
import { PRESETS, PRESET_NAMES, overrideLayers, presetOptions } from '../src/export/presets.ts';

const text = readFileSync(join(import.meta.dir, 'fixtures/electrical/house.yaml'), 'utf8');
const house = () => loadHouse(text, { lenient: true }).house;
const draw = (preset: string, layers?: string) => drawingSvg(house(), { ...presetOptions(preset, layers), scale: 50, date: '2026-12-24' }).svg;
const groups = (svg: string) => new Set([...svg.matchAll(/data-layer="([a-z]+)"/g)].map((m) => m[1]));

test('the same preset twice is the same SVG', () => {
  for (const p of PRESET_NAMES) expect(draw(p)).toBe(draw(p));
});

test('each preset draws exactly its layers, and says which preset it is', () => {
  for (const p of PRESET_NAMES) {
    const svg = draw(p), want = new Set<string>(PRESETS[p].layers.filter((l) => l !== 'grid'));
    if (PRESETS[p].electrical) want.add('electrical');
    expect(groups(svg)).toEqual(want);
    expect(svg).toContain(`data-preset="${p}"`);
  }
  expect(groups(draw('furnished')).has('dims')).toBe(false);
  expect(groups(draw('technical')).has('furniture')).toBe(false);
  expect(groups(draw('presentation'))).toEqual(new Set(['rooms', 'walls', 'furniture', 'labels', 'areas', 'north', 'scalebar']));
});

test('two presets differ only in the layer groups each leaves out, and their look', () => {
  const body = (svg: string, keep: Set<string>) => svg.replace(/ data-preset="[a-z]+"/, '')
    .split('\n').filter((l) => { const m = l.match(/data-layer="([a-z]+)"/); return !m || keep.has(m[1]); }).join('\n');
  // the same layer set reached from two presets draws the same sheet: only the layers differ between presets
  const a = draw('furnished', '+dims,+openings,+areas,-furniture'), b = draw('drawing', '-furniture');
  expect(body(a, groups(a))).toBe(body(b, groups(b)));
  // presentation: soft room fills, faded furniture and lighter walls; technical: white rooms, heavier lines
  expect(draw('presentation')).toMatch(/data-layer="furniture" opacity="0\.55"/);
  expect(draw('technical')).toMatch(/data-layer="rooms"><g transform="scale\(1 -1\)"><path data-room-index="0" d="[^"]*" fill="#ffffff"/);
});

test('layer overrides: + and - on the preset, a plain list is exact, an unknown layer is refused', () => {
  expect(overrideLayers(PRESETS.furnished.layers, '+dims,-furniture')).toEqual(['rooms', 'walls', 'labels', 'dims', 'north', 'scalebar']);
  expect(overrideLayers(PRESETS.furnished.layers, 'walls,rooms')).toEqual(['rooms', 'walls']);
  expect(() => overrideLayers([], '+dimz')).toThrow(/unknown \+dimz/);
  expect(() => presetOptions('glossy')).toThrow(/Preset 'glossy'/);
  const h = house(), before = JSON.stringify(h);
  drawingSvg(h, { ...presetOptions('technical', '-dims'), scale: 50 });
  expect(JSON.stringify(h)).toBe(before);        // nothing written to the house
});

test('the drawing set takes a preset for its floor pages; electrical pages keep theirs', () => {
  const set = drawingSet(house(), { preset: 'furnished', layers: '+areas', date: '2026-12-24' });
  const floor = set.svgs[set.pages.findIndex((p) => p.kind === 'floor')], elec = set.svgs[set.pages.findIndex((p) => p.kind === 'electrical')];
  expect(groups(floor)).toEqual(new Set(['rooms', 'walls', 'furniture', 'labels', 'areas', 'north', 'scalebar']));
  expect(elec).toContain('data-preset="electrical"');
});
