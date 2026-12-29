// home-studio audio <house.yaml> [--floor F] [--room R] [--states f.json] [--json]   (Q3, #325)
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse } from '../core/index.ts';
import { houseAudio, reportedLines, reportedStates, type Blocker } from '../core/audio.ts';
import { plannedHouse } from '../core/part-states.ts';

class CliFailure extends Error {}

const HELP = `usage: home-studio audio <house.yaml> [--floor F] [--room R] [--states f.json] [--json]
Per listening position (device kind: listening: at, height, facing): angle, distance and blocked path to each speaker
(kind: speaker: at, height, facing, pair, role, entity), and per stereo pair the included angle (ideal ~60°), time offset
and level difference. All of it is an ESTIMATE. --states reads media_player states and lists them separately.
Draw it: drawing <house> --floor F --audio --out x.png`;

export async function runAudio(argv: string[]): Promise<number> {
  try { return await run(argv); }
  catch (e) { if (e instanceof CliFailure) { console.error(e.message); return 2; } throw e; }
}

const who = (b: Blocker) => b.kind === 'wall' ? `wall ${b.id}` : `item ${b.name ?? b.id}`;

async function run(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') opt.json = '';
    else if (argv[i] === '--help') { console.log(HELP); return 0; }
    else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  if (!pos[0]) { console.log(HELP); return 1; }
  const file = resolve(pos[0]);
  let loaded;
  try { loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }); }
  catch (e) { throw new CliFailure(`${file}: ${e instanceof Error ? e.message : e}`); }
  const house = plannedHouse(loaded.house);      // as planned: planned parts in, what they replace out (#935)
  if (opt.floor && !house.floors.some(f => f.id === opt.floor)) throw new CliFailure(`no floor '${opt.floor}' (${house.floors.map(f => f.id).join(', ')})`);
  const report = houseAudio(house, { floor: opt.floor || undefined, room: opt.room || undefined });
  if (opt.states !== undefined) {
    if (!opt.states) throw new CliFailure('--states needs a JSON file');
    let json: unknown;
    try { json = JSON.parse(await readFile(resolve(opt.states), 'utf8')); }
    catch (e) { throw new CliFailure(`--states ${opt.states}: ${e instanceof Error ? e.message : e}`); }
    report.reported = reportedStates(house, json);
  }
  if ('json' in opt) { console.log(JSON.stringify(report, null, 1)); return 0; }

  const est = report.estimates;
  console.log(`ESTIMATES (from the plan, not measurements)`);
  if (!est.floors.length) console.log('  no speakers or listening positions (devices with kind: speaker / kind: listening)');
  for (const f of est.floors) {
    console.log(`floor ${f.floor}: ${f.speakers.length} speaker(s), ${f.listening.length} listening position(s)`);
    for (const s of f.skipped) console.log(`  skipped ${s}`);
    for (const l of f.listening) {
      console.log(`  ${l.id} at ${l.at.join(',')} h ${l.height} m${l.room ? ` in ${l.room}` : ''}, facing ${l.facing == null ? '-' : Math.round(l.facing) + '°'}${l.facingAssumed ? ' (assumed)' : ''}`);
      if (!l.speakers.length) console.log('    no speaker in this room');
      for (const s of l.speakers) {
        const side = Math.abs(s.angle) < 0.5 ? 'ahead' : s.angle > 0 ? 'left' : 'right';
        console.log(`    ${s.speaker.padEnd(18)} ${String(s.distance).padStart(5)} m  ${String(Math.abs(s.angle)).padStart(5)}° ${side.padEnd(5)}  off-axis ${s.offAxis == null ? '-' : s.offAxis + '°'}  ${s.blocked ? `BLOCKED by ${who(s.blockedBy!)}` : 'clear'}`);
      }
      for (const p of l.pairs) {
        console.log(`    pair ${p.pair}: included angle ${p.includedAngle}° (ideal ~60°), L/R distance difference ${p.distanceDiff} m = ${p.timeOffsetMs} ms, level difference ${p.levelDiffDb} dB${p.nearer === 'equal' ? '' : ` (${p.nearer} nearer)`}${p.blocked ? ', a path is blocked' : ''}${p.swapped ? ' — WARNING: left/right swapped for this seat (the left speaker is on your right)' : ''}`);
      }
    }
  }
  if (report.reported) { console.log(''); for (const line of reportedLines(report.reported)) console.log(line); }
  console.log('\nassumptions:');
  for (const a of est.assumptions) console.log(`  - ${a}`);
  return 0;
}
