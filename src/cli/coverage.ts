// home-studio coverage <house.yaml> [--floor F] [--kind motion|camera] [--threshold PCT] [--cell M] [--json]   (H5, #264)
// home-studio coverage <house.yaml> --tech wifi|wifi24|wifi5|wifi6e|zigbee|thread|radio [--measured f.json] [--png|--svg out]   (#589)
import { areaRaw, lenRaw } from '../core/display-units.ts';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { houseCoverage, type SensorKindFilter } from '../core/coverage.ts';
import { compareMeasured, measuredOf, radioCoverage, type RadioReport, type TechFilter } from '../core/radio.ts';
import { TECHS } from '../core/radio-spec.ts';
import { plannedHouse } from '../core/part-states.ts';
class CliFailure extends Error {}

const HELP = `usage: home-studio coverage <house.yaml> [--floor F] [--kind motion|camera] [--threshold PCT] [--cell M] [--json]
Per room: how much floor the motion/presence sensors (floor.motion: at, room, optional kind pir|mmwave, fov, range, facing)
and cameras (devices of kind camera: at, optional fov, range, facing) see, with walls blocking and doors open. Rooms under
--threshold (default 80) get the best wall/corner position for one more sensor. Defaults and assumptions are listed in the output.

       home-studio coverage <house.yaml> --tech wifi|wifi24|wifi5|wifi6e|zigbee|thread|radio [--floor F] [--cell M] [--weak DBM]
                            [--measured signals.json] [--png out.png | --svg out.svg] [--json]
Radio coverage estimated through walls (#589): per room the best, worst and mean level (dBm) and the share under --weak, the
weakest spots, and for Zigbee/Thread each device's parent and hop path to the coordinator/border router (flagged when there is
none above the weak level). Sources are devices of kind access_point/router (Wi-Fi), coordinator (Zigbee), border_router
(Thread), or with a radio: {tech, tx_dbm, role, power} key. --tech radio (or wifi) takes every technology (band) present.
--measured compares with signals exported from Home Assistant ({device|entity, rssi, lqi} per device; read only) and suggests
a correction. --png/--svg draws the heat map over the plan (one technology; one file per floor, -<floor> added when several).`;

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
  if (opt.tech !== undefined) return runRadio(pos[0], opt);
  for (const k of ['measured', 'png', 'svg', 'weak']) if (k in opt) throw new CliFailure(`--${k} needs --tech (radio coverage)`);
  if (opt.kind && !['motion', 'camera'].includes(opt.kind)) throw new CliFailure('--kind is motion or camera');
  const threshold = opt.threshold !== undefined ? Number(opt.threshold) : undefined, cell = opt.cell !== undefined ? Number(opt.cell) : undefined;
  if ((threshold !== undefined && !Number.isFinite(threshold)) || (cell !== undefined && !(cell >= 0.02))) throw new CliFailure('--threshold is a percentage, --cell metres (0.02 or more)');
  const file = resolve(pos[0]);
  let loaded;
  try { loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }); }
  catch (e) { throw new CliFailure(`${file}: ${e instanceof Error ? e.message : e}`); }
  if (opt.floor && !loaded.house.floors.some(f => f.id === opt.floor)) throw new CliFailure(`no floor '${opt.floor}' (${loaded.house.floors.map(f => f.id).join(', ')})`);
  const floors = houseCoverage(plannedHouse(loaded.house), { floor: opt.floor, kind: opt.kind as SensorKindFilter | undefined, threshold, cell });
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

async function load(path: string) {
  const file = resolve(path);
  try { return loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }); }
  catch (e) { throw new CliFailure(`${file}: ${e instanceof Error ? e.message : e}`); }
}

const TECH_NAME: Record<string, string> = { wifi24: 'Wi-Fi 2.4 GHz', wifi5: 'Wi-Fi 5 GHz', wifi6e: 'Wi-Fi 6 GHz', zigbee: 'Zigbee', thread: 'Thread' };

async function runRadio(path: string, opt: Record<string, string>): Promise<number> {
  const t = opt.tech;
  if (![...TECHS, 'wifi', 'radio'].includes(t)) throw new CliFailure(`--tech is one of ${[...TECHS, 'wifi', 'radio'].join(', ')}`);
  if ('kind' in opt || 'threshold' in opt) throw new CliFailure('--kind and --threshold are for sensor coverage, not --tech');
  const cell = opt.cell !== undefined ? Number(opt.cell) : undefined, weak = opt.weak !== undefined ? Number(opt.weak) : undefined;
  if (cell !== undefined && !(cell >= 0.1 && cell <= 5)) throw new CliFailure('--cell is metres, 0.1 to 5');
  if (weak !== undefined && !(weak <= -20 && weak >= -120)) throw new CliFailure('--weak is dBm, -120 to -20');
  if (opt.png !== undefined && opt.svg !== undefined) throw new CliFailure('give --png or --svg, not both');
  const loaded = await load(path), house = plannedHouse(loaded.house);
  if (opt.floor && !house.floors.some(f => f.id === opt.floor)) throw new CliFailure(`no floor '${opt.floor}' (${house.floors.map(f => f.id).join(', ')})`);
  const image = opt.png ?? opt.svg;
  const rep = radioCoverage(house, { tech: t === 'radio' ? undefined : t as TechFilter, floor: opt.floor, cell, weak, full: image !== undefined });
  let measured;
  if (opt.measured !== undefined) {
    let data: unknown;
    try { data = JSON.parse(await readFile(resolve(opt.measured), 'utf8')); }
    catch (e) { throw new CliFailure(`${opt.measured}: ${e instanceof Error ? e.message : e}`); }
    const samples = measuredOf(data);
    if (!samples.length) throw new CliFailure(`${opt.measured}: no devices with rssi or lqi (a list of {device, rssi, lqi}, {devices: [...]}, or a map by device)`);
    measured = compareMeasured(house, rep, samples);
  }
  const written: string[] = [];
  if (image !== undefined) {
    if (rep.techs.length !== 1) throw new CliFailure(`the heat map draws one technology; this house has ${rep.techs.map(x => x.tech).join(', ') || 'none'}: give --tech one of them`);
    written.push(...await heatmaps(house, rep, image, opt.png !== undefined));
  }
  if ('json' in opt) {
    const plain = { ...rep, techs: rep.techs.map(x => ({ ...x, floors: x.floors.map(({ grid, ...f }) => f) })) };
    console.log(JSON.stringify({ version: 1, kind: 'radio', ...plain, ...(measured ? { measured } : {}), ...(written.length ? { images: written } : {}) }, null, 1));
    return 0;
  }
  printRadio(rep);
  if (measured) {
    console.log('\nmodel vs measured (estimate against what Home Assistant reported):');
    for (const r of measured.rows) console.log(`  ${r.device.padEnd(28)} ${(r.tech ?? '?').padEnd(7)} model ${r.model ?? '-'} dBm  measured ${r.measured ?? '-'} dBm${r.from === 'lqi' ? ' (from LQI, rough)' : ''}  diff ${r.diff ?? '-'}${r.residual != null ? `  after correction ${r.residual}` : ''}${r.note ? `  ${r.note}` : ''}`);
    for (const s of measured.suggestions) console.log(`  -> ${s.text}`);
  }
  for (const w of written) console.log(`wrote ${w}`);
  return 0;
}

function printRadio(rep: RadioReport) {
  if (!rep.techs.length) console.log('no radios: give devices kind access_point/router, coordinator or border_router, or a radio: {tech: ...} key');
  for (const tr of rep.techs) {
    console.log(`${TECH_NAME[tr.tech]}: ${tr.sources.length} source(s), weak under ${tr.weak} dBm`);
    for (const n of tr.sources) console.log(`  ${n.id.padEnd(28)} ${n.role.padEnd(13)} ${n.floor} at ${n.at.join(',')} z ${lenRaw(n.z)}  ${n.tx} dBm${n.assumed.length ? `  (default ${n.assumed.join(', ')})` : ''}`);
    for (const f of tr.floors) {
      console.log(`  floor ${f.floor}: ${f.weakCells}/${f.cellsTotal} cells weak`);
      for (const r of f.rooms) console.log(`    ${r.room.padEnd(16)} best ${String(r.best).padStart(6)}  mean ${String(r.mean).padStart(6)}  worst ${String(r.worst).padStart(6)} dBm  ${r.weakPct ? `${r.weakPct}% weak` : 'ok'}${r.source ? `  (mostly ${r.source})` : ''}`);
      if (f.weakSpots.length) console.log(`    weakest: ${f.weakSpots.slice(0, 5).map(s => `${s.room} ${s.at.join(',')} ${s.dbm}`).join('; ')}`);
    }
    for (const c of tr.clients ?? []) console.log(`  client ${c.id.padEnd(21)} ${c.floor}: ${c.dbm ?? '-'} dBm${c.from ? ` from ${c.from}` : ''}${c.ok ? '' : '  WEAK'}`);
    if (tr.mesh) {
      console.log(`  mesh (root ${tr.mesh.root.join(', ') || 'none'}):`);
      for (const n of tr.mesh.nodes) console.log(`    ${n.id.padEnd(28)} ${n.role.padEnd(13)} ${n.ok ? `${n.hops} hop(s) ${n.path.slice(1).join(' > ') || '(root)'}${n.parentDbm != null ? `  link ${n.parentDbm} dBm` : ''}${n.weakest != null ? `  weakest ${n.weakest}` : ''}` : `NO ROUTE: ${n.note}`}`);
      for (const p of tr.mesh.problems) console.log(`  ! ${p}`);
    }
  }
  for (const s of rep.skipped) console.log(`skipped ${s}`);
  console.log('\nassumptions:');
  for (const a of rep.assumptions) console.log(`  - ${a}`);
}

async function heatmaps(house: import('../core/spec.ts').House, rep: RadioReport, out: string, png: boolean): Promise<string[]> {
  const { planPreview, rasterise, findFont } = await import('./render-plan.ts');
  const { radioHeatSvg } = await import('../export/radio-plan.ts');
  const { writeFile } = await import('node:fs/promises');
  const tr = rep.techs[0], font = findFont(), files: string[] = [];
  for (const fs of tr.floors) {
    const floor = house.floors.find(f => f.id === fs.floor)!;
    const p = planPreview(floor, { pixels: 1_200_000, font: !!font || !png });
    const overlay = radioHeatSvg(fs, tr, p.extent, rep.nodes.filter(n => n.tech === tr.tech));
    const svg = p.svg.replace(/<\/svg>$/, `${overlay}</svg>`);
    const file = tr.floors.length > 1 ? out.replace(/(\.[a-z]+)?$/i, m => `-${fs.floor}${m}`) : out;
    await writeFile(file, png ? await rasterise(svg, p.width, font) : svg);
    files.push(resolve(file));
  }
  return files;
}
