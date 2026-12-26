// The owner's limits on what may be built on the plot (`site.limits`, #687): rules over a group of detached
// buildings, written by the owner and never built in. A limit is met when any one of its options is met and the
// height and distance rules hold for its buildings. Reading only; the check is geom/building-figures.ts.

export interface LimitOption { count: number; footprint_each: number }
export interface SiteLimit {
  name: string;
  /** detached buildings by name; one that is not in the house (yet) does not count */
  buildings: string[];
  options?: LimitOption[];
  /** metres: the roof's highest point above the ground */
  height_max?: number;
  /** metres: a written ground level that replaces the average ground under the building */
  height_from?: number;
  /** metres to every other building */
  distance_min?: number;
}

export const LIMIT_KEYS = ['name', 'buildings', 'options', 'height_max', 'height_from', 'distance_min'] as const;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** `site.limits` of a house file, checked. */
export function parseLimits(v: unknown, fail: (m: string) => never): SiteLimit[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return fail('site.limits: a list of {name, buildings, options, height_max, height_from, distance_min}');
  const names = new Set<string>();
  return v.map((e, i): SiteLimit => {
    const at = `site.limits[${i}]`;
    if (!isObj(e)) return fail(`${at}: {name, buildings, options, height_max, height_from, distance_min}`);
    for (const k of Object.keys(e)) if (!(LIMIT_KEYS as readonly string[]).includes(k)) fail(`${at}: '${k}' is not a key (${LIMIT_KEYS.join(', ')})`);
    const name = typeof e.name === 'string' ? e.name.trim() : '';
    if (!name) fail(`${at}.name: what the limit is called`);
    if (names.has(name)) fail(`${at}.name: there is already a limit '${name}'`);
    names.add(name);
    const list = e.buildings;
    if (!Array.isArray(list) || !list.length || !list.every((b) => typeof b === 'string' && b.trim())) fail(`${at}.buildings: a list of building names`);
    const buildings = (list as string[]).map((b) => b.trim());
    if (new Set(buildings).size !== buildings.length) fail(`${at}.buildings: a building is named twice`);
    const out: SiteLimit = { name, buildings };
    if (e.options !== undefined && e.options !== null) {
      if (!Array.isArray(e.options) || !e.options.length) fail(`${at}.options: a list of {count, footprint_each}`);
      out.options = (e.options as unknown[]).map((o, j) => {
        const w = `${at}.options[${j}]`;
        if (!isObj(o) || Object.keys(o).some((k) => k !== 'count' && k !== 'footprint_each')) fail(`${w}: {count, footprint_each}`);
        const { count, footprint_each } = o as Record<string, unknown>;
        if (!Number.isInteger(count) || (count as number) < 1) fail(`${w}.count: how many buildings at most, 1 or more`);
        if (!finite(footprint_each) || footprint_each <= 0) fail(`${w}.footprint_each: square metres each building may cover, more than 0`);
        return { count: count as number, footprint_each: footprint_each as number };
      });
    }
    for (const k of ['height_max', 'height_from', 'distance_min'] as const) {
      const x = e[k];
      if (x === undefined || x === null) continue;
      if (!finite(x)) fail(`${at}.${k}: a number of metres`);
      if (k === 'height_max' && (x as number) <= 0) fail(`${at}.${k}: more than 0 m`);
      if (k === 'distance_min' && (x as number) < 0) fail(`${at}.${k}: 0 m or more`);
      out[k] = x as number;
    }
    if (!out.options && out.height_max === undefined && out.distance_min === undefined) fail(`${at}: give options, height_max or distance_min`);
    return out;
  });
}
