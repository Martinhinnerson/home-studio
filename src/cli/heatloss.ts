// home-studio heatloss <house.yaml> [--room R] [--outdoor -18] [--indoor 21] [--ach 0.5] [--history f.json] [--json]   (#591)
// A heat-loss estimate per room at a design temperature: transmission per element and ventilation, with what was
// assumed. Logic: core/heatloss.ts (estimate, history fit) and core/heat-spec.ts (U-values). Never contacts Home Assistant.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { heatLoss, heatText, historyFit, roomMatches, type HistoryFit, type HistorySample } from '../core/heatloss.ts';
import { plannedHouse } from '../core/part-states.ts';

const HELP = `usage: home-studio heatloss <house.yaml> [--room R] [--outdoor T] [--indoor T] [--ach N] [--history f.json] [--json]
A heat-loss estimate per heated room at a design temperature difference: each element facing the outside, the ground
or an unheated room (walls less their openings, windows, doors, the roof or ceiling to a cold attic, the floor on the
ground or over unheated space) as area × U × ΔT, plus ventilation (air changes/h × volume × 0.33 W/m³K). Per room:
W, W/m² and each element's share; then the whole house (W, W/m², W/K) and which values were assumed.
U-values: an element's u, layers or construction, the floor's buildup, heat.constructions by kind, else a default
(marked *). Settings: the house file's heat: section (docs/format.md, Heat loss).
A floor with above: closed has a heated neighbour over it: that ceiling is counted as no loss, and the output says so.
A lowest floor with below: closed has one under it: that floor is counted as no loss, the same way.
  --room R       only this room (floor/key, key or name)
  --outdoor T    design outdoor temperature, °C (default heat.outdoor, else -18); "0F" for °F
  --indoor T     indoor temperature for every heated room, °C (default heat.indoor or per room, else 21)
  --ach N        air changes per hour for every room (default heat.ach or per room, else 0.5)
  --history F    compare with temperature history in a JSON file: [{t, outdoor, rooms: {room or sensor: °C}, power?}]
                 (power: heating W for the whole house). Read from the file only; Home Assistant is never contacted.
  --json         machine-readable
Lengths and areas follow --display-units (ft-in and ft also show °F and W/ft²).`;

/** A temperature typed on the command line: °C, or °F with an F suffix. */
export function parseTemp(v: string): number | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(°?\s*([CcFf]))?\s*$/.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  return m[3] && m[3].toLowerCase() === 'f' ? ((n - 32) * 5) / 9 : n;
}

function fitText(f: HistoryFit): string {
  const out = [`History: ${f.samples} samples over ${f.hours} h, ${f.meanOutdoor} °C outdoors on average`];
  for (const r of f.rooms) if (r.samples) out.push(`  ${r.ref.padEnd(28)} ${String(r.meanIndoor).padStart(5)} °C  ΔT ${String(r.meanDeltaT).padStart(5)} K  model ${r.modelWatts} W`);
  out.push(`  model: ${f.model.meanWatts} W on average, ${f.model.kWh} kWh over the period`);
  if (f.measured) out.push(`  heating: ${f.measured.meanWatts} W on average, ${f.measured.kWh} kWh; measured/model ${f.measured.ratio}, fit slope ${f.measured.slope}, r² ${f.measured.r2}`);
  out.push(`  ${f.note}`);
  if (f.unmatched.length) out.push(`  not a room or sensor of this house: ${f.unmatched.join(', ')}`);
  return out.join('\n');
}

export async function runHeatloss(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--json') json = true;
    else if (['--room', '--outdoor', '--indoor', '--ach', '--history'].includes(a)) opt[a.slice(2)] = argv[++i] ?? '';
    else if (a.startsWith('--')) { console.error(`unknown option ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (!pos[0]) { console.error(HELP); return 1; }
  const temp = (k: 'outdoor' | 'indoor') => {
    if (opt[k] === undefined) return undefined;
    const t = parseTemp(opt[k]);
    if (t === null) throw new Error(`--${k}: a temperature such as -18 or 0F, got '${opt[k]}'`);
    return t;
  };
  try {
    const file = resolve(pos[0]);
    const loaded = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true });
    if (loaded.problems.length) console.error(`${pos[0]}: ${problemText(loaded.problems)}`);
    loaded.house = plannedHouse(loaded.house);      // as planned: planned parts in, what they replace out (#935)
    let ach: number | undefined;
    if (opt.ach !== undefined) { ach = Number(opt.ach); if (!Number.isFinite(ach) || ach < 0) throw new Error(`--ach: air changes per hour, 0 or more, got '${opt.ach}'`); }
    const est = heatLoss(loaded.house, { outdoor: temp('outdoor'), indoor: temp('indoor'), ach, room: opt.room });
    if (opt.room && !est.rooms.length) {
      const all = heatLoss(loaded.house, { outdoor: temp('outdoor') });
      const unheated = all.unheated.find((u) => roomMatches({ ref: u.ref, key: u.ref.split('/')[1], name: u.name }, opt.room!));
      throw new Error(unheated ? `${opt.room} is unheated (${unheated.why})` : `no heated room '${opt.room}' (${all.rooms.map((r) => r.ref).join(', ')})`);
    }
    let fit: HistoryFit | undefined;
    if (opt.history) {
      const samples = JSON.parse(await readFile(resolve(opt.history), 'utf8')) as HistorySample[];
      if (!Array.isArray(samples)) throw new Error(`--history: a JSON list of {t, outdoor, rooms, power?}`);
      fit = historyFit(est, samples);
    }
    if (json) console.log(JSON.stringify(fit ? { ...est, history: fit } : est, null, 2));
    else console.log(heatText(est) + (fit ? `\n\n${fitText(fit)}` : ''));
    return 0;
  } catch (e) { console.error((e as Error).message); return 2; }
}
