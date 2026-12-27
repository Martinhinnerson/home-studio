// The planting brush's logic without a page (#448): the plant kinds and mixes it offers, the command a painted
// stroke becomes, what that command will grow (for the live preview) and the erase commands of an eraser stroke.
// Everything grows through the core's own generator (src/geom/planting.ts), so the preview is what the file gets.

import type { EditCommand } from './commands.ts';
import type { House, P2 } from '../core/spec.ts';
import { planting, type Planting } from '../core/plantings.ts';
import { normalize } from '../core/normalize.ts';
import { obstacles, plantInstances, type Obstacles, type PlantInstance } from '../geom/planting.ts';
import { simplifyLine, thin, type XY } from '../geom/freehand.ts';
import { msg, t } from './i18n.ts';

export type Mix = { species: string; weight: number }[];

export const SPECIES_LABELS: Record<string, string> = {
  shrub: msg('Shrubs'), grass: msg('Ornamental grass'), boxwood: msg('Boxwood'), column: msg('Column shrubs'),
  tree: msg('Trees'), birch: msg('Birches'), conifer: msg('Spruces'), pine: msg('Pines'),
};

export interface Preset { id: string; label: string; mix: Mix }
const one = (species: string): Preset => ({ id: species, label: SPECIES_LABELS[species]!, mix: [{ species, weight: 1 }] });
const blend = (id: string, label: string, ...parts: [string, number][]): Preset => ({ id, label, mix: parts.map(([species, weight]) => ({ species, weight })) });

export const PRESETS: Preset[] = [
  one('shrub'), one('grass'), one('boxwood'), one('column'), one('tree'), one('birch'), one('conifer'), one('pine'),
  blend('shrubs-grass', msg('Shrubs and grasses'), ['shrub', 3], ['grass', 1]),
  blend('mixed-shrubs', msg('Mixed shrubs'), ['shrub', 2], ['boxwood', 1], ['column', 1]),
  blend('mixed-trees', msg('Mixed trees'), ['tree', 1], ['birch', 1], ['conifer', 1]),
];

/** The preset a mix is, or null (a mix of its own). */
export function presetOf(mix: Mix): Preset | null {
  const key = (m: Mix) => m.map((p) => `${p.species}:${p.weight}`).sort().join(',');
  return PRESETS.find((p) => key(p.mix) === key(mix)) ?? null;
}

export const mixName = (mix: Mix): string => t(presetOf(mix)?.label ?? msg('Own mix'));

/** What a planting is called in lists and headings. */
export const plantingTitle = (p: { name?: unknown; mix: Mix }): string => String(p.name ?? mixName(p.mix));

/** The file's keys for a mix: one species is `species`, several are `mix`. */
export const mixFields = (mix: Mix): { species: string } | { mix: Mix } =>
  mix.length === 1 ? { species: mix[0]!.species } : { mix: mix.map((m) => ({ ...m })) };

export interface Brush { mix: Mix; width: number; density: number }

export const isPlantingPath = (path: readonly (string | number)[]): boolean => path[0] === 'site' && path[1] === 'plantings' && typeof path[2] === 'number';

/** The first free `planting-n`. */
export function nextId(list: readonly { id?: unknown }[]): string {
  let n = list.length + 1;
  while (list.some((p) => p?.id === `planting-${n}`)) n++;
  return `planting-${n}`;
}

const seedOf = (id: string) => [...id].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) | 0, 7) & 0xffff;
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** The pointer's samples as a stroke worth keeping in the file: few points, to the millimetre. */
export function strokePoints(samples: readonly P2[]): P2[] {
  if (!samples.length) return [];
  const all = thin(samples as XY[], 0.05);
  const last = samples[samples.length - 1]!;
  if (all.length > 1) all[all.length - 1] = [last[0], last[1]];
  return simplifyLine(all, 0.08).map(([x, y]) => [r3(x), r3(y)] as P2);
}

/** The command one painted stroke is. */
export function strokeCommand(id: string, brush: Brush, points: P2[]): EditCommand {
  return { op: 'planting.add', id, ...mixFields(brush.mix), stroke: points, width: brush.width, density: brush.density, seed: seedOf(id) } as EditCommand;
}

export interface Grown {
  planting: Planting;
  instances: PlantInstance[];
  left: number;             // places left empty because something is there
  warning?: string;
}

/** Nothing in the way, not even the plot's edge. */
const OPEN: Obstacles = { hard: [], house: [], plants: [], plot: [-1e9, -1e9, 1e9, 1e9] };

/** What a painted stroke will grow to. */
export function previewStroke(house: House, id: string, brush: Brush, points: P2[], obs: Obstacles = obstacles(house)): Grown {
  const p = planting({ id, ...mixFields(brush.mix), area: { stroke: points, width: brush.width }, density: brush.density, seed: seedOf(id) },
    'site.plantings[0]', (m) => { throw new Error(m); });
  return grown(house, p, obs);
}

export function grown(house: House, p: Planting, obs: Obstacles = obstacles(house)): Grown {
  const r = plantInstances(house, p, obs);
  const open = plantInstances(house, { ...p, overrides: {} }, OPEN);
  return { planting: p, instances: r.instances, left: Math.max(0, open.generated.length - r.generated.length), ...(r.warning ? { warning: r.warning } : {}) };
}

/** Points no more than `step` apart along a line. */
export function along(points: readonly P2[], step: number): P2[] {
  const out: P2[] = points.length ? [points[0]!] : [];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!, [bx, by] = points[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 1; k <= n; k++) out.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]);
  }
  return out;
}

export interface Erasing { commands: EditCommand[]; hits: PlantInstance[] }

/** The eraser brush along a stroke: planting.erase where a circle of `radius` still reaches plants, and
 *  planting.delete for a planting with none left. */
export function eraseStroke(house: House, points: readonly P2[], radius: number, obs: Obstacles = obstacles(house)): Erasing {
  const commands: EditCommand[] = [], hits: PlantInstance[] = [];
  const spots = along(points, radius / 2).map(([x, y]) => [r3(x), r3(y)] as P2);
  for (const p of house.site.plantings ?? []) {
    let rest = plantInstances(house, p, obs).instances;
    const own: EditCommand[] = [];
    for (const at of spots) {
      const hit = rest.filter((g) => Math.hypot(g.at[0] - at[0], g.at[1] - at[1]) <= radius);
      if (!hit.length) continue;
      own.push({ op: 'planting.erase', id: p.id, at, radius } as EditCommand);
      hits.push(...hit);
      rest = rest.filter((g) => !hit.includes(g));
    }
    if (own.length) commands.push(...(rest.length ? own : [{ op: 'planting.delete', id: p.id } as EditCommand]));
  }
  return { commands, hits };
}

const houses = new WeakMap<object, { revision: number; house: House | null }>();
/** The house as the document is now. The editor's own (ed.house) is as last built, a moment behind an edit. */
export function houseNow(ed: { doc: { raw(): unknown } | null; revision: number; house: House | null }): House | null {
  if (!ed.doc) return null;
  let c = houses.get(ed.doc);
  if (!c || c.revision !== ed.revision) {
    let house = ed.house;
    try { house = normalize(ed.doc.raw() as any); } catch { /* a file with an error: the last good house */ }
    houses.set(ed.doc, c = { revision: ed.revision, house });
  }
  return c.house;
}

const grownFor = new WeakMap<House, Grown[]>();
/** Every planting's plants, grown once for each state of the house. */
export function allPlants(house: House): Grown[] {
  let g = grownFor.get(house);
  if (!g) {
    const obs = obstacles(house);
    grownFor.set(house, g = (house.site.plantings ?? []).map((p) => grown(house, p, obs)));
  }
  return g;
}

/** The planting with a plant at p (within the plant's spread or `tol` metres), its index in the file; else -1. */
export function plantingAt(house: House, p: P2, tol: number): number {
  let best = -1, bd = Infinity;
  allPlants(house).forEach((g, i) => {
    for (const q of g.instances) {
      const d = Math.hypot(p[0] - q.at[0], p[1] - q.at[1]) - Math.max(q.r, tol);
      if (d <= 0 && d < bd) { bd = d; best = i; }
    }
  });
  return best;
}
