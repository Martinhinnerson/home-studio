// What a crop's record (`cultivation`, garden-plants.ts) says there is to do in its year (#1017): sow indoors, sow outdoors,
// plant out, harvest. Shared by the kitchen garden's plan (garden-kitchen.ts) and the task engine (garden-tasks.ts). Pure.
import type { Period, Plant } from './garden-plants.ts';

export const CROP_TASKS = ['sow-indoors', 'sow-outdoors', 'plant-out', 'harvest'] as const;
export type CropTask = (typeof CROP_TASKS)[number];
export const CROP_FIELD = { 'sow-indoors': 'sow_indoors', 'sow-outdoors': 'sow_outdoors', 'plant-out': 'plant_out', harvest: 'harvest' } as const;

export interface CropStep {
  task: CropTask;
  /** More than one: any of them will do (only for what stands for years: spring or late summer). */
  periods: Period[];
  /** In the year after it was sown or planted: garlic, set in October, is harvested the next July. */
  later: boolean;
  /** The other way to begin: once that is done, this is not needed. */
  instead?: CropTask;
}

const list = (p: Period[] | undefined) => p ?? [];

/** Every step of a plant that has times for it, in the order of CROP_TASKS. */
export function cropSteps(plant: Plant): CropStep[] {
  const c = plant.cultivation;
  if (!c) return [];
  const starts = [...list(c.sow_indoors), ...list(c.sow_outdoors), ...list(c.plant_out)].map((p) => p[0]), first = starts.length ? Math.min(...starts) : 0;
  // two ways to the same crop; one that is sown over and over is often begun both ways
  const twoWays = !!c.yearly && !!c.sow_indoors && !!c.sow_outdoors && !c.sow_every_weeks;
  return CROP_TASKS.flatMap((task): CropStep[] => {
    const periods = list(c[CROP_FIELD[task]]);
    if (!periods.length) return [];
    const instead: CropTask | undefined = !twoWays || task === 'harvest' ? undefined : task === 'sow-outdoors' ? 'sow-indoors' : 'sow-outdoors';
    if (!c.yearly && task !== 'harvest') return [{ task, periods, later: false }];
    return periods.map((p) => ({ task, periods: [p], later: !!c.yearly && task === 'harvest' && p[0] < first, ...(instead ? { instead } : {}) }));
  });
}

/** The last spring frost in growing zone 3 for planning, in thirds: docs/garden-research.md B1 has 10 to 16 May from a hobby site, B2 about
 *  1 to 15 May read off SMHI's map. Neither is an official figure for the zone. */
export const LAST_FROST: Period = [13, 14];

/** A word of caution about frost before a crop goes out; null: none is needed. It rests on unofficial dates (B1, B2). */
export function frostCaution(plant: Plant, task: CropTask): string | null {
  const c = plant.cultivation;
  if (c?.frost !== 'tender' || (task !== 'sow-outdoors' && task !== 'plant-out')) return null;
  const from = Math.min(...list(c[CROP_FIELD[task]]).map((p) => p[0]));
  return from <= LAST_FROST[1] ? 'Frost kills the shoots: cover them on nights with frost, which can come until the middle of May or later.'
    : 'It stands no frost: not before the last one. That is about 1 to 16 May in zone 3, but it differs by weeks between places, so go by the forecast and your own garden.';
}

/** 0.045 as "4.5 cm", 1.5 as "1.5 m". */
const length = (m: number) => (m < 1 ? `${Math.round(m * 1000) / 10} cm` : `${m} m`);
/** How deep and how far apart, and how warm the soil: for a step that puts something in the ground. */
export function cropHow(plant: Plant, task: CropTask): string | null {
  const c = plant.cultivation;
  if (!c || task === 'harvest') return null;
  const out = [c.depth !== undefined && (task !== 'plant-out' || (!c.sow_indoors && !c.sow_outdoors)) ? `${length(c.depth)} deep` : '',
    ...(task === 'sow-indoors' ? [] : [c.spacing !== undefined ? `${length(c.spacing)} apart` : '', c.row_spacing !== undefined ? `${length(c.row_spacing)} between rows` : '',
      c.soil_temp !== undefined && (task === 'sow-outdoors' || !c.sow_outdoors) ? `soil at least ${c.soil_temp} °C` : ''])].filter(Boolean).join(', ');
  return out ? `${out[0]!.toUpperCase()}${out.slice(1)}.` : null;
}
/** The fields that `cropHow` reads for a step, for its certainty. */
export function cropHowFields(plant: Plant, task: CropTask): string[] {
  const c = plant.cultivation, how = cropHow(plant, task);
  if (!c || !how) return [];
  return ([['depth', ' deep'], ['spacing', ' apart'], ['row_spacing', ' between rows'], ['soil_temp', '°C']] as const).filter(([, word]) => how.includes(word)).map(([k]) => `cultivation.${k}`);
}
