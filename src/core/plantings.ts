// site.plantings (#254, roadmap F9): areas planted by a brush. Each is a species (or a weighted mix), an area
// (an outline, or a brush stroke with a width), a spacing, a density and a seed; the plants themselves are not in
// the file but generated at build time (src/geom/planting.ts), so the same file always grows the same garden.
// Single plants are changed through `overrides`, keyed by the instance's stable index: removed, or moved,
// rescaled or another species. This reads the file's list into Planting with every default filled in.

import type { P2 } from './spec.ts';
import { plantKeysProblem } from './plant-identity.ts';
import { selfCrossing } from '../geom/opening-shapes.ts';

/** What a species is built as: an existing garden thing (tree or bush) with its shape and radius. */
export const SPECIES: Record<string, { type: 'tree' | 'bush'; shape: string; r: number }> = {
  tree: { type: 'tree', shape: 'round', r: 1.3 },
  birch: { type: 'tree', shape: 'birch', r: 1.0 },
  conifer: { type: 'tree', shape: 'conifer', r: 0.9 },
  pine: { type: 'tree', shape: 'pine', r: 1.2 },
  shrub: { type: 'bush', shape: 'clump', r: 0.5 },
  boxwood: { type: 'bush', shape: 'ball', r: 0.35 },
  grass: { type: 'bush', shape: 'grass', r: 0.3 },
  column: { type: 'bush', shape: 'column', r: 0.3 },
};

/** Years a plant takes from planting to its species' mature size (#326's simulated growth; a guess per kind, overridden
 *  by an item's `mature_years`). Keyed by species, garden shape or type. */
export const MATURE_YEARS: Record<string, number> = {
  tree: 25, round: 25, birch: 20, conifer: 30, pine: 40, shrub: 5, clump: 5, boxwood: 8, ball: 8, grass: 2, column: 10, bush: 5, hedge: 8,
};
export function matureYears(type: string, shape?: string): number { return MATURE_YEARS[shape ?? ''] ?? MATURE_YEARS[type] ?? 15; }

export interface PlantingOverride { removed?: true; at?: P2; scale?: number; species?: string }

export interface Planting {
  id: string;
  src: string;              // "site.plantings[0]"
  name?: string;
  mix: { species: string; weight: number }[];
  area?: P2[];              // an outline
  stroke?: { points: P2[]; width: number };   // or a brush stroke
  spacing: number;          // metres between plants (default: the largest species' spread)
  density: number;          // 0-1: the share of places that get a plant
  seed: number;
  jitter: number;           // 0-1: how far a plant may stray from its grid place, in spacings (0.35)
  scale_range: [number, number];
  /** When it was planted (a year or YYYY-MM-DD): a simulated season grows it from then (#326). */
  planted?: string;
  /** Which plant they are (#1014): never how they are drawn, which `mix` says. */
  plant?: string;
  cultivar?: string;
  overrides: Record<number, PlantingOverride>;
}

export const PLANTING_KEYS = ['id', 'name', 'species', 'mix', 'area', 'spacing', 'density', 'seed', 'jitter', 'scale_range', 'overrides', 'plant', 'cultivar', 'planted'];

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function points(v: unknown, min: number, where: string, fail: (m: string) => never): P2[] {
  if (!Array.isArray(v) || v.some((p) => !Array.isArray(p) || p.length !== 2 || !isNum(p[0]) || !isNum(p[1]))) fail(`${where} is a list of [x, y] in metres`);
  if ((v as unknown[]).length < min) fail(`${where} needs at least ${min} points`);
  return (v as number[][]).map((p) => [p[0], p[1]] as P2);
}

function species(v: unknown, where: string, fail: (m: string) => never): string {
  if (typeof v !== 'string' || !SPECIES[v]) fail(`${where} is one of ${Object.keys(SPECIES).join(', ')}, not ${JSON.stringify(v)}`);
  return v as string;
}

/** One planting from the file. */
export function planting(e: unknown, src: string, fail0: (m: string) => never): Planting {
  if (!isObj(e)) fail0(`${src}: must be a mapping {id, species, area, spacing ...}`);
  const fail = (m: string): never => fail0(`${src}: ${m}`);
  for (const k of Object.keys(e)) if (!PLANTING_KEYS.includes(k)) fail(`'${k}' is not a key of a planting (${PLANTING_KEYS.join(', ')})`);
  if (typeof e.id !== 'string' || !e.id) fail('id must be a non-empty string');
  if ((e.species === undefined) === (e.mix === undefined)) fail('give species or mix: [{species, weight}]');
  const mix = e.species !== undefined ? [{ species: species(e.species, 'species', fail), weight: 1 }]
    : !Array.isArray(e.mix) || !e.mix.length ? fail('mix is a list of {species, weight}')
    : (e.mix as unknown[]).map((m, i) => {
      if (!isObj(m)) fail(`mix[${i}] is {species, weight}`);
      const w = (m as any).weight ?? 1;
      if (!isNum(w) || w <= 0) fail(`mix[${i}].weight must be a number above 0`);
      return { species: species((m as any).species, `mix[${i}].species`, fail), weight: w as number };
    });
  const out: Planting = {
    id: e.id, src, mix, spacing: 0, density: 1, seed: 0, jitter: 0.35, scale_range: [0.85, 1.15], overrides: {},
    ...(typeof e.name === 'string' && e.name ? { name: e.name } : {}),
  };
  if (Array.isArray(e.area)) {
    out.area = points(e.area, 3, 'area', fail);
    if (selfCrossing(out.area)) fail('area: the outline crosses itself');
  } else if (isObj(e.area) && e.area.stroke !== undefined) {
    const width = e.area.width ?? 1;
    if (!isNum(width) || width <= 0) fail('area.width must be a number above 0');
    out.stroke = { points: points(e.area.stroke, 1, 'area.stroke', fail), width };
  } else fail('area is an outline [[x, y] ...] or a brush stroke {stroke: [[x, y] ...], width}');
  const num = (k: 'spacing' | 'density' | 'seed' | 'jitter', lo: number, hi: number) => {
    if (e[k] === undefined || e[k] === null) return;
    if (!isNum(e[k]) || e[k] < lo || e[k] > hi) fail(`${k} must be a number from ${lo} to ${hi}, got ${JSON.stringify(e[k])}`);
    out[k] = e[k];
  };
  num('spacing', 0.05, 100); num('density', 0, 1); num('seed', -1e9, 1e9); num('jitter', 0, 1);
  out.seed = Math.trunc(out.seed);
  if (!out.spacing) out.spacing = Math.round(Math.max(...mix.map((m) => SPECIES[m.species].r)) * 2.2 * 100) / 100;
  if (e.scale_range !== undefined) {
    const s = e.scale_range;
    if (!Array.isArray(s) || s.length !== 2 || !isNum(s[0]) || !isNum(s[1]) || s[0] <= 0 || s[1] < s[0]) fail('scale_range is [min, max], 0 < min <= max');
    out.scale_range = [s[0], s[1]];
  }
  const why = plantKeysProblem(e, ['plant', 'cultivar']);
  if (why) fail(why.message);
  if (e.plant) out.plant = e.plant;
  if (e.cultivar) out.cultivar = e.cultivar;
  if (e.planted !== undefined && e.planted !== null) {
    if (!/^\d{4}(-\d\d(-\d\d)?)?$/.test(String(e.planted))) fail('planted is a year or a date YYYY-MM-DD');
    out.planted = String(e.planted);
  }
  if (e.overrides !== undefined && e.overrides !== null) {
    if (!isObj(e.overrides)) fail('overrides is a mapping {<index>: {removed: true} | {at, scale, species}}');
    for (const [k, o] of Object.entries(e.overrides as Record<string, any>)) {
      const where = `overrides.${k}`;
      if (!/^\d+$/.test(k)) fail(`${where}: the key is an instance index (a whole number)`);
      if (!isObj(o)) fail(`${where} is {removed: true} or {at, scale, species}`);
      const v: PlantingOverride = {};
      for (const kk of Object.keys(o)) if (!['removed', 'at', 'scale', 'species'].includes(kk)) fail(`${where}: '${kk}' is not a key (removed, at, scale, species)`);
      if (o.removed !== undefined) { if (o.removed !== true) fail(`${where}.removed is true`); v.removed = true; }
      if (o.at !== undefined) v.at = points([o.at], 1, `${where}.at`, fail)[0];
      if (o.scale !== undefined) { if (!isNum(o.scale) || o.scale <= 0) fail(`${where}.scale must be a number above 0`); v.scale = o.scale; }
      if (o.species !== undefined) v.species = species(o.species, `${where}.species`, fail);
      out.overrides[Number(k)] = v;
    }
  }
  return out;
}

/** site.plantings, read; ids must be unique. */
export function plantings(list: unknown, fail0: (m: string) => never): Planting[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) fail0('site.plantings: must be a list of plantings ({id, species, area, spacing ...})');
  const out = list.map((e, i) => planting(e, `site.plantings[${i}]`, fail0));
  const seen = new Set<string>();
  for (const p of out) { if (seen.has(p.id)) fail0(`${p.src}: the id '${p.id}' is used twice`); seen.add(p.id); }
  return out;
}
