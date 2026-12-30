// Solar panels on a roof's slope (#878, `solar:` on a roof): what one group of them holds, its sizes, count and area.
// Where they lie and whether they fit is worked out in src/geom/solar.ts, the commands are in src/core/ops/solar.ts.
import type { Roof, Side, SolarPanels } from './spec.ts';

/** One panel, its short and its long side in metres: the common size for house roofs since about 2021, 108 half cells of
 *  182 mm (6 × 18), which most makers sell as 1134 × 1722 mm and 30 mm thick, about 400 to 450 W. */
export const SOLAR_PANEL: [number, number] = [1.134, 1.722];
export const SOLAR_THICK = 0.03;
/** Between two panels (the clamps that hold them down want about 20 mm). */
export const SOLAR_GAP = 0.02;
export const SOLAR_LAYS = ['portrait', 'landscape'] as const;
export const SOLAR_DEFAULTS = { up: 0.5, rows: 2, columns: 4, lay: 'portrait' as const };
/** The most rows or columns in one group. */
export const SOLAR_MOST = 30;
/** What one panel's rated power can be, watts. */
export const PEAK_W: [number, number] = [5, 1500];

type Shape = Pick<SolarPanels, 'rows' | 'columns' | 'lay' | 'panel'>;

/** What a group covers: `width` along the ridge, `height` up the slope, and one panel's sides the same way. */
export function solarSize(p: Shape): { width: number; height: number; w: number; h: number } {
  const [short, long] = p.panel ?? SOLAR_PANEL, [w, h] = p.lay === 'landscape' ? [long, short] : [short, long];
  return { w, h, width: p.columns * w + (p.columns - 1) * SOLAR_GAP, height: p.rows * h + (p.rows - 1) * SOLAR_GAP };
}

/** How many panels, and their own area together (m², without the gaps). */
export function solarSum(list: readonly Shape[]): { count: number; area: number } {
  let count = 0, area = 0;
  for (const p of list) { const { w, h } = solarSize(p), n = p.rows * p.columns; count += n; area += n * w * h; }
  return { count, area };
}

/** One entry of a roof's `solar:` list, checked. */
export function solarPanels(v: unknown, where: string, roof: Pick<Roof, 'type' | 'low'>, fail: (m: string) => never): SolarPanels {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return fail(`${where}: solar panels are {side, at, up, rows, columns, lay}`);
  const s = v as Record<string, unknown>, given = (k: string) => s[k] !== undefined && s[k] !== null;
  const num = (k: string, d?: number): number => {
    const x = given(k) ? s[k] : d;
    return typeof x === 'number' && Number.isFinite(x) ? x : fail(`${where}: ${given(k) ? `${k} must be a number` : `needs ${k}`}`);
  };
  const count = (k: 'rows' | 'columns'): number => {
    const n = num(k, SOLAR_DEFAULTS[k]);
    return Number.isInteger(n) && n >= 1 && n <= SOLAR_MOST ? n : fail(`${where}: ${k} is a whole number from 1 to ${SOLAR_MOST}`);
  };
  if (!['n', 's', 'e', 'w'].includes(s.side as string)) fail(`${where}: side must be n, s, e or w (the slope they lie on, by the way that slope faces)`);
  if (roof.type === 'shed' && s.side !== roof.low) fail(`${where}: a shed roof has one slope, facing ${roof.low}: side must be ${roof.low}`);
  if (!given('at')) fail(`${where}: needs at (their middle along the ridge)`);
  const lay = given('lay') ? s.lay : SOLAR_DEFAULTS.lay;
  if (!SOLAR_LAYS.includes(lay as 'portrait')) fail(`${where}: lay is portrait or landscape`);
  const out: SolarPanels = { side: s.side as Side, at: num('at'), up: num('up', SOLAR_DEFAULTS.up), rows: count('rows'), columns: count('columns'), lay: lay as SolarPanels['lay'], src: where };
  if (out.up < 0) fail(`${where}: up (metres up the slope from the wall line) must be 0 or more`);
  if (given('panel')) {
    const q = s.panel as unknown[];
    if (!Array.isArray(q) || q.length !== 2 || !q.every((x) => typeof x === 'number' && x >= 0.2 && x <= 4)) fail(`${where}: panel is one panel's [short side, long side], 0.2 to 4 m`);
    const [a, b] = q as [number, number];
    out.panel = a <= b ? [a, b] : [b, a];
  }
  if (given('peak_w')) {
    out.peak_w = num('peak_w');
    if (out.peak_w < PEAK_W[0] || out.peak_w > PEAK_W[1]) fail(`${where}: peak_w is one panel's rated power, ${PEAK_W[0]} to ${PEAK_W[1]} watts`);
  }
  if (given('entity')) {
    if (typeof s.entity !== 'string' || !s.entity.includes('.')) fail(`${where}: entity is a Home Assistant entity id like sensor.solar_power`);
    out.entity = s.entity as string;
  }
  return out;
}
