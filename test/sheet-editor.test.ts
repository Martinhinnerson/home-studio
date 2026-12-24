// #444: the DOM-free part of the sheet layout and preset picker, and the sheet.* edit ops.
import { describe, expect, test } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { layerSpec, presetLayers, presetSummary } from '../src/app/drawing-choices.ts';
import { freeSpot, pageOf, plainProblem, viewName, wallChoices } from '../src/app/sheet-model.ts';
import { HouseDocument } from '../src/core/document.ts';
import { overrideLayers, PRESETS } from '../src/export/presets.ts';
import { composeSheet } from '../src/export/sheets.ts';

const HOUSE = `house: Sheets   # keep me
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 8, 6]]}
    furniture:
      - {type: sofa, at: [4, 5.4], name: Sofa}
sections:
  - {id: a, name: A, from: [-1, 3], to: [9, 3]}
`;
const run = (text: string, ...ops: object[]) => stageCommands(text, ops as never).document.toString();
const sheets = (text: string) => HouseDocument.parse(text).house({ dir: '.' }).sheets ?? [];

describe('sheet ops', () => {
  test('add, change, views, delete; comments stay', () => {
    let text = run(HOUSE, { op: 'sheet.add', title: 'Plans' });
    expect(sheets(text)[0]).toMatchObject({ id: 'sheet-1', number: '1', title: 'Plans', size: 'A3', views: [] });
    text = run(text, { op: 'sheet.view.add', sheet: 'sheet-1', view: 'plan', floor: 'ground', scale: 100, at: [20, 20] },
      { op: 'sheet.view.add', sheet: 'sheet-1', view: 'section', section: 'a', scale: 50 });
    text = run(text, { op: 'sheet.set', id: 'sheet-1', size: 'A2', orientation: 'portrait', title: null },
      { op: 'sheet.view.set', sheet: 'sheet-1', index: 0, scale: 50, preset: 'technical', title: 'Downstairs' });
    expect(sheets(text)[0]).toMatchObject({ size: 'A2', orientation: 'portrait', views: [{ scale: 50, preset: 'technical', title: 'Downstairs' }, { view: 'section' }] });
    expect(sheets(text)[0]!.title).toBeUndefined();
    text = run(text, { op: 'sheet.view.delete', sheet: 'sheet-1', index: 0 });
    expect(sheets(text)[0]!.views.map((v) => v.view)).toEqual(['section']);
    text = run(text, { op: 'sheet.view.delete', sheet: 'sheet-1', index: 0 });
    expect(sheets(text)[0]!.views).toEqual([]);
    text = run(text, { op: 'sheet.delete', id: 'sheet-1' });
    expect(sheets(text)).toEqual([]);
    expect(text).toContain('# keep me');
  });

  test('refuses what is not there', () => {
    const text = run(HOUSE, { op: 'sheet.add', id: 's' });
    expect(() => run(text, { op: 'sheet.add', id: 's' })).toThrow(/already/);
    expect(() => run(text, { op: 'sheet.view.add', sheet: 's', view: 'section', section: 'zz', scale: 50 })).toThrow(/section/);
    expect(() => run(text, { op: 'sheet.view.add', sheet: 's', view: 'plan', floor: 'attic', scale: 50 })).toThrow(/floor/);
    expect(() => run(text, { op: 'sheet.view.add', sheet: 's', view: 'plan', scale: 70 })).toThrow(/1:50/);
    expect(() => run(text, { op: 'sheet.view.set', sheet: 's', index: 0, scale: 50 })).toThrow(/no views/);
    expect(() => run(text, { op: 'sheet.set', id: 's', size: 'B5' })).toThrow(/size/);
  });

  test('a sheet written without an id keeps its name when its number changes', () => {
    const text = run(`${HOUSE}sheets:\n  - {number: A1, views: []}   # hand written\n`, { op: 'sheet.set', id: 'A1', number: 'B2' });
    expect(sheets(text)[0]).toMatchObject({ id: 'A1', number: 'B2' });
    expect(text).toContain('# hand written');
  });
});

describe('sheet model', () => {
  const doc = HouseDocument.parse(HOUSE), house = doc.house({ dir: '.' });

  test('pages and free places', () => {
    expect(pageOf({ size: 'A1', orientation: 'portrait' })).toMatchObject({ w: 594, h: 841 });
    expect(freeSpot([0, 0, 100, 100], [], 40, 40)).toEqual([0, 0]);
    expect(freeSpot([0, 0, 100, 100], [[0, 0, 40, 40]], 40, 40)).toEqual([50, 0]);
    expect(freeSpot([0, 0, 100, 100], [[0, 0, 90, 40]], 40, 40)).toEqual([0, 50]);
    expect(freeSpot([0, 0, 100, 100], [[0, 0, 100, 100]], 40, 40)).toBeNull();
  });

  test('walls and views are named by where and what they are', () => {
    const walls = wallChoices(house, doc.raw());
    expect(walls.map((w) => w.label)).toContain('Ground floor · Kitchen · Top wall, 8.0 m');
    expect(viewName(house, { view: 'section', section: 'a', scale: 50, src: '' })).toBe('Section A');
    expect(viewName(house, { view: 'plan', floor: 'site', scale: 50, src: '' })).toBe('Site plan');
    expect(viewName(house, { view: 'plan', scale: 50, src: '' })).toBe('Ground floor');
  });

  test('a view that does not fit is said plainly, without ids', () => {
    const c = composeSheet(house, doc.raw(), { id: 's', number: '1', size: 'A4', orientation: 'portrait', src: '',
      views: [{ view: 'plan', scale: 50, src: 'sheets[0].views[0]' }, { view: 'plan', scale: 200, at: [20, 20], src: 'sheets[0].views[1]' }] });
    const said = c.problems.map((p) => plainProblem(p, () => 'Ground floor'));
    expect(said[0]).toMatch(/^View 1 \(Ground floor\) does not fit at 1:50: it needs \d+ × \d+ mm and the sheet has room for \d+ × \d+ mm\./);
    expect(said).toContain('View 2 (Ground floor) overlaps view 1.');
    expect(said.join()).not.toContain('sheets[');
    expect(plainProblem("sheet 1 view 2 (x): no section 'a'; sections: none", () => '')).toBe('View 2 cannot be drawn: its section line has been removed.');
  });
});

describe('preset choices', () => {
  test('ticks against a preset are kept as what differs', () => {
    expect(layerSpec('technical', presetLayers('technical'))).toBeUndefined();
    const chosen = [...presetLayers('technical').filter((l) => l !== 'dims'), 'furniture' as const];
    const spec = layerSpec('technical', chosen)!;
    expect(spec).toBe('+furniture,-dims');
    expect(overrideLayers(PRESETS.technical.layers, spec).sort()).toEqual(chosen.sort());
    expect(layerSpec('drawing', presetLayers('drawing').filter((l) => l !== 'north'), ['north'])).toBeUndefined();
    expect(presetSummary('technical', presetLayers('technical'))).not.toContain('changed');
    expect(presetSummary('technical', chosen)).toContain('changed');
  });
});
