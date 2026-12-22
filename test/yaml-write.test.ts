// How the house file is written: house.init keeps leading comments and always writes format: 1;
// site.set writes the site section in block style (its small lists stay on one line).
import { describe, expect, test } from 'bun:test';
import { parse } from 'yaml';
import { HouseDocument } from '../src/core/document.ts';
import { initHouse } from '../src/core/edit-ops.ts';
import { setSite } from '../src/core/ops/settings.ts';

describe('house.init writes the file', () => {
  test('keeps the leading comments of a comments-only file and writes format: 1', () => {
    const doc = HouseDocument.parse('# my house notes\n# second line\n');
    initHouse(doc, 'Cabin');
    const text = doc.toString();
    expect(text.startsWith('# my house notes\n# second line\n')).toBe(true);
    expect(parse(text)).toMatchObject({ format: 1, house: 'Cabin' });
    expect(text.indexOf('format: 1')).toBeLessThan(text.indexOf('house: Cabin'));
  });

  test('an empty file gets format: 1 and the name', () => {
    const doc = HouseDocument.parse('');
    initHouse(doc, 'Cabin');
    expect(doc.toString()).toBe('format: 1\nhouse: Cabin\n');
  });
});

describe('site.set writes block style', () => {
  test('a new site section is a block map, with its lists flow', () => {
    const doc = HouseDocument.parse('house: Test\nfloors:\n- id: ground\n  walls: []\n');
    setSite(doc, { plot: [-10, -10, 20, 20], grade: 0.5, latitude: 59.3 });
    const text = doc.toString();
    expect(text).toContain('site:\n  plot: [-10, -10, 20, 20]\n  grade: 0.5\n  latitude: 59.3\n');
    expect(text).not.toContain('site: {');
    expect(parse(text).site).toEqual({ plot: [-10, -10, 20, 20], grade: 0.5, latitude: 59.3 });
  });

  test('an existing site section keeps its comment and stays block', () => {
    const doc = HouseDocument.parse('# top\nhouse: Test\nfloors: []\nsite:\n  grade: 0 # g\n');
    setSite(doc, { plot: [-10, -10, 20, 20], grade: 0.5 });
    const text = doc.toString();
    expect(text).toContain('grade: 0.5 # g');
    expect(text).toContain('  plot: [-10, -10, 20, 20]\n');
    expect(text.startsWith('# top\n')).toBe(true);
  });
});
