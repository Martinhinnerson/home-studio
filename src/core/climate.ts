// The growing conditions of the garden (site.climate, #1015): the growing zone, and the soil and the wind as they usually
// are on the plot. A bed says otherwise with its own `soil`, and how wet it is with `moisture`. Pure.
//
// The zone is Riksförbundet Svensk Trädgård's, 1 (mildest) to 8. Their zone map is under copyright, so the owner reads the zone
// there and writes it here: it is never worked out from where the house is, and no zone borders are kept or fetched.
import type { House, SiteFeature } from './spec.ts';

/** Where to read the zone. */
export const ZONE_MAP = 'https://zonkartan.se/';
export const ZONE_MIN = 1, ZONE_MAX = 8;
export const SOILS = ['sand', 'loam', 'clay', 'peat', 'unknown'] as const;
export const EXPOSURES = ['sheltered', 'normal', 'windy'] as const;
export const MOISTURES = ['dry', 'normal', 'moist', 'wet'] as const;
export type Soil = (typeof SOILS)[number];
export type Exposure = (typeof EXPOSURES)[number];
export type Moisture = (typeof MOISTURES)[number];

export interface Climate {
  zone?: number;
  /** Where the zone comes from, in the owner's words ("zonkartan.se 2026-12"). */
  zone_source?: string;
  soil?: Soil;
  exposure?: Exposure;
}
export const CLIMATE_KEYS = ['zone', 'zone_source', 'soil', 'exposure'] as const;
const SOURCE_MAX = 200;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Why a value cannot be site.climate's `key`; null: it can. */
export function climateProblem(key: string, v: unknown): string | null {
  const got = `, got ${JSON.stringify(v)}`;
  if (key === 'zone') return Number.isInteger(v) && (v as number) >= ZONE_MIN && (v as number) <= ZONE_MAX ? null : `zone is the Swedish growing zone, a whole number from ${ZONE_MIN} to ${ZONE_MAX} (read it at ${ZONE_MAP})${got}`;
  if (key === 'zone_source') return typeof v === 'string' && v.trim() && v.length <= SOURCE_MAX ? null : `zone_source is a short text, such as "zonkartan.se 2026-12"${got}`;
  if (key === 'soil') return SOILS.includes(v as Soil) ? null : `soil is one of ${SOILS.join(', ')}${got}`;
  if (key === 'exposure') return EXPOSURES.includes(v as Exposure) ? null : `exposure is one of ${EXPOSURES.join(', ')}${got}`;
  return `'${key}' is not a key (${CLIMATE_KEYS.join(', ')})`;
}

/** site.climate as the file has it; null: nothing said. */
export function parseClimate(v: unknown, fail: (m: string) => never): Climate | null {
  if (v === undefined || v === null) return null;
  if (!isObj(v)) fail(`site.climate must be a mapping {${CLIMATE_KEYS.join(', ')}}`);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (x === null && (CLIMATE_KEYS as readonly string[]).includes(k)) continue;
    const why = climateProblem(k, x);
    if (why) fail(`site.climate: ${why}`);
    out[k] = x;
  }
  return Object.keys(out).length ? out as Climate : null;
}

/** What a bed grows in: its own soil and moisture, else the plot's soil and normal moisture. */
export function bedGround(house: Pick<House, 'site'>, bed: Pick<SiteFeature, 'soil' | 'moisture'>): { soil: Soil; moisture: Moisture } {
  return { soil: bed.soil ?? house.site.climate?.soil ?? 'unknown', moisture: bed.moisture ?? 'normal' };
}
