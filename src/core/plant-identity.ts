// What a growing thing in the garden is (#1014): `plant` (the id of a plant, such as syringa-vulgaris), `cultivar` and
// `planted`, on trees, bushes, hedges, flowerbeds and planters in `site.outdoor`, on drawn hedges and on plantings;
// and `plants`, what grows in a drawn bed. They say what it is, never how it is drawn. Any well-formed id will do:
// the plant library may lack the owner's plant.

/** The things in `site.outdoor` that can say which plant they are. */
export const PLANT_TYPES = ['tree', 'bush', 'hedge', 'flowerbed', 'planter'] as const;
export const isPlantType = (type: unknown): boolean => (PLANT_TYPES as readonly unknown[]).includes(type);
/** The keys that say which plant a thing is. */
export const PLANT_KEYS = ['plant', 'cultivar', 'planted'] as const;

export interface BedPlant { plant: string; count?: number; cultivar?: string; planted?: string }
const BED_PLANT_KEYS = ['plant', 'count', 'cultivar', 'planted'];

const none = (v: unknown) => v === undefined || v === null;
const said = (v: unknown) => JSON.stringify(v);

/** Why `v` is no plant id, or null. */
export function plantIdProblem(v: unknown): string | null {
  return typeof v === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) ? null
    : `plant is a plant's id in lower case letters a-z, digits and hyphens, such as syringa-vulgaris, got ${said(v)}`;
}
export const cultivarProblem = (v: unknown): string | null =>
  (typeof v === 'string' && v.trim() ? null : `cultivar is the name of the variety, such as "Annabelle", got ${said(v)}`);

/** Why `v` is no planting date, or null: a year, YYYY-MM or YYYY-MM-DD, the day one that exists. */
export function plantedProblem(v: unknown): string | null {
  const m = typeof v === 'string' || typeof v === 'number' ? /^(\d{4})(?:-(\d\d)(?:-(\d\d))?)?$/.exec(String(v)) : null;
  if (m) {
    const month = Number(m[2] ?? 1), day = Number(m[3] ?? 1);
    if (month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(Number(m[1]), month, 0)).getUTCDate()) return null;
  }
  return `planted is a year or a date YYYY-MM-DD (or YYYY-MM), got ${said(v)}`;
}

const CHECKS: Record<(typeof PLANT_KEYS)[number], (v: unknown) => string | null> = { plant: plantIdProblem, cultivar: cultivarProblem, planted: plantedProblem };

/** What is wrong with a thing's own plant keys (absent and null ones are fine), with the key it is about. */
export function plantKeysProblem(o: Record<string, unknown>, keys: readonly (typeof PLANT_KEYS)[number][] = PLANT_KEYS): { key: string; message: string } | null {
  for (const key of keys) {
    const message = none(o[key]) ? null : CHECKS[key](o[key]);
    if (message) return { key, message };
  }
  return null;
}

/** A bed's `plants`, read; `fail` gets what is wrong. */
export function bedPlants(v: unknown, fail: (m: string) => never): BedPlant[] {
  if (!Array.isArray(v)) return fail('plants is a list of what grows in the bed: [{plant: salvia-nemorosa, count: 5, cultivar, planted}]');
  return v.map((e, i) => {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return fail(`plants[${i}] must be {plant, count, cultivar, planted}, got ${said(e)}`);
    for (const k of Object.keys(e)) if (!BED_PLANT_KEYS.includes(k)) fail(`plants[${i}]: '${k}' is not a key (${BED_PLANT_KEYS.join(', ')})`);
    if (none(e.plant)) fail(`plants[${i}]: give plant, a plant's id such as salvia-nemorosa`);
    const why = plantKeysProblem(e);
    if (why) fail(`plants[${i}]: ${why.message}`);
    if (!none(e.count) && !(Number.isInteger(e.count) && e.count >= 1)) fail(`plants[${i}]: count is how many there are, a whole number from 1, got ${said(e.count)}`);
    return { plant: e.plant, ...(none(e.count) ? {} : { count: e.count }), ...(none(e.cultivar) ? {} : { cultivar: e.cultivar }), ...(none(e.planted) ? {} : { planted: String(e.planted) }) };
  });
}
