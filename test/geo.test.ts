// #406: site.geo maths (model <-> lat/lon, tiles, transverse Mercator), the neighbourhood import and the geo CLI.
// A fictional placement: Stortorget, a public square in Stockholm's old town.
import { describe, expect, test } from 'bun:test';
import { contextBuildings, CRS, geoFromProjected, latLonToModel, latLonToTile, latLonToTm, modelToLatLon, overpassToGeoJSON,
  tilesAround, tileToLatLon, tileUrl, tmToLatLon, zoomFor, type SiteGeo } from '../src/core/geo.ts';
import { normalize } from '../src/core/normalize.ts';
import { HouseDocument } from '../src/core/document.ts';
import type { P2 } from '../src/core/spec.ts';

const G: SiteGeo = { lat: 59.32507, lon: 18.07078, north: 23, anchor: [4, 2] };

describe('geo maths', () => {
  test('model <-> lat/lon round trip, north and anchor', () => {
    for (const p of [[0, 0], [4, 2], [120, -80], [-250, 300]] as P2[]) {
      const [la, lo] = modelToLatLon(G, p), q = latLonToModel(G, la, lo);
      expect(Math.hypot(q[0] - p[0], q[1] - p[1])).toBeLessThan(1e-6);
    }
    expect(modelToLatLon(G, [4, 2])).toEqual([G.lat, G.lon]);
    // +y points 23° east of north: 100 m along +y goes about 92 m north and 39 m east
    const [la, lo] = modelToLatLon(G, [4, 102]);
    expect((la - G.lat) * 111_400).toBeCloseTo(92, 0);
    expect((lo - G.lon) * 111_400 * Math.cos(G.lat * Math.PI / 180)).toBeCloseTo(39, 0);
  });

  test('tiles: round trip, covering, url', () => {
    const t = latLonToTile(G.lat, G.lon, 17), [la, lo] = tileToLatLon(t.x, t.y, 17);
    expect(la).toBeCloseTo(G.lat, 9); expect(lo).toBeCloseTo(G.lon, 9);
    const z = zoomFor(G.lat, 150);
    const tiles = tilesAround(G, 150, z);
    expect(tiles.length).toBeGreaterThan(0); expect(tiles.length).toBeLessThanOrEqual(36);
    const anchor = tiles.find((x) => x.tile.x === Math.floor(latLonToTile(G.lat, G.lon, z).x) && x.tile.y === Math.floor(latLonToTile(G.lat, G.lon, z).y));
    expect(anchor).toBeTruthy();
    expect(tileUrl('https://{s}.tile.example/{z}/{x}/{y}.png', { z: 3, x: 1, y: 2 })).toBe('https://a.tile.example/3/1/2.png');
  });

  test('transverse Mercator (SWEREF 99 TM) round trip and fixed points', () => {
    expect(latLonToTm(0, 15, CRS.sweref99tm)).toEqual([500000, 0]);
    const [e, n] = latLonToTm(G.lat, G.lon, CRS.sweref99tm);
    expect(n).toBeGreaterThan(6_570_000); expect(n).toBeLessThan(6_590_000);   // Stockholm's SWEREF northing
    const [la, lo] = tmToLatLon(e, n, CRS.sweref99tm);
    expect(la).toBeCloseTo(G.lat, 9); expect(lo).toBeCloseTo(G.lon, 9);
    // a survey frame turned 10° from grid north: the true bearing adds the meridian convergence (east of 15°: more)
    const a = 10 * Math.PI / 180, to = (p: P2): P2 => [e + p[0] * Math.cos(a) + p[1] * Math.sin(a), n - p[0] * Math.sin(a) + p[1] * Math.cos(a)];
    const g = geoFromProjected(to, CRS.sweref99tm);
    expect(g.lat).toBeCloseTo(G.lat, 6); expect(g.lon).toBeCloseTo(G.lon, 6);
    expect(g.north).toBeGreaterThan(12); expect(g.north).toBeLessThan(13.5);
  });

  test('neighbours from GeoJSON: model metres, own plot left out', () => {
    const sq = (p: P2, s: number) => [[0, 0], [s, 0], [s, s], [0, s], [0, 0]].map(([x, y]) => { const [la, lo] = modelToLatLon(G, [p[0] + x, p[1] + y]); return [lo, la]; });
    const gj = { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { 'building:levels': '3' }, geometry: { type: 'Polygon', coordinates: [sq([30, 30], 10)] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [sq([2, 2], 6)] } },     // the house itself
    ] };
    const b = contextBuildings(gj, G, { plot: [-5, -5, 15, 15] });
    expect(b).toHaveLength(1);
    expect(b[0].h).toBe(9.4);                         // 3 levels x 2.8 m + 1 m (#691)
    expect(b[0].p[0][0]).toBeCloseTo(30, 1); expect(b[0].p[2][1]).toBeCloseTo(40, 1);
    const og = overpassToGeoJSON({ elements: [{ type: 'way', id: 1, tags: { building: 'yes', height: '7' }, geometry: [{ lat: 1, lon: 2 }, { lat: 1, lon: 3 }, { lat: 2, lon: 3 }, { lat: 1, lon: 2 }] }] });
    expect(og.features).toHaveLength(1);
  });

  test('normalize: site.geo, and legacy latitude/longitude fold into it', () => {
    const fl = `floors:\n  - id: g\n    z: 0\n    walls: [{from: [0, 0], to: [4, 0], outer: true}]\n`;
    const a = normalize(HouseDocument.parse(`house: T\nsite:\n  geo: {lat: 59.32507, lon: 18.07078, north_deg: -10, anchor: [1, 2]}\n${fl}`).raw()).site;
    expect(a.geo).toEqual({ lat: 59.32507, lon: 18.07078, north: 350, anchor: [1, 2] });
    expect(a.latitude).toBe(59.32507);
    const b = normalize(HouseDocument.parse(`house: T\nsite:\n  latitude: 59.3\n  longitude: 18.1\n${fl}`).raw()).site;
    expect(b.geo).toEqual({ lat: 59.3, lon: 18.1, north: 0, anchor: [0, 0] });
    expect(() => normalize(HouseDocument.parse(`house: T\nsite:\n  geo: {lat: 95, lon: 0}\n${fl}`).raw())).toThrow(/latitude/);
  });
});

describe('cli', () => {
  test('geo set --write keeps full precision, show and fetch-context (fake Overpass)', async () => {
    const { mkdtempSync, writeFileSync, readFileSync, existsSync } = await import('node:fs');
    const dir = mkdtempSync('/tmp/geo-'), f = dir + '/h.yaml';
    writeFileSync(f, `house: T\nsite:\n  plot: [-10, -10, 30, 30]\n  latitude: 52.1\n  longitude: 5.1\nfloors:\n  - id: g\n    z: 0\n    walls: [{from: [0, 0], to: [4, 0], outer: true}]\n`);
    const { runGeo } = await import('../src/cli/geo.ts');
    const log = console.log; const out: string[] = [];
    console.log = (x: string) => { out.push(x); };
    const fake = (async () => new Response(JSON.stringify({ elements: [{ type: 'way', id: 7, tags: { building: 'house' },
      geometry: [[59.3253, 18.0711], [59.3253, 18.0713], [59.3254, 18.0713], [59.3253, 18.0711]].map(([lat, lon]) => ({ lat, lon })) }] }))) as unknown as typeof fetch;
    try {
      expect(await runGeo([f, 'set', '--lat', '59.3250712', '--lon', '18.0707844', '--north', '15', '--write'])).toBe(0);
      expect(await runGeo([f, 'show'])).toBe(0);
      expect(JSON.parse(out[1]).source).toBe('site.geo');
      expect(await runGeo([f, 'fetch-context', '--radius', '100', '--write'], { fetch: fake })).toBe(0);
      expect(JSON.parse(out[2]).buildings).toBe(1);
    } finally { console.log = log; }
    const text = readFileSync(f, 'utf8');
    expect(text).not.toContain('latitude');
    const site = normalize(HouseDocument.parse(text).raw()).site;
    expect(site.geo).toEqual({ lat: 59.3250712, lon: 18.0707844, north: 15, anchor: [0, 0] });
    expect(site.context).toBe('h.context.geojson');
    expect(existsSync(dir + '/h.context.geojson')).toBe(true);
  });
});
