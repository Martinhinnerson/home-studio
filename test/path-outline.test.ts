// #380: one outline for a path whose width varies, used by the footprint, picking, areas and the DXF; the figures of
// the Slope section; landings; and the width handles' edits. Fictional house.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { footprint } from '../src/geom/site-features.ts';
import { widthQuads, widthSides } from '../src/geom/path-outline.ts';
import { stripQuads, signedArea, areaMinus, fillet } from '../src/geom/site-shape.ts';
import { boundaryRegion } from '../src/geom/cut-fill.ts';
import { pathProfile } from '../src/geom/path-profile.ts';
import { sitePick } from '../src/app/site-pick.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';
import { drawingDxf } from '../src/export/dxf.ts';
import { addLanding, figures, newLanding, removeLanding, setLanding, widthFor, widthHandles, widthsAfter, writeWidth } from '../src/app/path-shape-logic.ts';

const yaml = (extra = '') => `house: T
site:
  plot: [-5, -12, 40, 12]
  features:
    - type: path
      id: p
      points: [[8, 0], [24, 0]]
      width: 1${extra}
floors:
  - id: ground
    z: 0
    walls: [{from: [0, 0], to: [4, 0], outer: true}, {from: [4, 0], to: [4, 4], outer: true}, {from: [4, 4], to: [0, 4], outer: true}, {from: [0, 4], to: [0, 0], outer: true}]
    rooms: [{key: r, name: R, rects: [[0, 0, 4, 4]]}]
`;
const WIDE = `
      widths:
        - {at: 0, width: 1}   # by the gate
        - {at: 16, width: 3}`;
const house = (extra = '') => loadHouse(yaml(extra), { lenient: true }).house;
const path = (extra = '') => house(extra).site.features![0];
const area = (polys: [number, number][][]) => areaMinus(polys, []).reduce((s, q) => s + Math.abs(signedArea(q)), 0);
const PATH = ['site', 'features', 0];

describe('the outline of a path whose width varies', () => {
  test('one width gives no outline of its own, and the footprint is the strip as before', () => {
    const f = path();
    expect(widthSides(f)).toBeNull();
    expect(widthQuads(f)).toBeNull();
    expect(footprint(f)).toEqual(stripQuads(fillet(f.points, f.radius, f.closed), 1, false));
  });
  test('the footprint and the areas follow the widths: 16 m from 1 to 3 m is 32 m²', () => {
    const h = house(WIDE), f = h.site.features![0];
    expect(area(footprint(f))).toBeCloseTo(32, 6);
    expect(area(boundaryRegion(h.site, 'feature:p'))).toBeCloseTo(32, 6);
    expect(area(footprint(path()))).toBeCloseTo(16, 6);
  });
  test('picking reaches the wide end and not beside the narrow one', () => {
    const h = house(WIDE);
    expect(sitePick(h, [23.5, 1.4], 0.05)).toBe('p');
    expect(sitePick(h, [8.5, 1.4], 0.05)).toBeNull();
    expect(sitePick(house(), [23.5, 1.4], 0.05)).toBeNull();
  });
  test('the plan drawing and the DXF reach the same edges', () => {
    const h = house(WIDE);
    expect(sitePlanSvg(h)).toContain('L24 1.5 L24 -1.5');
    const wide = drawingDxf(h, { floor: 'site' }).dxf, narrow = drawingDxf(house(), { floor: 'site' }).dxf;
    expect(wide).toContain('SITE-FEATURES');
    expect(wide).toContain('\n1.5\n');
    expect(narrow).not.toContain('\n1.5\n');
  });
});

describe('the Slope section\'s figures', () => {
  test('length, steepest slope and height difference', () => {
    const f = path('\n      profile: {stations: [{at: 0, z: 0}, {at: 4, z: 0}, {at: 8, z: 1}, {at: 16, z: 0.6}]}');
    const got = figures(pathProfile(f, undefined, 0.25));
    expect(got.length).toBeCloseTo(16, 9);
    expect(got.steepest).toBeCloseTo(25, 6);
    expect(got.difference).toBeCloseTo(1, 9);
  });
});

describe('landings', () => {
  const profile = '\n      profile: {stations: [{at: 0, z: 0}, {at: 16, z: 1}]}   # rises to the door';
  const doc = () => HouseDocument.parse(yaml(profile));
  const now = (d: HouseDocument) => d.house().site.features![0];
  test('added in free room, set, and removed; comments stay', () => {
    const d = doc(), l = newLanding(now(d));
    expect(l).toEqual({ at: 7.25, length: 1.5 });
    addLanding(d, PATH, now(d), l);
    expect(now(d).profile!.landings).toEqual([l]);
    setLanding(d, PATH, 0, 'z', 0.5);
    setLanding(d, PATH, 0, 'length', 2);
    expect(now(d).profile!.landings).toEqual([{ at: 7.25, length: 2, z: 0.5 }]);
    setLanding(d, PATH, 0, 'z', null);
    expect(now(d).profile!.landings).toEqual([{ at: 7.25, length: 2 }]);
    removeLanding(d, PATH, now(d), 0);
    expect(now(d).profile!.landings).toEqual([]);
    expect(d.toString()).toContain('# rises to the door');
    expect(d.toString()).not.toContain('landings');
  });
  test('the last landing that holds the profile takes the profile with it', () => {
    const d = HouseDocument.parse(yaml('\n      profile: {landings: [{at: 2, length: 1, z: 0.3}]}'));
    removeLanding(d, PATH, now(d), 0);
    expect(now(d).profile).toBeNull();
  });
});

describe('width handles', () => {
  test('two at each station, a + halfway between, one + on a path of one width', () => {
    expect(widthHandles(path()).map((h) => [h.k, h.s])).toEqual([[null, 8]]);
    const list = widthHandles(path(WIDE));
    expect(list.map((h) => [h.k, h.s, h.side])).toEqual([[0, 0, 1], [0, 0, -1], [1, 16, 1], [1, 16, -1], [null, 8, 1]]);
    expect(list[0].at).toEqual([8, 0.5]);
    expect(list[1].at).toEqual([8, -0.5]);
  });
  test('the width is twice the distance across, on the grid, never under 0.1 m', () => {
    const h = widthHandles(path(WIDE))[2];
    expect(widthFor(h, [30, 1.83], 0.1)).toBeCloseTo(3.7, 9);
    expect(widthFor(h, [24, 1.8317], 0)).toBeCloseTo(3.663, 9);
    expect(widthFor(h, [24, -3], 0.1)).toBe(0.1);
  });
  test('a station is set in place, with its comment kept', () => {
    const d = HouseDocument.parse(yaml(WIDE)), f = d.house().site.features![0];
    writeWidth(d, PATH, f, { k: 0, s: 0 }, 1.4);
    expect(d.house().site.features![0].widths).toEqual([{ at: 0, width: 1.4 }, { at: 16, width: 3 }]);
    expect(d.toString()).toContain('# by the gate');
  });
  test('an added station keeps the outline until it is dragged', () => {
    const f = path(WIDE);
    expect(widthsAfter(f, { k: null, s: 8 }, null)).toEqual({ widths: [{ at: 0, width: 1 }, { at: 8, width: 2 }, { at: 16, width: 3 }], k: 1, value: 2 });
    const d = HouseDocument.parse(yaml());
    writeWidth(d, PATH, d.house().site.features![0], { k: null, s: 8 }, 2.5);
    expect(d.house().site.features![0].widths).toEqual([{ at: 0, width: 1 }, { at: 8, width: 2.5 }, { at: 16, width: 1 }]);
  });
});
