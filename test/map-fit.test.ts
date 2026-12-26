// #742: laying the house's outline on a building outline of a map (src/core/map-fit.ts). Everything is made up.
import { describe, expect, test } from 'bun:test';
import { fitOutline, placed, sameShape, sizeOf, type Pose } from '../src/core/map-fit.ts';
import { latLonToModel, modelToLatLon, type SiteGeo } from '../src/core/geo.ts';
import type { P2 } from '../src/core/spec.ts';

const rect = (w: number, d: number, x = 0, y = 0): P2[] => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
const L: P2[] = [[0, 0], [12, 0], [12, 6], [8, 6], [8, 9], [0, 9]];
const bay: P2[] = [[0, 0], [4, 0], [4, -1], [7, -1], [7, 0], [11, 0], [11, 8], [0, 8]];
const put = (ring: P2[], pose: Pose, anchor: P2 = [0, 0]) => ring.map((p) => placed(p, pose, anchor));
const POSE: Pose = { north: 37, at: [20, -14] };
const off = (a: number, b: number) => Math.abs(((a - b) % 360 + 540) % 360 - 180);
/** The same noise every time. */
const noisy = (ring: P2[], by: number): P2[] => ring.map((p, i) => [p[0] + by * Math.sin(i * 12.9 + 1), p[1] + by * Math.sin(i * 78.2 + 2)]);
/** How far the house stands from where it should, at its worst corner. */
const corners = (ring: P2[], got: Pose, want: P2[]) => Math.max(...put(ring, got).map((p) => Math.min(...want.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))));

describe('fitting outlines', () => {
  test('an exact match is found, two ways for a rectangle', () => {
    const want = put(rect(11, 8), POSE);
    const fit = fitOutline(rect(11, 8), want)!;
    expect(fit.verdict).toBe('good');
    expect(fit.tied).toBe(2);
    expect(fit.directions[0]!.max).toBeLessThan(0.05);
    expect(fit.directions.slice(0, 2).map((d) => Math.round(Math.min(off(d.north, 37), off(d.north, 217))))).toEqual([0, 0]);
    expect(corners(rect(11, 8), fit.directions[0]!, want)).toBeLessThan(0.05);
    expect(fit.directions.length).toBeGreaterThanOrEqual(4);       // Turn steps through the quarter turns too
  });
  test('a traced, noisy outline with extra points', () => {
    const traced = noisy([[0, 0], [5.4, 0], [11, 0], [11, 8], [5, 8], [0, 8]], 0.25);
    const fit = fitOutline(rect(11, 8), put(traced, POSE))!;
    expect(fit.verdict).toBe('good');
    expect(fit.directions[0]!.max).toBeLessThan(0.6);
    expect(Math.min(off(fit.directions[0]!.north, 37), off(fit.directions[0]!.north, 217))).toBeLessThan(2);
  });
  test('the direction the house had is taken first among equal ones', () => {
    expect(off(fitOutline(rect(11, 8), put(rect(11, 8), POSE), { prefer: 30 })!.directions[0]!.north, 37)).toBeLessThan(1);
    expect(off(fitOutline(rect(11, 8), put(rect(11, 8), POSE), { prefer: 200 })!.directions[0]!.north, 217)).toBeLessThan(1);
  });
  test('an L-shape fits one way only', () => {
    const fit = fitOutline(L, put(L, POSE))!;
    expect(fit.tied).toBe(1);
    expect(off(fit.directions[0]!.north, 37)).toBeLessThan(0.5);
    expect(fit.verdict).toBe('good');
  });
  test('a near-square fits four ways', () => {
    const fit = fitOutline(rect(9, 9.1), put(rect(9, 9.1), POSE))!;
    expect(fit.tied).toBe(4);
    expect(new Set(fit.directions.slice(0, 4).map((d) => Math.round(((d.north - 37) % 360 + 360) % 360 / 90) % 4)).size).toBe(4);
  });
  test('a bay the map lacks: the walls that match stay put and the bay is told', () => {
    const want = put(rect(11, 8), POSE);
    const fit = fitOutline(bay, want)!;
    const best = fit.directions[0]!;
    expect(best.max).toBeGreaterThan(0.7);
    expect(best.max).toBeLessThan(1.3);
    expect(Math.min(off(best.north, 37), off(best.north, 217))).toBeLessThan(2);
    expect(fit.verdict).not.toBe('other');
    expect(corners(rect(11, 8), best, want)).toBeLessThan(0.45);
  });
  test('a mirrored outline is not a good fit', () => {
    const mirrored = L.map(([x, y]) => [-x, y] as P2);
    const fit = fitOutline(L, put(mirrored, POSE))!;
    expect(fit.verdict).toBe('other');
    expect(fit.directions[0]!.max).toBeGreaterThan(1.5);
  });
  test('a neighbour of about the same size is called similar, another shape other', () => {
    expect(fitOutline(rect(11, 8), put(rect(12, 8.6), POSE))!.verdict).toBe('similar');
    const other = fitOutline(rect(11, 8), put(rect(14, 9), POSE))!;
    expect(other.verdict).toBe('other');
    expect(other.building.map((v) => Math.round(v))).toEqual([14, 9]);
    expect(other.house.map((v) => Math.round(v))).toEqual([11, 8]);
  });
  test('the other buildings of the plot settle equal directions', () => {
    const garage = rect(4, 6, 15, 1), around = [put(garage, POSE)];
    const fit = fitOutline(rect(11, 8), put(rect(11, 8), POSE), { others: [garage], around, prefer: 217 })!;
    expect(off(fit.directions[0]!.north, 37)).toBeLessThan(0.5);
    expect([fit.byOthers, fit.tied, fit.directions[0]!.others]).toEqual([true, 1, 1]);
  });
  test('an anchor away from the origin keeps its place', () => {
    const anchor: P2 = [11, 8];
    const fit = fitOutline(rect(11, 8), put(rect(11, 8), POSE, anchor), { anchor, prefer: 37 })!;
    const best = fit.directions[0]!;
    expect(Math.hypot(best.at[0] - 20, best.at[1] + 14)).toBeLessThan(0.05);
    const none = fitOutline(rect(11, 8), put(rect(11, 8), POSE, anchor), { prefer: 37 })!.directions[0]!;
    expect(Math.hypot(...[0, 1].map((i) => put([[11, 8]], none)[0]![i]! - 20 * (1 - i) - -14 * i) as P2)).toBeLessThan(0.05);
  });
  test('at a high latitude the outline read from latitudes and longitudes fits as anywhere', () => {
    const g: SiteGeo = { lat: 78.2232, lon: 15.6267, north: 63, anchor: [0, 0] };
    const ring = L.map((p) => modelToLatLon(g, p));
    const at: SiteGeo = { lat: g.lat, lon: g.lon, north: 0, anchor: [0, 0] };
    const fit = fitOutline(L, ring.map(([lat, lon]) => latLonToModel(at, lat, lon)))!;
    expect(off(fit.directions[0]!.north, 63)).toBeLessThan(0.2);
    expect(fit.directions[0]!.max).toBeLessThan(0.05);
  });
  test('two right-angled outlines are only laid square to each other, though turned a little it would lie closer', () => {
    const fit = fitOutline(L, put(rect(14, 10.2), POSE))!;
    for (const d of fit.directions) expect(Math.min(...[0, 90, 180, 270].map((q) => off(d.north, 37 + q)))).toBeLessThan(0.05);
  });
  test('a house without right angles takes the free angle', () => {
    const many: P2[] = [[0, 0], [7, -1.5], [11, 3], [9, 8], [3, 9.5], [-2, 5]];
    const fit = fitOutline(many, put(many, POSE))!;
    expect(off(fit.directions[0]!.north, 37)).toBeLessThan(0.3);
    expect(fit.directions[0]!.max).toBeLessThan(0.05);
    const round: P2[] = Array.from({ length: 16 }, (_, i) => [5 * Math.cos(i * Math.PI / 8), 4 * Math.sin(i * Math.PI / 8)]);
    expect(fitOutline(round, put(round, POSE))!.directions[0]!.max).toBeLessThan(0.1);
  });
  test('buildings of the same shape are counted; no outline gives nothing', () => {
    const around = [put(rect(11, 8), POSE), put(rect(11, 8), { north: 37, at: [60, -14] }), put(rect(20, 8), { north: 0, at: [90, 0] })];
    expect(sameShape(around[0]!, around)).toBe(1);
    expect(fitOutline([[0, 0], [1, 0]], around[0]!)).toBeNull();
    expect(sizeOf(put(rect(11, 8), POSE)).map((v) => Math.round(v * 10) / 10)).toEqual([11, 8]);
  });
});
