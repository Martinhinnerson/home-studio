// #693: an underlay from a map, the maths: tiles, zoom, scale and where every pixel lands on the plan.
import { expect, test } from 'bun:test';
import { latLonToModel, metresPerPixel, modelToLatLon, type SiteGeo } from '../src/core/geo.ts';
import { fromImage, underlayPathProblem } from '../src/core/underlay.ts';
import { COARSEST, FINEST, MAX_TILES, cutPlacement, cutSize, cutTiles, latLonToPixel, mapCut, mapImagePath, mapZoom, parseMapImage, pixelToLatLon } from '../src/app/underlay-map-logic.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Rect } from '../src/core/spec.ts';

const near = (a: number[], b: number[], tol: number) => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThan(tol));

test('known latitudes and longitudes give known pixels', () => {
  near(latLonToPixel(0, 0, 0), [128, 128], 1e-9);
  near(latLonToPixel(0, 90, 2), [768, 512], 1e-9);
  near(latLonToPixel(85.0511287798, -180, 3), [0, 0], 1e-6);
  // 59.3293 N 18.0686 E at zoom 19: tile 288458, 154187 (worked out apart, with asinh(tan(lat)))
  const [x, y] = latLonToPixel(59.3293, 18.0686, 19);
  near([x / 256, y / 256], [288458.30599, 154187.10503], 1e-4);
  near(pixelToLatLon(x, y, 19), [59.3293, 18.0686], 1e-9);
});

const geo = (north: number, anchor: [number, number] = [3, -2]): SiteGeo => ({ lat: 59.3293, lon: 18.0686, north, anchor });
const plot: Rect = [-6, -5, 14, 11];

test('the zoom gives 0.1 to 0.3 m a pixel and few tiles; the cut covers the plot and its margin', () => {
  const g = geo(0), z = mapZoom(g, plot);
  expect(metresPerPixel(g.lat, z)).toBeGreaterThanOrEqual(FINEST);
  expect(metresPerPixel(g.lat, z)).toBeLessThanOrEqual(COARSEST);
  const c = mapCut(g, plot), tiles = cutTiles(c);
  expect(tiles.length).toBeLessThanOrEqual(MAX_TILES);
  for (const t of tiles) expect(t.z).toBe(c.z);
  // every tile the cut touches, no more
  expect(Math.min(...tiles.map((t) => t.x))).toBe(Math.floor(c.x0 / 256));
  expect(Math.max(...tiles.map((t) => t.x))).toBe(Math.floor((c.x1 - 1) / 256));
  // the plot's corners and a 10 m margin are inside
  for (const p of [[-16, -15], [24, 21]] as [number, number][]) {
    const [la, lo] = modelToLatLon(g, p), [px, py] = latLonToPixel(la, lo, c.z);
    expect(px).toBeGreaterThanOrEqual(c.x0); expect(px).toBeLessThanOrEqual(c.x1);
    expect(py).toBeGreaterThanOrEqual(c.y0); expect(py).toBeLessThanOrEqual(c.y1);
  }
  // a very large plot is fetched coarser rather than with hundreds of tiles
  expect(cutTiles(mapCut(g, [-1000, -1000, 1000, 1000])).length).toBeLessThanOrEqual(MAX_TILES);
  // near the equator 19 is coarse enough; far north it is the finest still at least 0.1 m
  expect(mapZoom({ ...g, lat: 1 }, plot)).toBe(19);
});

test('every pixel of the picture lands on the plan where its latitude and longitude are, whichever way north is', () => {
  for (const north of [0, 23, 90, -140]) {
    const g = geo(north), c = mapCut(g, plot), p = cutPlacement(g, c), { w, h } = cutSize(c), aspect = h / w;
    expect(p.rot).toBeCloseTo(north > 180 ? north - 360 : north, 9);
    // the sphere's metres of Web Mercator and the ellipsoid's of the plan differ by a fraction of a percent
    expect(Math.abs(p.width / (w * metresPerPixel(g.lat, c.z)) - 1)).toBeLessThan(0.005);
    // the anchor's pixel lies on site.geo's anchor
    const [ax, ay] = latLonToPixel(g.lat, g.lon, c.z);
    near(fromImage(p, aspect, [(ax - c.x0) / w, (ay - c.y0) / (c.y1 - c.y0)]), g.anchor, 0.05);   // a third of a pixel
    // and the corners and a point off-centre where they belong
    for (const [fx, fy] of [[0, 0], [1, 1], [0.2, 0.7]]) {
      const [la, lo] = pixelToLatLon(c.x0 + fx * w, c.y0 + fy * (c.y1 - c.y0), c.z);
      near(fromImage(p, aspect, [fx, fy]), latLonToModel(g, la, lo), 0.05);
    }
  }
});

test('a picture fetched each time has an address of its own, which the file format takes', () => {
  const c = mapCut(geo(0), plot), path = mapImagePath('esri', c);
  expect(parseMapImage(path)).toEqual({ service: 'esri', cut: c });
  expect(underlayPathProblem(path)).toBeNull();
  expect(underlayPathProblem('map:osm/1/2/3/4/5')).not.toBeNull();
  expect(parseMapImage('map:esri/19/5/5/4/9')).toBeNull();
  const doc = HouseDocument.parse(readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8'));
  applyCommands(doc, [{ op: 'underlay.set', floor: 'main', image: path, width: 40, locked: true, credit: 'Powered by Esri' }]);
  expect(doc.raw().floors[0].underlay).toMatchObject({ image: path, credit: 'Powered by Esri', locked: true });
  expect(doc.house().floors[0]!.underlay?.credit).toBe('Powered by Esri');
  // another picture leaves the credit behind
  applyCommands(doc, [{ op: 'underlay.set', floor: 'main', image: 'references/plan.png' }]);
  expect(doc.raw().floors[0].underlay.credit).toBeUndefined();
});
