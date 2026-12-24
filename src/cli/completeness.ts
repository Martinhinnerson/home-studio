// home-studio completeness <house.yaml> --snapshot f.json [--json]   (O3, #318)
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { completeness, completenessText } from '../core/completeness.ts';
import { modelFromHouse } from '../core/home-graph-model.ts';

const HELP = `usage: home-studio completeness <house.yaml> --snapshot f.json [--json]
How complete the house is as a digital twin of the home, per category (lamps, motion, leak, climate, switches, media, cameras,
windows, doors, rooms, HA areas, devices): modelled things bound to HA, unbound, unresolved (bound to an entity or area the snapshot
no longer has), excluded, HA-only (in HA, bound by nothing in the house), ambiguous matches; an overall % and the top 5 next steps.
Mark a window, door, room, lamp or device that has no HA twin with \`ha: none\` in the house file: it counts as complete, and is
never reported as missing (an unbound one is). Reads files only; never contacts Home Assistant or writes the house.`;

/** The report for a house file and one snapshot file (shared with the MCP `knowledge` tool). Throws on an unloadable house. */
export async function completenessOf(file: string, snapshotFile: string) {
  const bytes = await readFile(file);
  const loaded = loadHouse(bytes.toString('utf8'), { dir: dirname(file), lenient: true });
  if (loaded.problems.length) throw new Error(`${file}: ${problemText(loaded.problems)}`);
  const model = modelFromHouse(loaded.house, loaded.document.raw(), createHash('sha256').update(bytes).digest('base64url'));
  return completeness(model, JSON.parse(await readFile(snapshotFile, 'utf8')), loaded.document.raw());
}

export async function runCompleteness(argv: string[]): Promise<number> {
  const pos: string[] = []; let snapshot = '', json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') json = true;
    else if (a === '--help') { console.log(HELP); return 0; }
    else if (a === '--snapshot') snapshot = argv[++i] ?? '';
    else if (a.startsWith('-')) { console.error(`completeness: unknown flag ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (pos.length !== 1 || !snapshot) { console.error(HELP); return 1; }
  try {
    const report = await completenessOf(resolve(pos[0]), resolve(snapshot));
    console.log(json ? JSON.stringify(report, null, 1) : completenessText(report));
    return 0;
  } catch (e) { console.error(e instanceof Error ? e.message : e); return 1; }
}
