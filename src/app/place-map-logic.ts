// The map of "Place on the map…" (#742), its maths only: metres east and north on screen, which tiles are in view,
// and the zoom that shows something. The screen's y runs down, north runs up.
import { latLonToTile, metresPerPixel, tileToLatLon, type SiteGeo, type Tile } from '../core/geo.ts';
import { fromFrame, toFrame } from '../core/map-buildings.ts';
import type { P2 } from '../core/spec.ts';

/** `centre`: metres east and north in the middle of the map; `scale`: screen pixels per metre. */
export interface View { centre: P2; scale: number; w: number; h: number }
export const MIN_SCALE = 0.05, MAX_SCALE = 60;
export const MAX_TILE_ZOOM = 19;

export const toScreen = (v: View, p: P2): P2 => [v.w / 2 + (p[0] - v.centre[0]) * v.scale, v.h / 2 - (p[1] - v.centre[1]) * v.scale];
export const toGround = (v: View, x: number, y: number): P2 => [v.centre[0] + (x - v.w / 2) / v.scale, v.centre[1] - (y - v.h / 2) / v.scale];

/** The view zoomed by `factor` with the ground under screen point (x, y) kept there. */
export function zoomAt(v: View, factor: number, x = v.w / 2, y = v.h / 2): View {
  const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * factor)), g = toGround(v, x, y);
  return { ...v, scale, centre: [g[0] - (x - v.w / 2) / scale, g[1] + (y - v.h / 2) / scale] };
}

/** A view that shows every point, with `pad` metres round them. */
export function fitView(points: readonly P2[], w: number, h: number, pad = 8): View {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad;
  return { w, h, centre: [(x0 + x1) / 2, (y0 + y1) / 2], scale: Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.min(w / (x1 - x0), h / (y1 - y0)))) };
}

/** The tiles in view (never more than `most`), each with its box on screen. */
export function tilesInView(f: SiteGeo, v: View, most = 64, deepest = MAX_TILE_ZOOM): { tile: Tile; x: number; y: number; w: number; h: number }[] {
  const [north, west] = fromFrame(f, toGround(v, 0, 0)), [south, east] = fromFrame(f, toGround(v, v.w, v.h));
  let z = 1;
  while (z < deepest && metresPerPixel(f.lat, z) > 1 / v.scale * 1.4) z++;
  let a = latLonToTile(north, west, z), b = latLonToTile(south, east, z);
  while (z > 1 && (Math.floor(b.x) - Math.floor(a.x) + 1) * (Math.floor(b.y) - Math.floor(a.y) + 1) > most) {
    z--;
    a = latLonToTile(north, west, z); b = latLonToTile(south, east, z);
  }
  const n = 2 ** z, out: { tile: Tile; x: number; y: number; w: number; h: number }[] = [];
  const corner = (x: number, y: number) => { const [lat, lon] = tileToLatLon(x, y, z); return toScreen(v, toFrame(f, lat, lon)); };
  for (let y = Math.max(0, Math.floor(a.y)); y <= Math.min(n - 1, Math.floor(b.y)); y++) for (let x = Math.floor(a.x); x <= Math.floor(b.x); x++) {
    const p = corner(x, y), q = corner(x + 1, y + 1);
    out.push({ tile: { z, x: ((x % n) + n) % n, y }, x: p[0], y: p[1], w: q[0] - p[0], h: q[1] - p[1] });
  }
  return out;
}

/** A round length for the scale bar that is at most `most` pixels long, metres. */
export function scaleBar(scale: number, most = 90): number {
  const m = most / scale, p = 10 ** Math.floor(Math.log10(m));
  return [5, 2, 1].map((k) => k * p).find((k) => k <= m)!;
}
