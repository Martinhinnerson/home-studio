// home-studio sensors <house.yaml> list|preview [--snapshot f.json] [--now ISO] [--json]  (O5, #320)
// Spatially calculated sensors (`ha_sensors:`). Reads files only; never contacts HA.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { evaluateSensor, resolveSensor, statesOf } from '../core/spatial-sensors.ts';

const HELP = `usage: home-studio sensors <house.yaml> list|preview [--snapshot f.json] [--now ISO] [--json]
list: the definitions and the entities each reads (unbound things are listed). preview: current values from a snapshot file;
inputs without a usable state are listed as missing, and a sensor with no usable input is unavailable (never 0).`;

export async function runSensors(argv: string[], print: (s: string) => void = (s) => console.log(s)): Promise<number> {
  const pos: string[] = [], o: Record<string, string> = {}; let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') { print(HELP); return 0; }
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  const [file, sub] = pos;
  if (!file || (sub !== 'list' && sub !== 'preview')) { print(HELP); return 1; }
  try {
    const path = resolve(file), loaded = loadHouse(await readFile(path, 'utf8'), { dir: dirname(path), lenient: true });
    if (loaded.problems.length) { print(`${path}: ${problemText(loaded.problems)}`); return 2; }
    const defs = loaded.house.ha_sensors ?? [];
    if (!defs.length) { print('no sensors: the house has no ha_sensors block (opt-in)'); return 0; }
    const resolved = defs.map((d) => resolveSensor(loaded.house, loaded.document.raw(), d));
    if (sub === 'list') {
      if (json) { print(JSON.stringify(resolved.map((r) => ({ id: r.def.id, name: r.def.name, publish: !!r.def.publish, formula: r.formula, inputs: r.inputs.map((i) => i.entity), filter_inputs: r.filterInputs, unbound: r.unbound, unbound_rooms: r.unboundRooms })), null, 2)); return 0; }
      print(resolved.map((r) => `${r.def.id}  ${r.formula}${r.def.publish ? '  [publish]' : ''}  ${r.inputs.length} input${r.inputs.length === 1 ? '' : 's'}: ${r.inputs.map((i) => i.entity).join(', ') || '-'}`
        + (r.unbound.length ? `\n  unbound: ${r.unbound.join(', ')}` : '') + (r.unboundRooms.length ? `\n  rooms without occupancy entity: ${r.unboundRooms.join(', ')}` : '')).join('\n'));
      return 0;
    }
    const snapshot = o.snapshot ? JSON.parse(await readFile(resolve(o.snapshot), 'utf8')) : null;
    const states = statesOf(snapshot);
    const values = resolved.map((r) => evaluateSensor(r, states, o.now));
    if (json) { print(JSON.stringify(values, null, 2)); return 0; }
    print(values.map((v, i) => `${v.id}  ${v.available ? v.state : 'unavailable'}${v.available && v.unit ? ' ' + v.unit : ''}${v.reason ? `  (${v.reason})` : ''}`
      + `  used ${v.used.length}${v.missing.length ? `, missing: ${v.missing.join(', ')}` : ''}${v.unbound.length ? `, unbound: ${v.unbound.join(', ')}` : ''}  [${resolved[i].def.name}]`).join('\n'));
    return 0;
  } catch (e) { print(e instanceof Error ? e.message : String(e)); return 1; }
}
