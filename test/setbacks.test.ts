// Parcel outline and setbacks (#253, F8): format, the guide polygon, encroachment distances, query and health.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { healthReport } from '../src/core/health.ts';
import { encroachments, outlineProblem, setbackGuide, setbackReport, signedArea } from '../src/geom/setbacks.ts';
import { spatialQuery } from '../src/cli/spatial-query.ts';
import type { Parcel } from '../src/core/spec.ts';

const L: [number, number][] = [[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]];   // concave L; edge 0 is the south side
const wall = (a: number[], b: number[]) => `{from: [${a}], to: [${b}], outer: true}`;
const box = (x0: number, y0: number, x1: number, y1: number) => `[${wall([x0, y0], [x1, y0])}, ${wall([x1, y0], [x1, y1])}, ${wall([x1, y1], [x0, y1])}, ${wall([x0, y1], [x0, y0])}]`;
const house = (parcel: string, main: [number, number, number, number], garage?: [number, number, number, number]) => `house: T
site:
  plot: [-5, -5, 25, 25]
${parcel}
floors:
  - id: ground
    z: 0
    walls: ${box(...main)}
    rooms: [{key: r, name: R, rects: [[${main}]]}]
${garage ? `  - id: g
    z: 0
    building: garage
    walls: ${box(...garage)}
    rooms: [{key: gr, name: G, rects: [[${garage}]]}]
` : ''}`;
const PARCEL = `  parcel:
    outline: ${JSON.stringify(L)}
    setbacks: {default: 2, edges: {0: 6}}`;
const load = (y: string) => loadHouse(y, { lenient: true }).house;
const fails = (parcel: string) => { try { load(house(parcel, [5, 5, 8, 8])); } catch (e) { return (e as Error).message; } return 'no error'; };

describe('site.parcel format', () => {
  test('reads outline and setbacks (number shorthand, default and per-edge)', () => {
    const p = load(house(PARCEL, [5, 5, 8, 8])).site.parcel!;
    expect(p.outline).toEqual(L);
    expect(p.setbacks).toEqual({ default: 2, edges: { 0: 6 } });
    expect(load(house('  parcel: {outline: [[0,0],[9,0],[9,9],[0,9]], setbacks: 3}', [1, 1, 2, 2])).site.parcel!.setbacks).toEqual({ default: 3, edges: {} });
  });
  test('rejects too few points, a crossing outline, bad distances and edges', () => {
    expect(fails('  parcel: {outline: [[0,0],[5,0]]}')).toContain('at least 3 points');
    expect(fails('  parcel: {outline: [[0,0],[10,10],[10,0],[0,10]]}')).toContain('crosses itself');
    expect(fails('  parcel: {outline: [[0,0],[9,0],[9,9]], setbacks: -1}')).toContain('0 m or more');
    expect(fails('  parcel: {outline: [[0,0],[9,0],[9,9]], setbacks: {edges: {7: 2}}}')).toContain('edge number');
    expect(outlineProblem([[0, 0], [1, 0], [2, 0]])).toContain('no area');
  });
  test('round-trips in the YAML document', () => {
    const l = loadHouse(house(PARCEL, [5, 5, 8, 8]), { lenient: true });
    expect(l.document.toString()).toContain('setbacks: {default: 2, edges: {0: 6}}');
  });
});

describe('setback guide', () => {
  test('concave L with a per-edge override', () => {
    const parcel: Parcel = { outline: L, setbacks: { default: 2, edges: { 0: 3 } } };
    expect(setbackGuide(parcel)).toEqual([[2, 3], [18, 3], [18, 8], [8, 8], [8, 18], [2, 18]]);
  });
  test('works for a clockwise outline and folds to null when too large', () => {
    const cw = setbackGuide({ outline: [...L].reverse(), setbacks: { default: 2, edges: {} } })!;
    expect(cw.length).toBe(6);
    expect(signedArea(cw)).toBeLessThan(0);
    expect(setbackGuide({ outline: L, setbacks: { default: 8, edges: {} } })).toBeNull();
  });
});

describe('encroachments', () => {
  const parcel: Parcel = { outline: L, setbacks: { default: 4, edges: { 0: 6 } } };
  test('exact distances to every edge; a clear footprint is ok', () => {
    const [e] = encroachments(parcel, [{ building: null, rect: [4, 8, 6, 12] }]);
    expect(e.status).toBe('ok');
    expect(e.edges.map((x) => x.distance)).toEqual([8, 14, 4, 4, 8, 4]);
  });
  test('inside the setback: measured shortfall', () => {
    const [e] = encroachments(parcel, [{ building: null, rect: [6, 4, 8, 8] }]);
    expect(e.status).toBe('setback');
    expect(e.edges[0]).toMatchObject({ distance: 4, setback: 6, short: 2 });
    expect(e.edges[2].distance).toBeCloseTo(Math.hypot(2, 2), 3);   // corner (8,8) to the notch corner (10,10)
    expect(e.edges[2].short).toBeCloseTo(4 - Math.hypot(2, 2), 3);
    expect(e.nearestEdge).toBe(2);
  });
  test('a footprint over the notch of the concave plot is outside', () => {
    const [e] = encroachments(parcel, [{ building: null, rect: [8, 8, 14, 14] }]);
    expect(e.status).toBe('outside');
    expect(e.edges[3].distance).toBe(0);
  });
  test('a footprint wholly outside the parcel', () => {
    expect(encroachments(parcel, [{ building: 'shed', rect: [22, 2, 24, 4] }])[0]).toMatchObject({ status: 'outside', minDistance: 2, nearestEdge: 1 });
  });
});

describe('houses: several buildings, query, health', () => {
  const y = house(PARCEL, [4, 8, 6, 11], [12, 1, 15, 3]);   // the garage is ~1 m from the south edge, whose setback is 6 m
  test('every building is checked', () => {
    const r = setbackReport(load(y))!;
    expect(r.buildings.map((b) => [b.building, b.status])).toEqual([[null, 'ok'], ['garage', 'setback']]);
    expect(r.buildings[1].edges[0].distance).toBeGreaterThan(0.5);
    expect(r.buildings[1].edges[0].distance).toBeLessThan(1);
    expect(r.buildings[1].edges[0].short).toBeGreaterThan(5);
    expect(r.guide).not.toBeNull();
  });
  test('query setbacks gives JSON and text, and errors without a parcel', () => {
    const q = spatialQuery(load(y), { sub: 'setbacks', opts: {} });
    expect(q.result.buildings[1].building).toBe('garage');
    expect(q.text).toContain('garage: setback');
    expect(() => spatialQuery(load(house('', [1, 1, 2, 2])), { sub: 'setbacks', opts: {} })).toThrow('no site.parcel');
  });
  test('health flags setback and outside findings', () => {
    const r = setbackReport(load(house(PARCEL, [4, 8, 6, 11], [22, 2, 24, 4])))!;
    const rep = healthReport({ parcel: r.buildings.map((b) => ({ building: b.building, status: b.status, minDistance: b.minDistance, nearestEdge: b.nearestEdge, short: 0, setback: 2 })) });
    expect(rep.issues.map((i) => i.code)).toEqual(['parcel-outside']);
    const rep2 = healthReport({ parcel: setbackReport(load(y))!.buildings.map((b) => ({ building: b.building, status: b.status, minDistance: b.minDistance, nearestEdge: b.nearestEdge, short: 5, setback: 6 })) });
    expect(rep2.issues.map((i) => i.code)).toEqual(['setback-encroachment']);
  });
});
