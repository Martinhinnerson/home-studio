// #379: the Foundation block's DOM-free part: fields per type, defaults, step rows and the summary.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { addStep, defaultOf, editStep, fieldsFor, removeStep, summaryOf } from '../src/app/foundation-logic.ts';
import { stageCommands } from '../src/app/commands.ts';
import { loadHouse } from '../src/core/index.ts';
import { analyseFoundation, FOUNDATION_TYPES } from '../src/geom/foundation.ts';

const file = new URL('../examples/hillside-house/house.yaml', import.meta.url);
const house = () => loadHouse(readFileSync(file, 'utf8'), { dir: new URL('.', file).pathname, lenient: true }).house;

describe('foundation block', () => {
  test('each type shows the fields it uses', () => {
    expect(FOUNDATION_TYPES.map((k) => [k, fieldsFor(k).join(' ')])).toEqual([
      ['slab', 'level slab wall'], ['stepped', 'level slab wall'], ['walkout', 'level sill slab wall'],
      ['piers', 'level spacing crawl'], ['raised', 'level spacing crawl wall']]);
  });
  test('every field shown changes a figure or the drawing', () => {
    // guards the table above against the analysis: a shown setting is one the type reads
    const h = house();
    for (const type of FOUNDATION_TYPES) for (const key of fieldsFor(type)) {
      if (key === 'wall' && type === 'slab') continue;   // only where a wall stands free
      h.foundation = { type };
      const a = JSON.stringify(analyseFoundation(h));
      h.foundation = { type, [key]: key === 'level' ? -1.2 : key === 'sill' ? 0.6 : key === 'spacing' ? 1 : key === 'crawl' ? 1.5 : 0.7 };
      expect([type, key, JSON.stringify(analyseFoundation(h)) !== a]).toEqual([type, key, true]);
    }
  });
  test('defaults are the analysis\'s own', () => {
    const h = house();
    h.foundation = undefined;
    expect(defaultOf('slab', h, null)).toBe(0.15);
    expect(defaultOf('level', h, null)).toBe(-2.7);
    h.foundation = { type: 'raised' };
    expect(defaultOf('spacing', h, null)).toBe(3);
    h.foundation = { type: 'walkout' };
    const r = analyseFoundation(h)!;
    expect(defaultOf('level', h, r)).toBe(r.floor.min);
  });
  test('step rows: add, edit, remove', () => {
    const one = addStep([], 'x', [0, 0, 12, 9]);
    expect(one).toEqual([{ at: 6, level: -0.5 }]);
    const two = addStep(one, 'x', [0, 0, 12, 9]);
    expect(two[1]).toEqual({ at: 9, level: -1 });
    expect(editStep(two, 0, 'level', 0.4)[0]).toEqual({ at: 6, level: 0.4 });
    expect(removeStep(two, 0)).toEqual([two[1]!]);
    expect(removeStep(one, 0)).toBeNull();
  });
  test('a step added or taken away leaves the other steps\' comments with them', () => {
    const text = `house: S\nfoundation:\n  type: stepped # kept\n  steps:\n    - {at: 2, level: -0.2} # first\n    - {at: 4, level: -0.4} # second\nfloors:\n  - {id: g, z: 0, walls: []}\n`;
    const set = (from: string, steps: unknown) => stageCommands(from, [{ op: 'foundation.set', steps } as any]).document.toString();
    const removed = set(text, [{ at: 4, level: -0.4 }]);
    expect(removed).toContain('{at: 4, level: -0.4} # second');
    expect(removed).not.toContain('# first');
    expect(removed).toContain('type: stepped # kept');
    const added = set(text, [{ at: 1, level: -0.1 }, { at: 2, level: -0.2 }, { at: 4, level: -0.4 }]);
    expect(added).toContain('{at: 2, level: -0.2} # first');
    expect(added).toContain('{at: 4, level: -0.4} # second');
  });
  test('summary figures and problems', () => {
    const h = house(), r = analyseFoundation(h)!;
    const s = summaryOf(r, 'Garden level', h.foundation);
    expect(s.figures[0]).toEqual(['Concrete', `${r.quantities.concrete.toFixed(2)} m³`]);
    expect(r.ground.min).toBeLessThan(r.ground.max);
    h.foundation = { type: 'stepped' };
    expect(summaryOf(analyseFoundation(h)!, 'Garden level', h.foundation).problems).toContain('No steps yet, so it behaves as a slab.');
  });
});
