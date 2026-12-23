// home-studio playback <history.json> [--at TIME] [--tz ZONE] [--changes] [--json]
// E5 (#243): a debug entry point for read-only historical playback. Reads a history file (the answer of
// GET /api/ha/history: {start, end, history}) and prints every entity's state at a time, or the list of changes.
// Never opens Home Assistant and never sends anything.
import { readFile } from 'node:fs/promises';
import { Playback, formatInstant, type Gap, type History } from '../core/playback.ts';

const HELP = `usage: home-studio playback <history.json> [--at TIME] [--tz ZONE] [--changes] [--json]
Reads a history file, the answer of GET /api/ha/history ({start, end, history: {entity: [{state, at}]}}, optional
gaps: [{start, end}]), and prints each entity's state at --at (an ISO time; default the window start) in the HA time
zone --tz (default UTC), with the previous and next recorded change. Missing data shows as unknown, never
interpolated. --changes lists every change instead. Exit 1 I/O, 2 invalid input.`;

export async function runPlayback(argv: string[], print: (s: string) => void = (s) => console.log(s)): Promise<number> {
  const pos: string[] = [], opt: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json' || a === '--changes' || a === '--help' || a === '-h') opt[a.replace(/^-+/, '')] = true;
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (opt.help || opt.h) { print(HELP); return 0; }
  if (pos.length !== 1) { print(HELP); return 2; }
  let data: { start?: string; end?: string; history?: History; gaps?: Gap[] };
  try { data = JSON.parse(await readFile(pos[0], 'utf8')); } catch (e) { print(`cannot read ${pos[0]}: ${(e as Error).message}`); return 1; }
  const tz = typeof opt.tz === 'string' ? opt.tz : 'UTC';
  let p: Playback;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    if (!data.history || typeof data.history !== 'object') throw new Error('the file has no history');
    p = new Playback(data.history, { start: data.start ?? '', end: data.end ?? '', gaps: data.gaps });
    if (typeof opt.at === 'string') p.seek(opt.at);
  } catch (e) { print((e as Error).message); return 2; }
  const f = (t: number) => formatInstant(t, tz);

  if (opt.changes) {
    if (opt.json) print(JSON.stringify({ timeZone: tz, changes: p.changes.map(f) }, null, 2));
    else for (const t of p.changes) print(`${f(t)}  ${p.entities.filter((id) => p.stateOf(id, t).since === t).map((id) => `${id}=${p.stateOf(id, t).state}`).join(' ')}`);
    return 0;
  }
  const at = p.position;
  const prev = [...p.changes].reverse().find((t) => t < at), next = p.changes.find((t) => t > at);
  const states = Object.fromEntries(p.entities.map((id) => { const s = p.stateOf(id, at); return [id, { state: s.state, since: f(s.since), known: s.known }]; }));
  if (opt.json) { print(JSON.stringify({ timeZone: tz, at: f(at), previous: prev === undefined ? null : f(prev), next: next === undefined ? null : f(next), states }, null, 2)); return 0; }
  print(`at ${f(at)} (${tz})  previous ${prev === undefined ? '-' : f(prev)}  next ${next === undefined ? '-' : f(next)}`);
  for (const [id, s] of Object.entries(states)) print(`  ${id.padEnd(40)} ${s.state.padEnd(12)} since ${s.since}${s.known ? '' : '  (no data)'}`);
  return 0;
}
