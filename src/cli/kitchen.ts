// home-studio kitchen <house.yaml> (#939): what each kitchen run consists of: its cabinets left to right, counted by kind
// and width, and the worktop and plinth they need. Logic: core/kitchen-run.ts; the runs are built with kitchen.* commands.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { kitchenParts, kitchenPartsText, kitchenRuns } from '../core/kitchen-run.ts';

const HELP = `usage: home-studio kitchen <house.yaml> [--run NAME] [--floor ID] [--json]
The parts list of each kitchen run (kitchen_unit entries with run: <name>, docs/format.md, Kitchen builder): the base,
tall and wall cabinets left to right as seen from the front with their kind, width and options, the same ones counted,
the worktop (over the base cabinets, one piece per stretch between tall cabinets) and the plinth. Cabinets that are not a
standard width or stand out of line are noted. Build or change a run with the kitchen.* commands (edit --help).
  --run NAME    only that run      --floor ID   only runs on that floor      --json   machine output`;

export async function runKitchen(argv: string[]): Promise<number> {
  const pos: string[] = [];
  let run = '', floor = '', json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a === '--json') json = true;
    else if (a === '--run' || a === '--floor') { const v = argv[++i]; if (!v) { console.error(`${a} needs a value`); return 1; } if (a === '--run') run = v; else floor = v; }
    else if (a.startsWith('--')) { console.error(`unknown flag ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (pos.length !== 1) { console.error(HELP); return 1; }
  try {
    const path = resolve(pos[0]!);
    const l = loadHouse(readFileSync(path, 'utf8'), { dir: dirname(path), lenient: true });
    if (l.problems.length) throw new Error(`${pos[0]}: ${problemText(l.problems)}`);
    const raw = l.document.raw();
    const runs = kitchenRuns(raw).filter((r) => (!run || r.name === run) && (!floor || r.floor === floor));
    const parts = runs.map((r) => kitchenParts(raw, r));
    if (json) console.log(JSON.stringify(parts, null, 2));
    else if (!parts.length) console.log(run ? `no kitchen run '${run}'` : 'no kitchen runs (kitchen_unit entries with run: <name>; kitchen.add makes one)');
    else console.log(parts.map(kitchenPartsText).join('\n\n'));
    return run && !parts.length ? 1 : 0;
  } catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
}
