// home-studio entities <house.yaml> [--snapshot f.json] [--target dir:<path>] [--json]  (K8, #285)
// Lists the opt-in model-derived HA entities. Reads files only (a snapshot file, a local publish target); never contacts HA.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { derivedPayload, exceptRooms } from '../core/derived-entities.ts';
import { loadHouse, problemText } from '../core/index.ts';
import { deployedManifest } from '../io/publish-flow.ts';
import { parseTarget } from '../io/publish-target.ts';

const HELP = `usage: home-studio entities <house.yaml> [--snapshot f.json] [--target dir:<path>] [--json]
Lists the entities the house's \`ha_entities:\` block opts into (none by default): unique_id, state, unit, availability, provenance.
--snapshot: a K1 snapshot file, for the open-window counts. --target: a local publish target, for the deployed revision.`;

export async function runEntities(argv: string[], print: (s: string) => void = (s) => console.log(s)): Promise<number> {
  const pos: string[] = [], o: Record<string, string> = {}; let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help' || a === '-h') { print(HELP); return 0; }
    else if (a.startsWith('--')) o[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (!pos[0]) { print(HELP); return 1; }
  try {
    const path = resolve(pos[0]), loaded = loadHouse(await readFile(path, 'utf8'), { dir: dirname(path), lenient: true });
    if (loaded.problems.length) { print(`${path}: ${problemText(loaded.problems)}`); return 2; }
    const snapshot = o.snapshot ? JSON.parse(await readFile(resolve(o.snapshot), 'utf8')) : null;
    const m = o.target ? await deployedManifest(parseTarget(o.target)) : null;
    const published = m ? { version: m.version, buildId: m.buildId, at: m.at } : null;
    const p = derivedPayload(loaded.house, loaded.document.raw(), { snapshot, published, now: o.now });
    if (json) { print(JSON.stringify(p, null, 2)); return 0; }
    for (const u of exceptRooms(loaded.house).unmatched) print(`ha_entities.except_rooms: ${u} names no room`);
    if (!p.entities.length) { print('no entities: the house has no ha_entities block (opt-in)'); return 0; }
    print([`revision ${p.revision}`, ...p.entities.map((e) => `${e.unique_id}  ${e.state ?? '-'}${e.unit_of_measurement ? ' ' + e.unit_of_measurement : ''}  ${e.availability.available ? 'available' : 'unavailable: ' + e.availability.reason}  (${e.name})`)].join('\n'));
    return 0;
  } catch (e) { print(e instanceof Error ? e.message : String(e)); return 1; }
}
