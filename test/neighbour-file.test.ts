import { expect, test } from 'bun:test';
import { modelToLatLon, overpassToGeoJSON, type SiteGeo } from '../src/core/geo.ts';
import { asFetched, contextName, fileBytes, merged, neighbourCount, originOf, type Collection } from '../src/app/neighbour-file.ts';

// a public square; the buildings are made up
const GEO: SiteGeo = { lat: 59.33258, lon: 18.0649, north: 25, anchor: [0, 0] };
const way = (id: number, x: number, y: number) => ({ type: 'way', id, tags: { building: 'house', name: 'left out' },
  geometry: [[x, y], [x + 6, y], [x + 6, y + 5], [x, y + 5], [x, y]].map((p) => { const [lat, lon] = modelToLatLon(GEO, p as [number, number]); return { lat, lon }; }) });
const answer = (...w: ReturnType<typeof way>[]): Collection => ({ ...overpassToGeoJSON({ elements: w }), attribution: 'Map data © OpenStreetMap contributors' });
const text = (f: unknown) => new TextDecoder().decode(fileBytes(f as Collection));

test('the file is named as geo fetch-context names it', () => {
  expect(contextName('house.yaml')).toBe('house.context.geojson');
  expect(contextName('My cabin.YML')).toBe('My cabin.context.geojson');
  expect(contextName('../x.yaml')).toBe('house.context.geojson');
});

test('a building on the plot is the house itself and is not counted', () => {
  const file = answer(way(1, 0, 0), way(2, 30, 0), way(3, 0, 40));
  expect(neighbourCount(file, GEO)).toBe(3);
  expect(neighbourCount(file, GEO, [-5, -5, 15, 12])).toBe(2);
});

test('what was fetched is told from what somebody made', () => {
  const file = answer(way(1, 30, 0));
  expect(asFetched(text(file))).toBe(true);
  expect(originOf(file)).toBe('osm');
  expect(asFetched(JSON.stringify(file, null, 2))).toBe(false);                                   // laid out by hand
  expect(asFetched(text({ ...file, features: [...file.features, { type: 'Feature', properties: {}, geometry: null }] }))).toBe(false);
  expect(asFetched(text({ ...file, features: [{ ...(file.features[0] as object), properties: { osm_id: 1, note: 'shed' } }] }))).toBe(false);
  expect(asFetched(text({ ...file, source: 'Lantmäteriet, Byggnad Direkt' }))).toBe(false);
  expect(originOf({ ...file, source: 'Lantmäteriet, Byggnad Direkt' })).toBe('lm');
  expect(originOf({ type: 'FeatureCollection', features: [] })).toBe('other');
  expect(asFetched('not json')).toBe(false);
});

test('several answers hold each building once', () => {
  expect(merged([answer(way(1, 0, 0), way(2, 30, 0)), answer(way(2, 30, 0), way(3, 0, 40))]).features).toHaveLength(3);
});
