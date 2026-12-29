// Fetching the neighbours again keeps what somebody did to them (#894). Made-up buildings at a public square; no network.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { modelToLatLon, overpassToGeoJSON, type SiteGeo } from '../src/core/geo.ts';
import { changedByHand, mergeFetched, reachOf, stamped, type Collection } from '../src/core/neighbour-merge.ts';
import { asFetched, fileBytes } from '../src/app/neighbour-file.ts';
import { runGeo } from '../src/cli/geo.ts';

const GEO: SiteGeo = { lat: 59.33258, lon: 18.0649, north: 25, anchor: [0, 0] };
const way = (id: number, x: number, y = 0, levels = '2') => ({ type: 'way', id, tags: { building: 'house', 'building:levels': levels },
  geometry: [[x, y], [x + 6, y], [x + 6, y + 5], [x, y + 5], [x, y]].map((p) => { const [lat, lon] = modelToLatLon(GEO, p as [number, number]); return { lat, lon }; }) });
const answer = (...w: ReturnType<typeof way>[]): Collection => ({ ...overpassToGeoJSON({ elements: w }), attribution: 'Map data © OpenStreetMap contributors' });
const ids = (f: Collection) => f.features.map((x: any) => x.properties.osm_id ?? 'own').sort();
const text = (f: Collection) => new TextDecoder().decode(fileBytes(f));
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe('a file that notes what it was', () => {
  const first = stamped(answer(way(1, 30), way(2, 60), way(3, 90)), 150);
  test('tells whether somebody changed it, whatever its layout', () => {
    expect(changedByHand(first)).toBe(false);
    expect(asFetched(text(first))).toBe(true);
    expect(changedByHand(JSON.parse(JSON.stringify(first, null, 2)))).toBe(false);
    const higher = copy(first); (higher.features[0] as any).properties.height = 12;
    const fewer = { ...first, features: first.features.slice(1) };
    for (const f of [higher, fewer]) { expect(changedByHand(f)).toBe(true); expect(asFetched(text(f))).toBe(false); }
    expect(changedByHand(answer(way(1, 30)))).toBeNull();
  });
  test('fetched further out: changed, removed and own ones stay, the rest is as the map has it', () => {
    const mine = copy(first);
    (mine.features[0] as any).properties.height = 12;                         // 1 changed
    mine.features.splice(1, 1);                                               // 2 taken out
    mine.features.push({ type: 'Feature', properties: { height: 3 }, geometry: (answer(way(9, -40)).features[0] as any).geometry });
    const next = mergeFetched(mine, answer(way(1, 30), way(2, 60), way(3, 90, 0, '4'), way(4, 250)), 300, GEO);
    expect(ids(next)).toEqual([1, 3, 4, 'own'] as any);
    const of = (id: number) => (next.features as any[]).find((x) => x.properties.osm_id === id).properties;
    expect([of(1).height, of(3)['building:levels'], next.radius]).toEqual([12, '4', 300]);
    // and once more: still so
    const again = mergeFetched(next, answer(way(1, 30), way(2, 60), way(3, 90), way(4, 250)), 300, GEO);
    expect(ids(again)).toEqual([1, 3, 4, 'own'] as any);
    expect((again.features as any[]).find((x) => x.properties.osm_id === 1).properties.height).toBe(12);
  });
  test('what the map no longer has goes, what was not asked for stays, and it may come back', () => {
    const wide = stamped(answer(way(1, 30), way(2, 60), way(4, 250)), 300);
    const next = mergeFetched(wide, answer(way(1, 30)), 150, GEO);
    expect(ids(next)).toEqual([1, 4]);
    expect(next.radius).toBe(300);
    expect(ids(mergeFetched(next, answer(way(1, 30), way(2, 60)), 150, GEO))).toEqual([1, 2, 4]);
  });
});

describe('a file without those notes', () => {
  test('how far it reaches: what was usual, or its furthest building', () => {
    expect(reachOf(answer(way(1, 30)), GEO)).toBe(150);
    expect(reachOf(answer(way(1, 30), way(2, 220)), GEO)).toBe(223);
    expect(reachOf({ type: 'FeatureCollection', features: [] }, GEO)).toBe(0);
    expect(reachOf(stamped(answer(way(1, 30)), 400), GEO)).toBe(400);
  });
  test('is kept whole; only buildings further out are added, and never one that lies there already', () => {
    const lm: Collection = { ...answer(way(1, 30), way(5, 160)), source: 'Lantmäteriet, Byggnad Direkt', attribution: '© Lantmäteriet' };
    for (const f of lm.features as any[]) delete f.properties.osm_id;
    const next = mergeFetched(lm, answer(way(1, 30), way(2, 60), way(5, 161), way(4, 250)), 300, GEO);
    expect(next.features).toHaveLength(3);
    expect(next.features.slice(0, 2)).toEqual(lm.features);
    expect(next.attribution).toBe('© Lantmäteriet; Map data © OpenStreetMap contributors');
    // the nearer one that was not there does not turn up the next time either
    expect(mergeFetched(next, answer(way(2, 60), way(4, 250)), 300, GEO).features).toHaveLength(3);
  });
});

test('geo fetch-context keeps them too, and --replace starts over', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'geo-again-')), house = join(dir, 'h.yaml'), file = join(dir, 'h.context.geojson');
  writeFileSync(house, `house: Again\nsite: {geo: {lat: ${GEO.lat}, lon: ${GEO.lon}}}\nfloors:\n  - {id: g, name: G, z: 0, walls: [{from: [0, 0], to: [6, 0], outer: true}]}\n`);
  const fetch = (async () => Response.json({ elements: [way(1, 60), way(2, 90)] })) as unknown as typeof globalThis.fetch;
  const log = console.log; console.log = () => {};
  try {
    const run = (...more: string[]) => runGeo([house, 'fetch-context', ...more], { fetch });
    expect(await run()).toBe(0);
    const got = JSON.parse(readFileSync(file, 'utf8'));
    expect([ids(got), got.radius]).toEqual([[1, 2], 150]);
    writeFileSync(file, JSON.stringify({ ...got, features: got.features.slice(1) }));
    expect(await run('--radius', '300')).toBe(0);
    expect(ids(JSON.parse(readFileSync(file, 'utf8')))).toEqual([2]);
    expect(await run('--replace')).toBe(0);
    expect(ids(JSON.parse(readFileSync(file, 'utf8')))).toEqual([1, 2]);
  } finally { console.log = log; }
});
