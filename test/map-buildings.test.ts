// #742: the building outlines of a map, and `geo fit`. Made-up house and buildings at a public square; no network.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { modelToLatLon, type SiteGeo } from '../src/core/geo.ts';
import { addBuildings, buildingsOf, covers, fitBuilding, frameAt, geoOf, ringIn, toFrame } from '../src/core/map-buildings.ts';
import { HouseDocument } from '../src/core/document.ts';
import { houseShape } from '../src/geom/house-outline.ts';
import { runGeo } from '../src/cli/geo.ts';
import { placed, sizeOf } from '../src/core/map-fit.ts';
import type { P2 } from '../src/core/spec.ts';

const G: SiteGeo = { lat: 59.32507, lon: 18.07078, north: 30, anchor: [0, 0] };
const collection = (rings: { id?: number; ring: P2[] }[], geo = G) => ({ type: 'FeatureCollection', features: rings.map(({ id, ring }) => ({
  type: 'Feature', properties: id ? { osm_id: id } : {}, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]!].map((p) => modelToLatLon(geo, p)).map(([a, b]) => [b, a])] },
})) });
const box = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
/** An L of 10 by 8 m (outer faces), with a garage beside it. */
const HOUSE = `# a made-up house
house: Fit test
floors:
  - id: g
    name: Ground
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], thickness: 0.3, outer: true}
      - {from: [10, 0], to: [10, 5], thickness: 0.3, outer: true}
      - {from: [10, 5], to: [6, 5], thickness: 0.3, outer: true}
      - {from: [6, 5], to: [6, 8], thickness: 0.3, outer: true}
      - {from: [6, 8], to: [0, 8], thickness: 0.3, outer: true}
      - {from: [0, 8], to: [0, 0], thickness: 0.3, outer: true}
`;
const L: P2[] = [[-0.15, -0.15], [10.15, -0.15], [10.15, 5.15], [6.15, 5.15], [6.15, 8.15], [-0.15, 8.15]];
const far = (p: P2[], dx: number) => p.map(([x, y]) => [x + dx, y] as P2);

function house(context?: unknown, extra = ''): string {
  const dir = mkdtempSync(join(tmpdir(), 'geo-fit-'));
  writeFileSync(join(dir, 'house.yaml'), HOUSE + (context ? 'site:\n  context: around.geojson\n' : '') + extra);
  if (context) writeFileSync(join(dir, 'around.geojson'), JSON.stringify(context));
  return join(dir, 'house.yaml');
}
async function run(args: string[], deps = {}) {
  const log = console.log, err = console.error, out: string[] = [], bad: string[] = [];
  console.log = (s: string) => { out.push(s); };
  console.error = (s: string) => { bad.push(s); };
  try { return { code: await runGeo(args, deps), out: out.join('\n'), err: bad.join('\n') }; } finally { console.log = log; console.error = err; }
}

describe('outlines of the map', () => {
  test('read from GeoJSON, added once, covered or not', () => {
    const list = buildingsOf(collection([{ id: 5, ring: box(0, 0, 10, 8) }, { ring: box(30, 0, 36, 5) }]));
    expect(list.map((b) => [b.id, b.ring.length])).toEqual([[5, 4], [undefined, 4]]);
    expect(addBuildings(list, list)).toHaveLength(2);
    expect(covers(list, G.lat, G.lon)).toBe(true);
    expect(covers(list, G.lat + 0.01, G.lon)).toBe(false);
    expect(buildingsOf({ nonsense: 1 })).toEqual([]);
  });
  test('the house shape is its outer faces', () => {
    const doc = HouseDocument.parse(HOUSE);
    const s = houseShape(doc.house({ dir: '.' }), doc.raw());
    expect(s.main).toHaveLength(6);
    for (const p of L) expect(Math.min(...s.main!.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))).toBeLessThan(0.01);
  });
  test('a turned wall is traced to a few centimetres', () => {
    const doc = HouseDocument.parse(HOUSE.replace('{from: [6, 5], to: [6, 8], thickness: 0.3, outer: true}\n      - {from: [6, 8], to: [0, 8]', '{from: [6, 5], to: [4, 8], thickness: 0.3, outer: true}\n      - {from: [4, 8], to: [0, 8]'));
    const s = houseShape(doc.house({ dir: '.' }), doc.raw()).main!;
    expect(s.length).toBeLessThan(20);
    expect(Math.abs(Math.max(...s.map((p) => p[1])) - 8.15)).toBeLessThan(0.08);
    expect(Math.min(...s.map((p) => Math.hypot(p[0] + 0.15, p[1] + 0.15)))).toBeLessThan(0.1);
  });
  test('site.geo from a placement, with its anchor', () => {
    const f = frameAt(G.lat, G.lon);
    expect(geoOf(f, { north: 30.04, at: [0, 0] }, [2, 3])).toEqual({ lat: 59.32507, lon: 18.07078, north_deg: 30, anchor: [2, 3] });
    const g = geoOf(f, { north: 359.99, at: toFrame(f, 59.3252, 18.0709) }, [0, 0]);
    expect([g.lat, g.lon, g.north_deg, 'anchor' in g]).toEqual([59.3252, 18.0709, 0, false]);
    expect(ringIn(f, { ring: [[G.lat, G.lon]] })).toEqual([[0, 0]]);
  });
});

describe('geo fit', () => {
  const around = collection([{ id: 11, ring: L }, { id: 12, ring: far(box(0, 0, 14, 9), 40) }]);
  test('lists the directions without writing; --write places the house', async () => {
    const path = house(around), before = readFileSync(path, 'utf8');
    const dry = await run([path, 'fit', '--building', '11']);
    expect(dry.err).toBe('');
    const out = JSON.parse(dry.out);
    expect([out.from, out.building, out.verdict, out.tied, out.dryRun, out.chosen]).toEqual(['site.context', 11, 'good', 1, true, 1]);
    expect(out.directions.length).toBeGreaterThan(1);
    expect(out.directions[0].max).toBeLessThan(0.05);
    expect(out.geo.north_deg).toBeCloseTo(30, 0);
    expect(out.geo.lat).toBeCloseTo(G.lat, 5);
    expect(out.geo.lon).toBeCloseTo(G.lon, 5);
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect((await run([path, 'fit', '--building', '11', '--write'])).code).toBe(0);
    const after = readFileSync(path, 'utf8');
    expect(after).toContain('# a made-up house');
    expect(HouseDocument.parse(after).raw().site.geo.north_deg).toBeCloseTo(30, 0);
  });
  test('a point chooses the building, and another direction can be taken', async () => {
    const path = house(around), mid = modelToLatLon(G, [47, 4]).join(',');
    const out = JSON.parse((await run([path, 'fit', '--building', mid, '--direction', '2'])).out);
    expect([out.building, out.verdict, out.chosen]).toEqual([12, 'larger', 2]);
    expect(out.geo).toEqual((({ direction, rms, max, beyond, ...geo }) => geo)(out.directions[1]));
  });
  test('a building the house does not have yet is asked of Overpass, by id and then round it', async () => {
    const asked: string[] = [];
    const fake = (async (_url: string, o: { body: string }) => {
      const q = decodeURIComponent(o.body.slice(5));
      asked.push(q);
      return Response.json({ elements: [{ type: 'way', id: 77, tags: { building: 'house' }, geometry: [...L, L[0]!].map((p) => modelToLatLon(G, p)).map(([lat, lon]) => ({ lat, lon })) }] });
    }) as unknown as typeof fetch;
    const out = JSON.parse((await run([house(), 'fit', '--building', '77'], { fetch: fake })).out);
    expect([out.from, out.building, out.verdict]).toEqual(['overpass', 77, 'good']);
    expect(asked.map((q) => q.includes('way(77)'))).toEqual([true, false]);
  });
  test('refusals say no coordinates', async () => {
    const path = house(around);
    for (const bad of ['', 'x', '95,200']) expect((await run([path, 'fit', '--building', bad])).err).not.toContain('95');
    const none = await run([path, 'fit', '--building', '10.5,20.5'], { fetch: (async () => Response.json({ elements: [] })) as unknown as typeof fetch });
    expect(none.code).toBe(2);
    expect(none.err).not.toContain('10.5');
    const down = await run([path, 'fit', '--building', '999'], { fetch: (async () => new Response('', { status: 504 })) as unknown as typeof fetch });
    expect(down.err).toContain('504');
  });
});

// Maps usually draw roofs: a house of 11 x 8.9 m walls with eaves and a roofed terrace along its east side.
const TERRACED = `house: Terraced
floors:
  - id: g
    z: 0
    walls:
      - {from: [0, 0], to: [11, 0], thickness: 0.3, outer: true, openings: [{type: door, id: front, name: Front door, offset: 2, width: 1}]}
      - {from: [11, 0], to: [11, 8.9], thickness: 0.3, outer: true}
      - {from: [11, 8.9], to: [0, 8.9], thickness: 0.3, outer: true}
      - {from: [0, 8.9], to: [0, 0], thickness: 0.3, outer: true}
site:
  roofs:
    - {name: Main, type: hip, overhang: 0.4}
    - {name: Terrace, type: flat, rect: [11, 0, 13.6, 8.9], overhang: 0.1}
`;
const shapeOf = (yaml: string) => { const doc = HouseDocument.parse(yaml); return houseShape(doc.house({ dir: '.' }), doc.raw()); };
const NO_ROOFS = TERRACED.slice(0, TERRACED.indexOf('site:'));
const ON_MAP = box(-0.55, -0.55, 13.85, 9.45);      // roof and terrace, as a map draws it
const at = (p: P2[], north: number, e: number, n: number) => p.map((v) => placed(v, { north, at: [e, n] }));

describe('the roof as the map draws it, and larger buildings', () => {
  test('the outlines tried: walls, eaves, with the terrace roof', () => {
    const s = shapeOf(TERRACED);
    expect(s.variants.map((v) => [v.eaves, v.roofs])).toEqual([[false, []], [true, []], [false, ['Terrace']], [true, ['Terrace']]]);
    expect(sizeOf(s.variants[3]!.ring).map((v) => Math.round(v * 10) / 10)).toEqual([14.3, 10]);
    expect(shapeOf(NO_ROOFS).variants.map((v) => [v.eaves, v.roofs.length, v.simple])).toEqual([[false, 0, false]]);
  });
  test('the roof with its terrace fits, and is told; neighbours of nearly the walls\' size are not taken for it', () => {
    const rings = [at(ON_MAP, 20, 0, 0), at(box(0, 0, 11.4, 9.2), 20, 30, 0), at(box(0, 0, 12.2, 8.4), 20, -30, 0)];
    const fit = fitBuilding(shapeOf(TERRACED), [0, 0], rings, 0)!;
    expect([fit.matched.roofs, fit.verdict, fit.larger]).toEqual([['Terrace'], 'good', null]);
    expect(fit.directions[0]!.max).toBeLessThan(0.6);
    expect(Math.min(...fit.directions.slice(0, fit.tied).map((d) => Math.abs(d.north - 20)))).toBeLessThan(1);
  });
  test('without the roofs in the file, the house is laid inside the larger building and what differs is told', () => {
    const rings = [at(box(-0.55, -0.55, 14.55, 9.45), 20, 0, 0)];
    const fit = fitBuilding(shapeOf(NO_ROOFS), [0, 0], rings, 0, { prefer: 20 })!;
    expect(fit.larger).not.toBeNull();
    const d = fit.directions[0]!;
    expect(Math.abs(d.north - 20)).toBeLessThan(1);
    for (const p of at(shapeOf(NO_ROOFS).main!, d.north, d.at[0], d.at[1])) expect(Math.hypot(...p)).toBeLessThan(20);
    const past = fit.larger![0]!.filter((x) => x.by > 0.8);
    expect(past).toHaveLength(1);
    expect(past[0]!.by).toBeGreaterThan(3);
    expect(Math.abs(past[0]!.bearing - 110)).toBeLessThan(1);      // the model's east, on a plan whose up faces 20
  });
  test('the entrance towards the street settles equal directions, and only those', () => {
    const shape = shapeOf(NO_ROOFS), rings = [at(box(-0.15, -0.15, 11.15, 9.05), 0, 0, 0)];
    for (const [y, north] of [[-20, 0], [30, 180]] as const) {
      const fit = fitBuilding(shape, [0, 0], rings, 0, { streets: [[[-50, y], [60, y]]] })!;
      expect(Math.min(fit.directions[0]!.north, 360 - fit.directions[0]!.north) < 1 ? 0 : Math.round(fit.directions[0]!.north)).toBe(north);
      expect(fit.byStreet).toBe(true);
    }
    const L1 = fitBuilding(shapeOf(HOUSE), [0, 0], [L], 0, { streets: [[[-50, 30], [60, 30]]] })!;
    expect([L1.tied, L1.byStreet]).toEqual([1, false]);
  });
});

// A house with a small bay to the south, a roofed terrace to the west and a porch roof to the north; the map draws one
// plain rectangle of 14.0 x 10.2 m round the walls and the terrace.
const house742 = (west: boolean) => `house: Bay and terrace
floors:
  - id: g
    z: 0
    walls:
      - {from: [0.15, 0.15], to: [3, 0.15], thickness: 0.3, outer: true}
      - {from: [3, 0.15], to: [3, -0.85], thickness: 0.3, outer: true}
      - {from: [3, -0.85], to: [6.7, -0.85], thickness: 0.3, outer: true}
      - {from: [6.7, -0.85], to: [6.7, 0.15], thickness: 0.3, outer: true}
      - {from: [6.7, 0.15], to: [10.85, 0.15], thickness: 0.3, outer: true}
      - {from: [10.85, 0.15], to: [10.85, 8.75], thickness: 0.3, outer: true, openings: [{type: door, id: front, name: Front door, offset: 2, width: 1}]}
      - {from: [10.85, 8.75], to: [0.15, 8.75], thickness: 0.3, outer: true}
      - {from: [0.15, 8.75], to: [0.15, 0.15], thickness: 0.3, outer: true}
site:
  roofs:
    - {name: Main, type: gable, ridge: x, overhang: {eaves: 0.45, gables: 0.3}, rect: [0, 0, 11, 8.9]}
    - {name: Terrace, type: shed, rect: ${west ? '[-3.5, 2, 0, 6.2]' : '[11, 2, 14.5, 6.2]'}, low: ${west ? 'w' : 'e'}, overhang: 0.2}
    - {name: Porch, type: gable, rect: [4, 8.9, 6, 10.1], overhang: 0.2}
`;
describe('walls and terrace inside a plain rectangle', () => {
  for (const [west, turn] of [[true, 0], [true, 30], [true, 100], [false, 0]] as const) {
    test(`terrace ${west ? 'west' : 'east'}, turned ${turn}`, () => {
      const x = west ? -3.25 : 0.25, north = 7.6 + turn, rect = at(box(x, -1.15, x + 14, 9.05), north, 3, -2);
      const fit = fitBuilding(shapeOf(house742(west)), [0, 0], [rect, at(box(30, 0, 41.5, 9.5), north, 0, 0)], 0, { prefer: turn })!;
      const d = fit.directions[0]!;
      expect(Math.abs(d.north - north)).toBeLessThan(1);
      expect(Math.hypot(d.at[0] - 3, d.at[1] + 2)).toBeLessThan(1);
      expect([fit.verdict, fit.larger, fit.matched.roofs, fit.matched.box]).toEqual(['good', null, ['Terrace'], true]);
      expect(d.max).toBeLessThan(0.6);
      expect(fit.tied).toBe(2);                                  // a rectangle is the same half a turn round
    });
  }
  test('an L on its exact outline is its walls, one way, though a rectangle is near', () => {
    const fit = fitBuilding(shapeOf(HOUSE), [0, 0], [at(L, 63, 5, 5)], 0)!;
    expect([fit.verdict, fit.tied, fit.matched]).toEqual(['good', 1, { eaves: false, roofs: [], simple: false, box: false }]);
    expect(Math.abs(fit.directions[0]!.north - 63)).toBeLessThan(0.5);
  });
  test('bays and steps are left out where that fits', () => {
    const shape = shapeOf(house742(true));
    expect(sizeOf(shape.variants.find((v) => v.simple && !v.eaves && !v.roofs.length)!.ring).map((v) => Math.round(v * 10) / 10)).toEqual([11, 8.9]);
  });
});
