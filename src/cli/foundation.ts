// home-studio foundation <house.yaml> [--compare slab,piers] [--json]   (#248, F3)
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { areaRaw, displayUnits, lenRaw, lenText, rangeText, showLength, showVolume, volRaw } from '../core/display-units.ts';
import { buildings } from '../core/outbuild.ts';
import { toSite } from '../core/frame.ts';
import type { P2 } from '../core/spec.ts';
import type { Surface } from '../geom/cut-fill.ts';
import { analyseFoundation, buildingAlone, compareFoundations, FOUNDATION_TYPES, type FoundationReport, type FoundationType } from '../geom/foundation.ts';
import { plannedHouse } from '../core/part-states.ts';

const HELP = `usage: home-studio foundation <house.yaml> [--building NAME] [--compare slab,piers] [--json]
How the house meets the solved ground under its footprint (the house's \`foundation:\`, default slab): exposed foundation height
round the perimeter, cut and fill, door thresholds against the ground outside (level, step, stairs, buried), piers, and ground above
the floor inside the footprint (needs excavation). Each detached building with a \`foundation:\` of its own (its \`buildings:\` entry)
follows the house, with the concrete of them all. --compare lists strategies (${FOUNDATION_TYPES.join(', ')}) side by side. --building looks at
one detached building instead (its own foundation, else a slab). Read-only.`;

/** A bare number in metres / cubic metres (no unit word), or the length / volume with its unit in the others. */
const lenOnly = (m: number) => (displayUnits() !== 'm' ? showLength(m) : String(m));
const volOnly = (v: number) => (displayUnits() !== 'm' ? showVolume(v) : String(v));

function show(r: FoundationReport): string[] {
  const o = [`foundation ${r.type}: floor ${rangeText(r.floor.min, r.floor.max)}, footprint ${areaRaw(r.footprint.area)}`];
  o.push(`  exposed height ${rangeText(r.exposed.min, r.exposed.max)} (buried ${lenRaw(r.exposed.buriedLength)} of ${lenRaw(r.exposed.perimeter)} perimeter)`);
  o.push(`  cut ${volRaw(r.cut)}, fill ${volRaw(r.fill)}, net ${volRaw(r.net)}`);
  o.push(r.holes.needsExcavation ? `  ground above floor: ${areaRaw(r.holes.area)}, up to ${lenRaw(r.holes.maxDepth)} (needs excavation)`
    : r.holes.retained ? `  ground above floor: ${areaRaw(r.holes.area)}, up to ${lenRaw(r.holes.maxDepth)} (dug in by design: the walk-out's buried wall retains it)` : '  no ground above the floor');
  for (const d of r.doors) o.push(`  door ${d.id}: ${d.kind}, rise ${lenText(d.rise)}${d.steps ? `, ${d.steps} step(s)` : ''}${d.ramp ? `, or a ${lenRaw(d.rampLength)} ramp` : ''}`);
  for (const w of r.windows ?? []) o.push(`  window ${w.id}: ground ${lenText(w.ground - w.sill)} above the sill, ${w.well ? 'in a window well' : 'no window well'}`);
  if (r.piers) o.push(`  piers ${r.piers.count} at ~${lenRaw(r.piers.spacing)}, height ${rangeText(r.piers.min, r.piers.max)}${r.piers.short ? `, ${r.piers.short} too short` : ''}`);
  const q = r.quantities;
  o.push(`  concrete ${volRaw(q.concrete)}: slab ${areaRaw(q.slab.area)} × ${lenRaw(q.slab.thickness)} = ${volOnly(q.slab.volume)}; perimeter wall ${lenRaw(q.wall.length)} × ${lenRaw(q.wall.height)} avg (max ${lenOnly(q.wall.maxHeight)}) × ${lenRaw(q.wall.thickness)} = ${volOnly(q.wall.volume)}${q.retaining ? `; retaining wall ${lenRaw(q.retaining.length)} × ${lenRaw(q.retaining.height)} avg (max ${lenOnly(q.retaining.maxHeight)}) × ${lenRaw(q.retaining.thickness)} = ${volOnly(q.retaining.volume)}` : ''}${q.riser ? `; step risers ${lenRaw(q.riser.length)} × ${lenRaw(q.riser.thickness)} thick, up to ${lenOnly(q.riser.maxHeight)} = ${volOnly(q.riser.volume)}` : ''}${q.wells ? `; ${q.wells.count} window well(s), edges ${volOnly(q.wells.volume)}` : ''}`);
  for (const w of r.warnings) o.push(`  ! ${w}`);
  return o;
}

export function runFoundation(argv: string[]): number {
  const pos: string[] = []; let json = false, compare: string | null = null, building: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a === '--compare') compare = argv[++i] ?? '';
    else if (a === '--building') building = argv[++i] ?? '';
    else pos.push(a);
  }
  if (pos.length !== 1) { console.error(HELP); return 1; }
  try {
    const path = resolve(pos[0]);
    const l = loadHouse(readFileSync(path, 'utf8'), { dir: dirname(path), lenient: true });
    if (l.problems.length) throw new Error(`${pos[0]}: ${problemText(l.problems)}`);
    l.house = plannedHouse(l.house);      // as planned: planned parts in, what they replace out (#935)
    let house = l.house, ground: Surface | undefined, place = (p: P2): P2 => p;
    if (building !== null) {
      const names = [...buildings(l.house.floors).keys()], name = names.find((n) => n.toLowerCase() === building!.toLowerCase());
      if (!name) { console.error(`no building '${building}'; buildings: ${names.join(', ') || 'none'}`); return 2; }
      const b = buildingAlone(l.house, name);
      house = b.house; ground = b.ground; place = (p) => toSite(b.frame, p);
    }
    const what = building === null ? 'house' : 'building', placed = (r: FoundationReport) => ({ ...r, doors: r.doors.map((d) => ({ ...d, at: place(d.at) })), ...(r.windows ? { windows: r.windows.map((w) => ({ ...w, at: place(w.at) })) } : {}) });
    if (compare !== null) {
      const types = compare.split(',').map((s) => s.trim()).filter(Boolean);
      const bad = types.filter((t) => !(FOUNDATION_TYPES as string[]).includes(t));
      if (bad.length || types.length < 1) { console.error(`--compare takes strategies from ${FOUNDATION_TYPES.join(', ')}`); return 1; }
      const c = compareFoundations(house, types as FoundationType[], ground);
      if (!c) { console.error(`the ${what} has no outer walls to put a foundation under`); return 2; }
      if (json) console.log(JSON.stringify(c.rows.map(placed), null, 2)); else { console.log(c.table); for (const r of c.rows) for (const w of r.warnings) console.log(`! ${r.type}: ${w}`); }
      return 0;
    }
    const r = analyseFoundation(house, undefined, ground);
    if (!r) { console.error(`the ${what} has no outer walls to put a foundation under`); return 2; }
    // without --building: each detached building with a foundation of its own follows the house (#640)
    const own = building !== null ? [] : Object.keys(house.buildingFoundations ?? {}).flatMap((name) => {
      const b = buildingAlone(house, name), x = analyseFoundation(b.house, undefined, b.ground);
      return x ? [{ name, report: { ...x, doors: x.doors.map((d) => ({ ...d, at: toSite(b.frame, d.at) })) } }] : [];
    });
    const concrete = Math.round(own.reduce((a, b) => a + b.report.quantities.concrete, r.quantities.concrete) * 1000) / 1000;
    if (json) console.log(JSON.stringify(own.length ? { ...placed(r), buildings: own.map((b) => ({ building: b.name, ...b.report })), concreteTotal: concrete } : placed(r), null, 2));
    else console.log([...show(r), ...own.flatMap((b) => [`building ${b.name}:`, ...show(b.report).map((l) => `  ${l}`)]), ...(own.length ? [`concrete in all foundations ${volRaw(concrete)}`] : [])].join('\n'));
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
}
