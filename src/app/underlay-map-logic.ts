// The maths of an underlay from a map (#693), pure: which Web Mercator tiles cover the plot, at which zoom, and where
// the stitched picture lies on the plan so that it needs no calibration. Pixels are "global" pixels at zoom z: tile
// x, y covers pixels [256x, 256x + 256) × [256y, 256y + 256).
//
// The plan's local frame (core/geo.ts) is a tangent plane at site.geo with metres per degree of the ellipsoid, while a
// Web Mercator pixel is as tall as it is wide on a sphere. Over a plot the difference is a fraction of a percent in
// height, so the picture is stretched vertically by `stretch` when it is drawn: then one `width` and the picture's
// aspect place every pixel where latLonToModel puts its latitude and longitude.
import type { P2, Rect } from '../core/spec.ts';
import { latLonToTile, metresPerDegree, metresPerPixel, modelToLatLon, latLonToModel, tileToLatLon, type SiteGeo, type Tile } from '../core/geo.ts';
import { MAP_IMAGE, normalDeg, type Placement } from '../core/underlay.ts';

export const TILE = 256;
/** Finest and coarsest ground sizes of a pixel wanted on a plan (metres). */
export const FINEST = 0.1, COARSEST = 0.3;
/** Margin round the plot, in metres. */
export const MARGIN = 10;
/** At most this many tiles are asked for one picture. */
export const MAX_TILES = 64;
export const MAX_ZOOM = 19;

/** A part of the map at one zoom: global pixels [x0, x1) × [y0, y1). */
export interface MapCut { z: number; x0: number; y0: number; x1: number; y1: number }

/** Global pixel of a latitude and longitude at zoom z (fractional). */
export function latLonToPixel(lat: number, lon: number, z: number): P2 {
  const t = latLonToTile(lat, lon, z);
  return [t.x * TILE, t.y * TILE];
}
/** Latitude and longitude of a global pixel at zoom z. */
export const pixelToLatLon = (x: number, y: number, z: number): [number, number] => tileToLatLon(x / TILE, y / TILE, z);

/** The model corners of the plot with `margin` round it. */
const around = (plot: Rect, margin: number): P2[] => {
  const [x0, y0, x1, y1] = plot;
  return [[x0 - margin, y0 - margin], [x1 + margin, y0 - margin], [x1 + margin, y1 + margin], [x0 - margin, y1 + margin]];
};

/** The pixels round the plot (and margin) at zoom z. */
function cutAt(g: SiteGeo, plot: Rect, margin: number, z: number): MapCut {
  const px = around(plot, margin).map((p) => { const [la, lo] = modelToLatLon(g, p); return latLonToPixel(la, lo, z); });
  const xs = px.map((p) => p[0]), ys = px.map((p) => p[1]);
  return { z, x0: Math.floor(Math.min(...xs)), y0: Math.floor(Math.min(...ys)), x1: Math.ceil(Math.max(...xs)), y1: Math.ceil(Math.max(...ys)) };
}

/** The tiles a cut needs, row by row. */
export function cutTiles(c: MapCut): Tile[] {
  const out: Tile[] = [];
  for (let y = Math.floor(c.y0 / TILE); y <= Math.floor((c.y1 - 1) / TILE); y++)
    for (let x = Math.floor(c.x0 / TILE); x <= Math.floor((c.x1 - 1) / TILE); x++) out.push({ z: c.z, x, y });
  return out;
}

/** The zoom for the plot: the finest whose pixels are at least FINEST metres (never finer than the map has), coarser
 *  while more than MAX_TILES tiles would be needed. */
export function mapZoom(g: SiteGeo, plot: Rect, margin = MARGIN, maxZoom = MAX_ZOOM): number {
  let z = maxZoom;
  while (z > 1 && metresPerPixel(g.lat, z) < FINEST) z--;
  while (z > 1 && cutTiles(cutAt(g, plot, margin, z)).length > MAX_TILES) z--;
  return z;
}

/** The part of the map to fetch for the plot. */
export const mapCut = (g: SiteGeo, plot: Rect, margin = MARGIN, maxZoom = MAX_ZOOM): MapCut => cutAt(g, plot, margin, mapZoom(g, plot, margin, maxZoom));

/** How much the picture is stretched vertically when stitched (see the head of this file). */
export function cutStretch(c: MapCut): number {
  const [lat0, lon0] = pixelToLatLon(c.x0, c.y0, c.z), [lat1, lon1] = pixelToLatLon(c.x1, c.y1, c.z);
  const k = metresPerDegree((lat0 + lat1) / 2);
  const metresWide = (lon1 - lon0) * k.lon, metresHigh = (lat0 - lat1) * k.lat;
  return (metresHigh / metresWide) / ((c.y1 - c.y0) / (c.x1 - c.x0));
}

/** The stitched picture's size in pixels. */
export const cutSize = (c: MapCut): { w: number; h: number } => ({ w: c.x1 - c.x0, h: Math.max(1, Math.round((c.y1 - c.y0) * cutStretch(c))) });

/** Where the stitched picture lies on the plan: centre, width (metres) and turn. North is up in the picture, so it is
 *  turned by the bearing of the plan's +y (`north`): its top then points to true north on the plan. */
export function cutPlacement(g: SiteGeo, c: MapCut): Placement {
  const [lat0, lon0] = pixelToLatLon(c.x0, c.y0, c.z), [lat1, lon1] = pixelToLatLon(c.x1, c.y1, c.z);
  const k = metresPerDegree(g.lat);
  return { at: latLonToModel(g, (lat0 + lat1) / 2, (lon0 + lon1) / 2), width: Math.round((lon1 - lon0) * k.lon * 1000) / 1000, rot: normalDeg(g.north) };
}

/** Ground metres per pixel of a cut, for the note. */
export const cutMetresPerPixel = (g: SiteGeo, c: MapCut): number => metresPerPixel(g.lat, c.z);

/** The image address of a picture fetched each time (Esri), and back. */
export const mapImagePath = (service: 'esri', c: MapCut): string => `map:${service}/${c.z}/${c.x0}/${c.y0}/${c.x1}/${c.y1}`;
export function parseMapImage(path: string): { service: 'esri'; cut: MapCut } | null {
  const m = MAP_IMAGE.exec(path);
  if (!m) return null;
  const [z, x0, y0, x1, y1] = m.slice(2).map(Number) as [number, number, number, number, number];
  if (!(z >= 1 && z <= 22 && x1 > x0 && y1 > y0 && (x1 - x0) * (y1 - y0) <= MAX_TILES * TILE * TILE * 4)) return null;
  return { service: m[1] as 'esri', cut: { z, x0, y0, x1, y1 } };
}
