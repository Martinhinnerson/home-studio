// home-studio coverage <house.yaml> [--floor F] [--kind motion|camera] [--threshold PCT] [--cell M] [--json]   (H5, #264)
import { areaRaw, lenRaw } from '../core/display-units.ts';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { houseCoverage, type SensorKindFilter } from '../core/coverage.ts';
class CliFailure extends Error {}

const HELP = `usage: home-studio coverage <house.yaml> [--floor F] [--kind motion|camera] [--threshold PCT] [--cell M] [--json]
Per room: how much floor the motion/presence sensors (floor.motion: at, room, optional kind pir|mmwave, fov, range, facing)
and cameras (devices of kind camera: at, optional fov, range, facing) see, with walls blocking and doors open. Rooms under
--threshold (default 80) get the best wall/corner position for one more sensor. Defaults and assumptions are listed in the output.`;

export async function runCoverage(argv: string[]): Promise<number> {
  try { return await run(argv); }
  catch (e) { if (e instanceof CliFailure) { console.error(e.message); return 2; } throw e; }
}

async function run(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') opt.json = '';
    else if (argv[i] === '--help') { console.log(HELP); return 0; }
    else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  if (!pos[0]) { console.log(HELP); return 1; }
  if (opt.kind && !['motion', 'camera'].includes(opt.kind)) throw new CliFailure('--kind is motion or camera');
  const threshold = opt.threshold !== undefined ? Number(opt.threshold) : undefined, cell = opt.cell !== undefined ? Number(opt.cell) : undefined;
  if ((threshold !== undefined && !Number.isFinite(threshold)) || (cell !== undefined && !(cell >= 0.02))) throw new CliFailure('--threshold is a percentage, --cell metres (0.02 or more)');
  const file = resolve(pos[0]);
  let loaded;
  try { loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }); }
  catch (e) { throw new CliFailure(`${file}: ${e instanceof Error ? e.message : e}`); }
  if (opt.floor && !loaded.house.floors.some(f => f.id === opt.floor)) throw new CliFailure(`no floor '${opt.floor}' (${loaded.house.floors.map(f => f.id).join(', ')})`);
  const floors = houseCoverage(loaded.house, { floor: opt.floor, kind: opt.kind as SensorKindFilter | undefined, threshold, cell });
  if ('json' in opt) { console.log(JSON.stringify({ version: 1, floors }, null, 1)); return 0; }
  for (const f of floors) {
    console.log(`floor ${f.floor}: ${f.sensors.length} sensor(s)`);
    for (const s of f.sensors) console.log(`  ${s.id.padEnd(24)} ${s.kind.padEnd(6)} at ${s.at.join(',')}  facing ${Math.round(s.facing)}° fov ${s.fov}° range ${lenRaw(s.range)}  sees ${areaRaw(s.covered)}${s.assumed.length ? `  (default ${s.assumed.join(', ')})` : ''}`);
    for (const s of f.skipped) console.log(`  skipped ${s}`);
    for (const r of f.rooms) {
      console.log(`  ${r.room.padEnd(16)} ${String(r.pct).padStart(5)}%  ${r.covered}/${areaRaw(r.area)}  ${r.sensors} sensor(s)${r.uncoveredCount ? `  ${r.uncoveredCount} uncovered cells` : ''}`);
      if (r.candidate) console.log(`    candidate: at ${r.candidate.at.join(',')} facing ${r.candidate.facing}° -> ${r.candidate.pct}% (+${r.candidate.gain})`);
      else if (r.pct < f.threshold) console.log('    no single position improves it');
    }
  }
  console.log('\nassumptions:');
  for (const a of floors[0]?.assumptions ?? []) console.log(`  - ${a}`);
  return 0;
}
