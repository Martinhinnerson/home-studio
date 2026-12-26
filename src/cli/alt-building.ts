// `alt compare <house> --building X a [b]` (#687): the comparison of one building's floors and rooms, with its
// figures and the owner's limits on it (geom/building-figures.ts). The building 'house' is the main house.
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parse } from 'yaml';
import { takeOnto } from '../core/adopt.ts';
import { AltError } from '../core/alternatives.ts';
import { compareAlts, comparisonTable, metricsOf, type Costs, type Row } from '../core/compare-alts.ts';
import { loadHouse } from '../core/index.ts';
import { buildingFigures, buildingLabel, buildingNames, checkLimits, type BuildingFigures, type LimitResult } from '../geom/building-figures.ts';
import { plotSide } from '../geom/plot-side.ts';
import { altText, loadAlt } from './alt.ts';
import { violationsOf } from './query.ts';

function entry(house: string, text: string, building: string | null, costs?: Costs) {
  const loaded = loadHouse(text, { dir: dirname(house), lenient: true });
  const floors = loaded.house.floors.filter((f) => (f.building ?? null) === building);
  const ids = new Set(floors.map((f) => f.id));
  const v = violationsOf(loaded).filter((m) => ids.has(m.floor)).reduce((s, m) => s + (m.overlaps?.length ?? 0) + (m.doors?.length ?? 0) + (m.outside?.length ?? 0) + (m.inWalls?.length ?? 0) + (m.walls?.length ?? 0), 0);
  const limits = building === null ? [] : checkLimits(loaded.house).filter((l) =>
    loaded.house.site.limits!.find((x) => x.name === l.name)!.buildings.includes(building) || l.findings.some((f) => f.buildings.includes(building)));
  return { names: buildingNames(loaded.house), metrics: metricsOf({ ...loaded.house, floors }, v, costs), figures: buildingFigures(loaded.house, building), limits, side: (edge: number) => plotSide(loaded.house.site.parcel?.outline ?? [], edge, loaded.house.site.geo?.north ?? 0) };
}

function figureRows(all: { figures: BuildingFigures | null; side: (edge: number) => string }[]): Row[] {
  const scalars = all.map(({ figures: f, side }): Record<string, number | null> => (!f ? {} : {
    'gross area m2': f.grossArea, [`footprint${f.eavesCounted ? ' with eaves' : ''} m2`]: f.footprint,
    'ground level m': f.ground?.level ?? null, 'ridge height m': f.ridgeHeight, 'eaves height m': f.eavesHeight,
    ...Object.fromEntries(f.distances.map((d) => [`to ${buildingLabel(d.building)} m`, d.distance])),
    ...Object.fromEntries((f.edges ?? []).flatMap((e) => [[`to plot side ${side(e.edge)} m`, e.distance], ...(e.setback ? [[`  short of ${e.setback} m setback`, e.short]] : [])])),
  }));
  return [...new Set(scalars.flatMap((s) => Object.keys(s)))].map((metric) => {
    const values = scalars.map((s) => s[metric] ?? null);
    return { metric, values, deltas: values.map((v, i) => (i && v !== null && values[0] !== null ? Math.round((v - values[0]!) * 1000) / 1000 : null)) };
  });
}

const limitLines = (name: string, limits: LimitResult[]) => limits.flatMap((l) => [
  `${name}: limit ${l.name} ${l.status === 'met' ? 'met' : l.status === 'not-met' ? 'NOT met' : 'cannot be checked'}`,
  ...l.findings.map((f) => `  ${f.message}`),
]);

export async function compareBuilding(house: string, given: string, names: string[], costsFile?: string) {
  const current = (await readFile(house)).toString('utf8');
  const costs = costsFile ? parse(await readFile(costsFile, 'utf8')) as Costs : undefined;
  const probe = buildingNames(loadHouse(current, { dir: dirname(house), lenient: true }).house);
  const building = given === 'house' && !probe.includes('house') ? null : given;
  const notes: string[] = [];
  const entries = [{ name: 'base', ...entry(house, current, building, costs) }];
  for (const n of names) {
    const a = await loadAlt(house, n);
    let text = altText(a);
    const m = takeOnto(a, text, current);
    if (m.mode === 'conflict') notes.push(`${n}: conflicts with edits since its base; compared as it was made`);
    else if (m.mode === 'rebased') text = m.text!;
    entries.push({ name: n, ...entry(house, text, building, costs) });
  }
  if (entries.every((e) => !e.figures)) {
    const have = [...new Set(entries.flatMap((e) => e.names))].map((b) => b ?? 'house');
    throw new AltError(`there is no building '${given}'; the buildings are ${have.join(', ')}`, 'not_found');
  }
  for (const e of entries) {
    if (!e.figures) notes.push(`${e.name}: has no building ${given}`);
    for (const u of e.figures?.unknown ?? []) notes.push(`${e.name}: not known, ${u}`);
    const g = e.figures?.ground;
    if (g) notes.push(`${e.name}: heights from the ${g.used === 'written' ? 'level written on the limit' : g.used === 'average' ? 'average ground under it' : 'ground'}, ${g.level} m`);
  }
  const comparison = compareAlts(entries);
  comparison.rows.push(...figureRows(entries));
  const by = <T>(f: (e: (typeof entries)[number]) => T) => Object.fromEntries(entries.map((e) => [e.name, f(e)]));
  return {
    building: building ?? 'house', comparison, metrics: by((e) => e.metrics), figures: by((e) => e.figures), limits: by((e) => e.limits), notes,
    text: [comparisonTable(comparison), ...entries.flatMap((e) => limitLines(e.name, e.limits)), ...notes].join('\n'),
  };
}
