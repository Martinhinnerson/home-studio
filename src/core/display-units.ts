// Which units lengths and areas are shown and typed in (#474). The house file, the commands and every number inside
// the program stay in metres: only text on its way to or from a person goes through here. Pure; the editor keeps
// the choice per browser (src/app/units-setting.ts), a command-line tool sets it for one run.
//
// With 'm' (the default) every text is what it was before there was a choice.
import { evalLength } from './length-expr.ts';
import { formatLength } from './units.ts';

export type DisplayUnits = 'm' | 'cm' | 'mm' | 'ft-in' | 'ft';
export const DISPLAY_UNITS: readonly DisplayUnits[] = ['m', 'cm', 'mm', 'ft-in', 'ft'];
export const isDisplayUnits = (v: unknown): v is DisplayUnits => DISPLAY_UNITS.includes(v as DisplayUnits);

const FOOT = 0.3048, INCH = 0.0254;
/** Metres in a number written without a unit. Feet and inches: feet. */
const BARE: Record<DisplayUnits, number> = { m: 1, cm: 0.01, mm: 0.001, 'ft-in': FOOT, ft: FOOT };

let current: DisplayUnits = 'm';
export const displayUnits = (): DisplayUnits => current;
export function setDisplayUnits(u: DisplayUnits): void { current = u; }
export const imperial = (u: DisplayUnits = current): boolean => u === 'ft-in' || u === 'ft';
export const bareMetres = (u: DisplayUnits = current): number => BARE[u];

/** 12' 6 1/2", to the nearest 1/`denominator` inch; under a foot only the inches: 4 3/4". */
export function feetInches(metres: number, denominator = 16, architectural = false): string {
  if (!Number.isFinite(metres)) return 'NaN';
  const parts = Math.round(Math.abs(metres) / INCH * denominator + 1e-7);
  const sign = metres < 0 && parts ? '-' : '';
  const feet = Math.floor(parts / (12 * denominator)), rest = parts - feet * 12 * denominator;
  const whole = Math.floor(rest / denominator);
  let n = rest - whole * denominator, d = denominator;
  while (n && n % 2 === 0) { n /= 2; d /= 2; }
  const inches = [whole || !n ? String(whole) : '', n ? `${n}/${d}` : ''].filter(Boolean).join(' ') + '"';
  // architectural: 12'-6 1/2", 12'-0" (drawing dimensions); else 12' 6 1/2", 12'
  if (architectural) return sign + (feet ? `${feet}'-${inches}` : inches);
  return sign + (feet ? `${feet}'${rest ? ` ${inches}` : ''}` : inches);
}

const trimmed = (v: number, d: number) => v.toFixed(d).replace(/\.?0+$/, '').replace(/^-0$/, '0');

/** A length for reading. `metric` is what metres mode shows, so a caller keeps its own rounding there. */
export function showLength(metres: number, metric: (m: number) => string = (m) => `${m.toFixed(2)} m`, u: DisplayUnits = current): string {
  if (u === 'm') return metric(metres);
  if (u === 'ft-in') return feetInches(metres);
  if (u === 'ft') return `${trimmed(metres / FOOT, 2)} ft`;
  return formatLength(metres, { unit: u, decimals: u === 'cm' ? 1 : 0 });
}

/** A sentence that holds lengths as "1.30 m", with them said in the units shown. For translated texts, whose words
 *  stay in one place. `digits`: how the sentence was given them. */
export function lengthsIn(text: string, metres: number[], digits = 2, u: DisplayUnits = current): string {
  if (u === 'm') return text;
  for (const m of metres) text = text.replace(`${m.toFixed(digits)} m`, () => showLength(m, undefined, u));
  return text;
}

/** The same for numbers the sentence was given in its own rounding: each `[as said, value]` in turn, a length ("2 m")
 *  unless it says 'm²' or 'm³'. In metres the sentence stays as it is. */
export function saidIn(text: string, said: readonly (readonly [string | number, number, ('m' | 'm²' | 'm³')?])[], u: DisplayUnits = current): string {
  if (u === 'm') return text;
  let done = '';
  for (const [shown, value, unit = 'm'] of said) {
    const what = `${shown} ${unit}`, i = text.indexOf(what);
    if (i < 0) continue;
    done += text.slice(0, i) + (unit === 'm' ? showLength(value, undefined, u) : unit === 'm²' ? showArea(value, undefined, u) : showVolume(value, undefined, u));
    text = text.slice(i + what.length);
  }
  return done + text;
}

/** Two sides, or a place: "3.00 × 4.00 m" with the unit once in metres. */
export const pairText = (a: number, b: number, between = ' × ', u: DisplayUnits = current): string =>
  u === 'm' ? `${a.toFixed(2)}${between}${b.toFixed(2)} m` : `${showLength(a, undefined, u)}${between}${showLength(b, undefined, u)}`;

/** An area for reading: square feet with feet, else square metres. */
export function showArea(m2: number, metric: (a: number) => string = (a) => `${a.toFixed(2)} m²`, u: DisplayUnits = current): string {
  if (!imperial(u)) return metric(m2);
  const ft2 = m2 / (FOOT * FOOT);
  return `${Math.abs(ft2) < 100 ? trimmed(ft2, 1) : Math.round(ft2)} ft²`;
}

const rd = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
/** A length as a table value: a number in the shown unit (metres as they were), feet and inches as text. */
export function lengthValue(metres: number, u: DisplayUnits = current): number | string {
  if (u === 'm') return rd(metres, 2);
  if (u === 'ft-in') return feetInches(metres);
  return rd(metres / (u === 'cm' ? 0.01 : u === 'mm' ? 0.001 : FOOT), u === 'mm' ? 0 : u === 'cm' ? 1 : 2);
}
/** An area as a table value: square feet with feet, else square metres. */
export const areaValue = (m2: number, u: DisplayUnits = current): number => (imperial(u) ? rd(m2 / (FOOT * FOOT), 1) : rd(m2, 2));
/** What a table column of lengths / areas is headed with: "m" or "ft", "m²" or "ft²"; feet and inches have no unit word for lengths. */
export const lengthWord = (u: DisplayUnits = current): string => (u === 'ft-in' ? '' : u);
export const areaWord = (u: DisplayUnits = current): string => (imperial(u) ? 'ft²' : 'm²');

/** A volume for reading: cubic feet under a cubic yard, else cubic yards (concrete is sold by the yard); else `metric`. */
export function showVolume(m3: number, metric: (v: number) => string = (v) => `${v.toFixed(2)} m³`, u: DisplayUnits = current): string {
  if (!imperial(u)) return metric(m3);
  const ft3 = m3 / (FOOT * FOOT * FOOT);
  return Math.abs(ft3) < 27 ? `${trimmed(ft3, 1)} ft³` : `${trimmed(ft3 / 27, 2)} yd³`;
}

/** The unit written after a length field; none in feet and inches, where the marks are part of the text. */
export const fieldUnit = (u: DisplayUnits = current): string => (u === 'ft-in' ? '' : u);
/** What the usual 0.5, 1, 10 … steps of the grid and the scale bar are counted in: metres, or feet. */
export const stepUnit = (u: DisplayUnits = current): number => (imperial(u) ? FOOT : 1);

/** The text of a length inside a field, without its unit where fieldUnit says it. Exact enough that reading it
 *  back gives the same millimetre, except feet and inches, which round to 1/16 inch: a field commits only what a
 *  person changed, so showing a value never changes it. */
export function fieldLength(metres: number, u: DisplayUnits = current): string {
  if (u === 'ft-in') return feetInches(metres);
  if (u === 'ft') return trimmed(metres / FOOT, 3);
  return formatLength(metres, { unit: u, suffix: false, decimals: u === 'm' ? 3 : u === 'cm' ? 2 : 1 });
}

/** Carpenters' feet and inches: 12' 6 1/2", 12'6", 6 1/2", 12 ft 6 in, 12-6 is not one. Null: not of this kind. */
export function parseFeetInches(text: string): number | null {
  const s = text.replace(/\u2212/g, '-').replace(/[′’]|(?<![a-z])(?:feet|foot|ft)(?![a-z])\.?/gi, "'").replace(/''|[″”]|(?<![a-z])(?:inches|inch|in)(?![a-z])\.?/gi, '"').trim();
  const m = /^([+-])?\s*(?:(\d+(?:\.\d+)?)\s*')?\s*(?:(?:(\d+)[\s-]+)?(\d+)\s*\/\s*(\d+)\s*"|(\d+(?:\.\d+)?)\s*")?$/.exec(s);
  if (!m || (m[2] === undefined && m[4] === undefined && m[6] === undefined)) return null;
  if (m[5] !== undefined && Number(m[5]) === 0) return null;
  const inches = m[4] !== undefined ? Number(m[3] ?? 0) + Number(m[4]) / Number(m[5]) : Number(m[6] ?? 0);
  const metres = Math.round((Number(m[2] ?? 0) * FOOT + inches * INCH) * 1e6) / 1e6;
  return m[1] === '-' && metres ? -metres : metres;
}

/** A sum of numbers without units, in the shown units ("120 + 35" in centimetres). Null: not one. */
export function bareSum(text: string, u: DisplayUnits = current): number | null {
  if (/[a-z'"′″]/i.test(text)) return null;
  const r = evalLength(text, { signed: true, min: -Infinity, max: Infinity });
  return r.ok ? Math.round(r.metres * BARE[u] * 1e6) / 1e6 : null;
}

// Messages and reports (#496): the same words with the number in the units shown. `d`: the decimals metres had.
// Metres: exactly `${x.toFixed(d)} m`; the *Raw ones print the number as it is (`${x} m`).
export const lenText = (m: number, d = 2, u: DisplayUnits = current): string => showLength(m, (x) => `${x.toFixed(d)} m`, u);
export const lenRaw = (m: number, u: DisplayUnits = current): string => showLength(m, (x) => `${x} m`, u);
export const areaText = (a: number, d = 2, u: DisplayUnits = current): string => showArea(a, (x) => `${x.toFixed(d)} m²`, u);
export const areaRaw = (a: number, u: DisplayUnits = current): string => showArea(a, (x) => `${x} m²`, u);
export const volText = (v: number, d = 2, u: DisplayUnits = current): string => showVolume(v, (x) => `${x.toFixed(d)} m³`, u);
/** Room air for reading: always cubic feet in feet mode (never yards). */
export const airVolText = (v: number, d = 2, u: DisplayUnits = current): string => (imperial(u) ? `${trimmed(v / (FOOT * FOOT * FOOT), 1)} ft³` : `${v.toFixed(d)} m³`);
export const volRaw = (v: number, u: DisplayUnits = current): string => showVolume(v, (x) => `${x} m³`, u);
/** "0.00..0.40 m": the unit once in metres, on each end otherwise. */
export const rangeText = (a: number, b: number, d = 2, u: DisplayUnits = current): string =>
  u === 'm' ? `${a.toFixed(d)}..${b.toFixed(d)} m` : `${showLength(a, undefined, u)}..${showLength(b, undefined, u)}`;
