// Parcel layer of the drawings (#384): real footprints, eaves, layer on/off, violations drawn.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { drawingSet } from '../src/export/drawing-set.ts';
import { overrideLayers } from '../src/export/presets.ts';
import { encroachments, houseFootprints, rectsOutline, setbackReport } from '../src/geom/setbacks.ts';

const wall = (a: number[], b: number[]) => `{from: [${a}], to: [${b}], outer: true}`;
const ring = (pts: number[][]) => `[${pts.map((p, i) => wall(p, pts[(i + 1) % pts.length])).join(', ')}]`;
// an L-shaped house: 10 x 4 with a 4 x 6 wing on the north-west, notch at the north-east corner
const L = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];
const house = (opts: { parcel: string; roof?: string; poly?: number[][] }) => `house: T
site:
  plot: [-5, -5, 30, 30]
  parcel: ${opts.parcel}
${opts.roof ? `  roofs: [${opts.roof}]\n` : ''}floors:
  - id: ground
    z: 0
    walls: ${ring(opts.poly ?? L)}
    rooms: [{key: r, name: R, rects: [[0, 0, 10, 4], [0, 4, 4, 10]]}]
`;
const load = (y: string) => loadHouse(y, { lenient: true }).house;
const SQUARE = '{outline: [[-6, -6], [20, -6], [20, 20], [-6, 20]], setbacks: {default: 3}}';
// the square without its north-east corner (x > 6, y > 6): the house's own notch lies there
const NOTCHED = '{outline: [[-6, -6], [20, -6], [20, 6], [6, 6], [6, 20], [-6, 20]], setbacks: {default: 1}}';

describe('real footprint', () => {
  test('rectsOutline gives the L, with holes filled', () => {
    expect(rectsOutline([[0, 0, 10, 4], [0, 4, 4, 10]])!.length).toBe(6);
    expect(rectsOutline([[0, 0, 10, 1], [0, 9, 10, 10], [0, 1, 1, 9], [9, 1, 10, 9]])!.length).toBe(4);
  });
  test('an L house is its outline, not its bounding box', () => {
    const [fp] = houseFootprints(load(house({ parcel: SQUARE })));
    expect(fp.poly!.length).toBe(6);
    expect(fp.rect).toEqual([-0.15, -0.15, 10.15, 10.15]);
  });
  test('the bbox falsely lies outside a notched plot; the real L is clear', () => {
    const h = load(house({ parcel: NOTCHED }));
    const real = encroachments(h.site.parcel!, houseFootprints(h))[0];
    const [fp] = houseFootprints(h), box = encroachments(h.site.parcel!, [{ building: null, rect: fp.rect }])[0];
    expect(real.status).toBe('ok');
    expect(real.minDistance).toBeCloseTo(1.85, 3);
    expect(box.status).toBe('outside');
  });
});

describe('eaves', () => {
  const roof = '{name: r, type: gable, pitch: 30, overhang: 0.6, material: m}';
  // east edge at x = 14: the L's east end is 4 m away, a 3 m setback is fine; 0.6 m eaves (0.6 verge) keep it: 3.4 m
  const near = (eaves: boolean) => `{outline: [[-6, -6], [13.5, -6], [13.5, 20], [-6, 20]], setbacks: {default: 3, edges: {}${eaves ? ', count_eaves: true' : ''}}}`;
  test('count_eaves moves the footprint outward and changes the result', () => {
    const off = setbackReport(load(house({ parcel: near(false), roof })))!, on = setbackReport(load(house({ parcel: near(true), roof })))!;
    expect(off.buildings[0].status).toBe('ok');
    expect(on.buildings[0].status).toBe('setback');
    expect(on.buildings[0].edges[1].distance).toBeCloseTo(3.35 - 0.6, 3);
    expect(on.buildings[0].poly.length).toBe(6);              // still an L
  });
  test('rejects a non-boolean', () => {
    expect(() => load(house({ parcel: '{outline: [[0,0],[9,0],[9,9]], setbacks: {default: 1, count_eaves: yes please}}' }))).toThrow('count_eaves');
  });
});

describe('the parcel layer', () => {
  const clear = load(house({ parcel: SQUARE }));
  const tight = load(house({ parcel: '{outline: [[-2, -6], [20, -6], [20, 20], [-2, 20]], setbacks: {default: 3}}' }));
  test('on by default for the site page, off for a floor plan', () => {
    expect(drawingSvg(clear, { floor: 'site' }).svg).toContain('data-layer="parcel"');
    expect(drawingSvg(clear, { floor: 'ground' }).svg).not.toContain('data-layer="parcel"');
    expect(drawingSvg(clear, { floor: 'ground', layers: overrideLayers(['rooms', 'walls'], '+parcel') }).svg).toContain('data-parcel-outline');
  });
  test('off with -parcel; outline and guide with labelled distance', () => {
    expect(drawingSvg(clear, { floor: 'site', layers: ['rooms', 'walls'] }).svg).not.toContain('data-parcel');
    const svg = drawingSvg(clear, { floor: 'site' }).svg;
    expect(svg).toContain('data-parcel-outline');
    expect(svg).toContain('data-parcel-guide');
    expect(svg).toMatch(/data-parcel-setback="0"[^>]*>3000</);
    expect(svg).not.toContain('data-parcel-violation');
  });
  test('a violation is drawn in red with the shortfall', () => {
    const svg = drawingSvg(tight, { floor: 'site' }).svg;
    expect(svg).toContain('data-parcel-violation');
    expect(svg).toContain('data-parcel-corner');
    expect(svg).toMatch(/data-parcel-short="">-1150</);       // the west face (x = -0.15) is 1.85 m from x = -2, 3 m needed: 1.15 m short
  });
  test('the drawing set\'s site page has it, floors do not', () => {
    const set = drawingSet(clear, { site: true, paper: 'A3' });
    expect(set.svgs.map((s) => s.includes('data-layer="parcel"'))).toEqual([false, true]);
  });
  test('no parcel, no layer', () => {
    const none = load(house({ parcel: SQUARE }).replace(/  parcel:.*\n/, ''));
    expect(drawingSvg(none, { floor: 'site' }).svg).not.toContain('data-parcel');
  });
});
