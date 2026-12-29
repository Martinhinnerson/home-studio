// Where a house's model stands in a national system, for what `geo` fetches (heights #727, aerial photos #929): through
// the survey points when they say their system, else through site.geo.
import { modelToLatLon, type SiteGeo } from '../core/geo.ts';
import type { House, P2, Rect } from '../core/spec.ts';
import { boxIn, boxOf } from '../io/elevation-sources.ts';
import { converter, inUse, systemOf, type System } from '../io/crs.ts';
import { applyTransform, fromSpec, invertTransform, type Registration } from '../io/registration.ts';

export const LATLON = systemOf('EPSG:4326')!, SWEREF = systemOf('EPSG:3006')!;

/** The system the data is written in: the survey points' when they name a projected one, else SWEREF 99 TM in Sweden,
 *  else the UTM zone (WGS 84). */
function systemFor(reg: Registration | null, at: [lat: number, lon: number]): System {
  const own = systemOf(reg?.crs);
  if (own?.tm) return own;
  if (inUse(SWEREF, converter(LATLON, SWEREF)([at[1], at[0]]))) return SWEREF;
  const zone = Math.min(60, Math.max(1, Math.floor((at[1] + 180) / 6) + 1));
  return systemOf(`EPSG:${at[0] >= 0 ? 32600 + zone : 32700 + zone}`)!;
}

export interface MapPlace {
  geo?: SiteGeo;
  /** the survey points, when they say their system */
  survey: Registration | null;
  target: System;
  /** a point of the model in the target system */
  toTarget: (p: P2) => P2;
  warnings: string[];
}

/** `what` is placed ("the heights are"): for the warning about survey points without a system. */
export function placeOnMap(site: House['site'], what: string): MapPlace {
  const g = site.geo, own = site.registration ? fromSpec(site.registration) : null, survey = systemOf(own?.crs)?.tm ? own : null;
  if (!g && !survey) throw new Error('place the house first: geo set --lat N --lon E --write, or register --crs EPSG:3006 --write with survey points');
  const warnings = own && !survey ? [`the survey points do not say their system: ${what} placed by site.geo instead (register --crs EPSG:3006 --write)`] : [];
  const [x0, y0, x1, y1] = site.plot;
  const anchor: [number, number] = g ? [g.lat, g.lon] : (() => { const q = converter(systemOf(survey!.crs)!, LATLON)(applyTransform(invertTransform(survey!.transform), [(x0 + x1) / 2, (y0 + y1) / 2])); return [q[1], q[0]]; })();
  const target = systemFor(survey, anchor);
  const back = survey && invertTransform(survey.transform), there = survey ? converter(systemOf(survey.crs)!, target) : converter(LATLON, target);
  const toTarget = (p: P2): P2 => {
    if (back) return there(applyTransform(back, p));
    const [lat, lon] = modelToLatLon(g!, p);
    return there([lon, lat]);
  };
  return { ...(g ? { geo: g } : {}), survey, target, toTarget, warnings };
}

/** A box of the model as the box round it in the target system, and in longitude and latitude (rounded): what is sent. */
export function boxesOf(place: MapPlace, [x0, y0, x1, y1]: Rect): { box: Rect; lonLat: Rect } {
  const box = boxOf(([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).map(place.toTarget));
  return { box, lonLat: boxIn(box, place.target, LATLON).map((v) => Math.round(v * 1e7) / 1e7) as Rect };
}
export const inSweden = (lonLat: Rect): boolean => inUse(SWEREF, converter(LATLON, SWEREF)([(lonLat[0] + lonLat[2]) / 2, (lonLat[1] + lonLat[3]) / 2]));
