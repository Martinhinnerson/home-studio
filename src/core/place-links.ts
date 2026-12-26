// #695 · "Look at the real place": links that open the house's spot in other maps, from site.geo. Pure; nothing is
// fetched by Home Studio. Google's imagery may be looked at there, not traced or copied into the house (their terms).
import { bearing, modelToEN, modelToLatLon, type SiteGeo } from './geo.ts';
import type { P2 } from './spec.ts';

export interface PlaceLink { id: 'google-maps' | 'street-view' | 'mapillary' | 'osm'; url: string }

const f6 = (n: number) => String(Math.round(n * 1e6) / 1e6);

/** The nearest point on any of the road lines to `p`, or null without roads. */
export function nearestOnLines(lines: readonly (readonly P2[])[], p: P2): P2 | null {
  let best: P2 | null = null, bd = Infinity;
  for (const line of lines) for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!, b = line[i + 1]!, dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const u = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    const q: P2 = [a[0] + u * dx, a[1] + u * dy], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

/** Compass heading (degrees clockwise from true north, whole degrees) of looking from model point `from` to `to`. */
export function headingBetween(g: SiteGeo, from: P2, to: P2): number {
  const [e, n] = modelToEN(g, [to[0] - from[0] + g.anchor[0], to[1] - from[1] + g.anchor[1]]);
  return Math.round(bearing(Math.atan2(e, n) * 180 / Math.PI)) % 360;
}

/** The links. `roads`: the centre lines (model metres) of the site's road/street features; with one, Street View
 *  stands on the road nearest the house and looks at it, else it opens at the plot with no heading. [] without geo. */
export function placeLinks(geo: SiteGeo | null | undefined, roads: readonly (readonly P2[])[] = []): PlaceLink[] {
  if (!geo || !Number.isFinite(geo.lat) || !Number.isFinite(geo.lon)) return [];
  const here = `${f6(geo.lat)},${f6(geo.lon)}`;
  const street = nearestOnLines(roads, geo.anchor);
  let view = `viewpoint=${here}`;
  if (street && Math.hypot(street[0] - geo.anchor[0], street[1] - geo.anchor[1]) > 0.5) {
    const [la, lo] = modelToLatLon(geo, street);
    view = `viewpoint=${f6(la)},${f6(lo)}&heading=${headingBetween(geo, street, geo.anchor)}`;
  }
  return [
    { id: 'google-maps', url: `https://www.google.com/maps/@?api=1&map_action=map&center=${here}&zoom=19&basemap=satellite` },
    { id: 'street-view', url: `https://www.google.com/maps/@?api=1&map_action=pano&${view}` },
    { id: 'mapillary', url: `https://www.mapillary.com/app/?lat=${f6(geo.lat)}&lng=${f6(geo.lon)}&z=18` },
    { id: 'osm', url: `https://www.openstreetmap.org/?mlat=${f6(geo.lat)}&mlon=${f6(geo.lon)}#map=19/${f6(geo.lat)}/${f6(geo.lon)}` },
  ];
}

/** The centre lines of the road/street features in a raw site (as written in the file). */
export function roadLines(site: Record<string, any> | undefined): P2[][] {
  const out: P2[][] = [];
  for (const f of Array.isArray(site?.features) ? site!.features : []) {
    if (!f || (f.type !== 'road' && f.type !== 'street') || !Array.isArray(f.points)) continue;
    const pts = f.points.filter((p: unknown) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p: number[]) => [p[0]!, p[1]!] as P2);
    if (pts.length > 1) out.push(pts);
  }
  return out;
}
