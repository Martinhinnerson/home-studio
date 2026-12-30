// The quiet line in Live (#962): what the solar panels make now, by the sensors their groups name in the house file,
// against what a clear sky would give the same panels at this moment. Modelled, and it says so. Home Assistant's own
// forecast (#959) is not here yet: see solarNow in core/solar-yield.ts.
import { neighbours } from '../build.ts';
import { builtOnly } from '../core/house-parts.ts';
import { solarNow, solarSetup, wattText, type SolarSetup } from '../core/solar-yield.ts';
import type { House } from '../core/spec.ts';
import type { Source } from './files.ts';
import { t } from './i18n.ts';
import { sunPlace } from './render-sun.ts';

const setups = new WeakMap<House, { setup: SolarSetup | null }>();
/** Made once for a house; the neighbours come when their file has been read. */
function setupOf(house: House, source: Source | null | undefined): SolarSetup | null {
  let kept = setups.get(house);
  if (!kept) {
    const own = builtOnly(house), { site } = own;
    setups.set(house, kept = { setup: null });
    if (site.latitude != null && site.longitude != null && site.roofs.some((r) => r.solar?.some((p) => p.entity))) {
      const { latitude, longitude, timeZone } = sunPlace(site), place = { latitude, longitude, north: site.geo?.north ?? 0, tz: timeZone }, into = kept;
      into.setup = solarSetup(own, place);
      if (site.context && source) void neighbours(own, (p) => source.readFile(p)).then((n) => { if (n?.length) into.setup = solarSetup(own, place, n); });
    }
  }
  return kept.setup;
}

/** '' when there is nothing to say: no such sensor, no value in it, no place on the map, or the sun is down. */
export function solarLine(house: House | null | undefined, source: Source | null | undefined, states: Parameters<typeof solarNow>[1], ms: number): string {
  const setup = house && setupOf(house, source);
  if (!setup) return '';
  const known = solarNow(setup, states, ms).filter((n) => n.w !== null), expected = known.reduce((n, x) => n + x.expected, 0);
  if (!known.length || expected < 1) return '';
  return t('Solar panels: making {now}. A clear sky would give about {clear} here now (modelled).', { now: wattText(known.reduce((n, x) => n + x.w!, 0)), clear: wattText(expected) });
}
