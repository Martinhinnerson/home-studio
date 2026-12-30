// When the air of a room is good, elevated or poor (#970). Every limit is somebody's published one, named beside it; a
// value in a unit without limits is not judged. Pure, for the viewer's Air quality layer and the capability catalogue.

export type AirBand = 'good' | 'raised' | 'poor';
export type Quantity = 'co2' | 'pm25' | 'voc' | 'humidity';

interface Scale {
  /** The device classes of Home Assistant that measure it. */
  classes: readonly string[];
  name: string;
  /** Unit to the unit the limits are in. A unit that is not here is shown and not judged. */
  units: Readonly<Record<string, number>>;
  /** Good up to and with the first, raised up to and with the second, poor above. null: no limit is known there. */
  limits: readonly [number, number | null];
  /** Under this it is raised too (dry air). */
  low?: number;
  decimals: number;
}

export const AIR: Readonly<Record<Quantity, Scale>> = {
  // Umweltbundesamt (Germany), hygienic guide values for carbon dioxide in indoor air (2008, status July 2022): under
  // 1000 ppm safe, 1000 to 2000 noticeable, over 2000 unacceptable. umweltbundesamt.de, 0_hygienic_guide_values_20220704_en.pdf
  co2: { classes: ['carbon_dioxide'], name: 'CO₂', units: { ppm: 1 }, limits: [1000, 2000], decimals: 0 },
  // US EPA, Air Quality Index for PM2.5 as updated 2024: good to 9.0 µg/m³, moderate to 35.4, above that unhealthy, first
  // for sensitive people. epa.gov, pm-naaqs-air-quality-index-fact-sheet.pdf. (WHO 2021: 15 µg/m³ as the mean of a day.)
  pm25: { classes: ['pm25'], name: 'PM2.5', units: { 'µg/m³': 1, 'mg/m³': 1000 }, limits: [9, 35.4], decimals: 1 },
  // Umweltbundesamt (Germany), hygienic guide values for TVOC in indoor air (2007): to 1 mg/m³ safe or still safe, 1 to 3
  // noticeable, over 3 alarming. umweltbundesamt.de, tvoc_level_20210728_en.pdf. ppb and ppm are left out: what they are in
  // mg/m³ depends on which substances the sensor meets.
  voc: { classes: ['volatile_organic_compounds', 'volatile_organic_compounds_parts'], name: 'VOC', units: { 'µg/m³': 0.001, 'mg/m³': 1 }, limits: [1, 3], decimals: 2 },
  // US EPA, moisture control: under 60 % relative humidity, ideally 30 to 50. epa.gov/mold. It names no limit for poor.
  humidity: { classes: ['humidity'], name: 'Humidity', units: { '%': 1 }, limits: [60, null], low: 30, decimals: 0 },
};
export const QUANTITIES = Object.keys(AIR) as Quantity[];

/** One way to write a unit: Home Assistant has used both signs for micro, and some integrations write m3. */
export const plainUnit = (u: string): string => u.replace(/\u03bc|^u(?=g\/)/g, 'µ').replace(/m3$/, 'm³');

/** How a value of a quantity is judged; null: this unit (or none) has no limits. */
export function judge(q: Quantity, value: number, unit: string): AirBand | null {
  const s = AIR[q], k = Object.hasOwn(s.units, plainUnit(unit)) ? s.units[plainUnit(unit)]! : null;
  if (k === null) return null;
  const v = value * k, [a, b] = s.limits;
  return b !== null && v > b ? 'poor' : v > a || (s.low !== undefined && v < s.low) ? 'raised' : 'good';
}
