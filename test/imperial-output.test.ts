// Feet and inches beyond the editor (#496): schedules, terrain profiles, foundation quantities, drawing dimensions,
// architects' scales and the scale bar. Metres stay as they were (the other tests pin them).
import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { loadHouse } from '../src/core/index.ts';
import { setDisplayUnits, showVolume } from '../src/core/display-units.ts';
import { schedules } from '../src/core/schedules.ts';
import { terrainProfile } from '../src/geom/terrain-profile.ts';
import { profileSvg } from '../src/export/terrain-profile-svg.ts';
import { analyseFoundation, compareFoundations } from '../src/geom/foundation.ts';
import { drawingSvg, lengthText, parseScale, scaleBarSpec, scaleLabel } from '../src/export/drawing.ts';

afterEach(() => setDisplayUnits('m'));

const HOUSE = `house: Test
floors:
  - id: main
    name: Ground
    z: 0
    height: 2.5
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0], outer: true, openings: [{id: door1, type: door, offset: 1, width: 1}]}
      - {id: w-e, from: [6, 0], to: [6, 4], outer: true}
      - {id: w-n, from: [6, 4], to: [0, 4], outer: true}
      - {id: w-w, from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: a, name: Hall, rects: [[0, 0, 6, 4]], floor: wood_floor}
`;
const h = () => loadHouse(HOUSE, { lenient: true });

describe('schedules', () => {
  test('columns are headed with the unit and hold feet and inches or square feet', () => {
    const l = h();
    const metric = schedules(l.document.raw(), l.house)[0];
    expect(metric.columns.map((c) => c.label)).toContain('Area m²');
    expect(metric.rows[0][2].v).toBe(21.09);            // inside the 0.3 m walls (#712): 5.7 x 3.7
    setDisplayUnits('ft-in');
    const [rooms, , openings] = schedules(l.document.raw(), l.house);
    expect(rooms.columns.map((c) => c.label)).toEqual(['Floor', 'Room', 'Area ft²', 'Perimeter', 'Ceiling', 'Floor finish', 'Wall finishes']);
    expect(rooms.rows[0][2].v).toBe(227);              // 21.09 m² in ft²
    expect(rooms.rows[0][3].v).toBe(`61' 8 3/16"`);   // 2 x (5.7 + 3.7) = 18.8 m
    expect(rooms.rows[0][4].v).toBe(`8' 2 7/16"`);     // 2.5 m
    expect(openings.columns[4].label).toBe('Width × height');
    expect(String(openings.rows[0][4].v).startsWith(`3' 3 3/8" × `)).toBe(true);
  });
});

describe('terrain profile', () => {
  test('heights and distances in feet and inches', () => {
    const TEXT = readFileSync(new URL('fixtures/terrain/profile.yaml', import.meta.url), 'utf8');
    const p = terrainProfile(loadHouse(TEXT, { lenient: true }).house, [[0, 0], [40, 0]], { step: 0.5 });
    const metric = profileSvg(p);
    expect(metric).toContain('40 m');
    setDisplayUnits('ft-in');
    const svg = profileSvg(p);
    expect(svg).toMatch(/131' 2 13\/16"/);              // 40 m, in the heading
    expect(svg).toMatch(/>\+\d+'[^<]*<\/text>/);       // a height on the left axis
    expect(svg).not.toContain('>40 m<');
  });
});

describe('foundation quantities', () => {
  test('concrete in cubic yards, areas in square feet', () => {
    const TEXT = readFileSync(new URL('fixtures/terrain/hillside-walkout.yaml', import.meta.url), 'utf8');
    const l = loadHouse(TEXT);
    expect(showVolume(17.08)).toBe('17.08 m³');
    setDisplayUnits('ft-in');
    expect(showVolume(17.08)).toBe('22.34 yd³');
    expect(showVolume(0.5)).toBe('17.7 ft³');
    const c = compareFoundations(l.house, ['slab', 'piers'])!;
    expect(c.table).toMatch(/concrete\s+\d+\.\d+ yd³/);
    expect(c.table).toMatch(/hole\s+\d+ ft²/);
    expect(c.table).not.toContain('m³');
    expect(analyseFoundation(l.house)!.warnings.join(' ')).not.toMatch(/ m[ :]/);
  });
});

describe('drawings', () => {
  test('dimension text is 12\'-6 1/2", the scale bar counts feet, architects\' scales are options', () => {
    expect(lengthText(3.81, 'ft-in')).toBe(`12'-6"`);
    expect(lengthText(3.8227, 'ft-in')).toBe(`12'-6 1/2"`);
    expect(lengthText(3.6576, 'ft-in')).toBe(`12'-0"`);
    expect(parseScale(`1/4" = 1'-0"`)).toBe(48);
    expect(parseScale('1/8"=1\'')).toBe(96);
    expect(parseScale('1:50')).toBe(50);
    expect(parseScale('1:77')).toBeNull();
    expect(scaleLabel(48)).toBe(`1/4" = 1'-0"`);
    expect(scaleLabel(50)).toBe('1:50');
    expect(scaleBarSpec(50, 'mm')).toEqual({ unit: 1, n: 3, seg: 20, suffix: 'm' });
    const feet = scaleBarSpec(48, 'ft-in');
    expect(feet.suffix).toBe('ft');
    expect(feet.seg).toBeCloseTo(2 * 304.8 / 48, 6);
    const svg = drawingSvg(h().house, { floor: 'main', units: 'ft-in', scale: 48, layers: ['rooms', 'walls', 'dims', 'scalebar'] }).svg;
    expect(svg).toContain(`data-scale="48"`);
    expect(svg).toContain(`Scale 1/4&quot; = 1'-0&quot;`);
    expect(svg).toMatch(/data-scalebar="2"/);
    expect(svg).toMatch(/>ft</);
    expect(svg).toContain(`18'-8 7/16&quot;`);        // the room's 5.7 m width inside the walls
  });
});
