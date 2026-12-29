// Where the survey points (site.registration) say the house stands: House settings ▸ Place on map ▸ From the survey (#406) and
// the warning of "Line up with the map" (#763). No network, no DOM.
import { CRS, geoFromProjected, type SiteGeo } from '../core/geo.ts';
import type { P2, SiteRegistration } from '../core/spec.ts';
import { systemOf } from '../io/crs.ts';
import { applyTransform, fromSpec, invertTransform } from '../io/registration.ts';

/** The position, or null when the survey's coordinates are in no system known here. Throws when it cannot be read. */
export function surveyPlace(registration: SiteRegistration, anchor: P2): { geo: SiteGeo; system: string } | null {
  const reg = fromSpec(registration), inv = invertTransform(reg.transform);
  const toSurvey = (p: P2) => applyTransform(inv, p);
  const [e, n] = toSurvey([0, 0]);
  // SWEREF 99 TM's own extent: a local or another country's grid would land somewhere else entirely
  const known = systemOf(reg.crs);
  if (!known && !(e > 200000 && e < 1000000 && n > 6100000 && n < 7700000)) return null;
  return { geo: geoFromProjected(toSurvey, known?.tm ?? CRS.sweref99tm!, anchor), system: known?.name ?? 'SWEREF 99 TM' };
}
