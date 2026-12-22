// The HA card's viewer colours its grass and lawn patterns like the editor does (#148): the same recolour
// (src/geom/grass-colour.ts), applied in the viewer's pattern loop, and the same result for a pale lawn.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { grassFor, recolorGrass } from '../src/geom/grass-colour.ts';
import { PATTERN_DEFS } from '../src/app/patterns.ts';

const core = await Bun.file(join(import.meta.dir, '../src/viewer/core.ts')).text();
const lum = (h: string) => { const n = parseInt(h.slice(1), 16); return (0.3 * (n >> 16 & 255) + 0.59 * (n >> 8 & 255) + 0.11 * (n & 255)) / 255; };

describe('viewer grass colour', () => {
  // the viewer's own copy of the Lawn drawing (core.ts FLOOR_PATTERNS)
  const viewerLawn = { draw: 'grass', metres: [12.0, 12.0], base: '#7ba35c', patches: ['104,144,76', '146,184,110'], specks: ['rgba(96,138,70,0.55)', 'rgba(170,204,128,0.45)', 'rgba(118,158,84,0.5)'], stripes: 8 };

  test('the viewer and the editor draw a pale lawn the same way', () => {
    const pick = (d: any) => ({ base: d.base, patches: d.patches, specks: d.specks });
    expect(pick(grassFor(viewerLawn, '#e6f2c4'))).toEqual(pick(grassFor(PATTERN_DEFS.lawn, '#e6f2c4')));
    expect(lum(grassFor(viewerLawn, '#e6f2c4').base!)).toBeGreaterThan(lum('#7ba35c') + 0.1);
  });

  test('a lawn in the library colour keeps the viewer pattern exactly', () => {
    expect(grassFor(viewerLawn, '#86ad62')).toBe(viewerLawn);
    expect(grassFor(viewerLawn, '#7ba35c')).toBe(viewerLawn);
  });

  test('recolouring a grass gives its base the target colour', () => {
    expect(recolorGrass(viewerLawn, '#e6f2c4').base!.toLowerCase()).toBe('#e6f2c4');
  });

  test('the core applies the grass recolour in its pattern loop, once, and only without a map', () => {
    expect(core).toContain("import { grassFor } from '../geom/grass-colour.ts';");
    expect(core).toMatch(/p\.draw === 'grass' && !o\.material\.map\) \{ const q = grassFor\(p, '#' \+ own\.getHexString\(\)\)/);
  });
});
