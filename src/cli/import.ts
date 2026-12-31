// `home-studio import` (#504): a drawing from another program becomes a new house: Live Home 3D projects (.lhzd), and a
// kitchen planner's project (.bmproj, #1031) with its room and kitchen.
import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { importLiveHome, lineText, LIVEHOME_FILE, LIVEHOME_LIMITS, LiveHomeError, type LiveHome } from '../io/livehome.ts';
import { createProject } from '../io/project.ts';
import { CommitConflict, existingFile, writeOver } from './commit.ts';
import { runKitchenImport } from './kitchen-import.ts';
import { readPlannerProject, PlannerError } from '../io/kitchen-planner.ts';
import { kitchenHouse, roomLineText } from '../io/kitchen-room.ts';

const KITCHEN_FILE = /\.bmproj$/i;

const HELP = `usage:
  home-studio import <plan.lhzd> <Name.hstudio | house.yaml> [--name NAME] [--force] [--json]
  home-studio import <plan.lhzd> --dry-run [--json]     only says what would be brought in
  home-studio import <kitchen.bmproj> <Name.hstudio | house.yaml> [--name NAME] [--force] [--json] | --dry-run
  home-studio import <kitchen.bmproj> --into <house> [--floor ID] [--near X,Y] [--replace] [--prefix P]
Makes a new house from a Live Home 3D project: floors, walls, doors, windows, rooms, roofs, garden paths, contour
lines and spot heights. It prints what was brought in, what was changed and what was left out. A name ending in .hstudio makes a project
folder; .yaml or .yml a loose house file (--force overwrites one). No measurement is marked as confirmed. Run check on the
result, then set the doors' kinds, the stairs and the furniture by hand.
A kitchen planner project (.bmproj) makes a new house of the room it was drawn in (#1031): its walls with their thickness
and height, its windows and doors, its rooms (the planner's own, or the areas the walls close in), and the kitchen in it.
With --into it is not a house: it prints the edit ops that put its cabinets into a house, for \`edit --write\` (#1025).
See import --into --help.`;

export async function runImport(argv: string[]): Promise<number> {
  if (argv.includes('--into')) return runKitchenImport(argv);
  const pos: string[] = [], flags = new Set<string>();
  let name: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--name') { name = argv[++i]; if (name === undefined) { console.error('import: --name needs a name'); return 1; } }
    else if (a.startsWith('--name=')) name = a.slice(7);
    else if (['--force', '--json', '--dry-run', '--help', '-h'].includes(a)) flags.add(a);
    else if (a.startsWith('-')) { console.error(`import: unknown flag ${a}`); return 1; }
    else pos.push(a);
  }
  if (flags.has('--help') || flags.has('-h')) { console.log(HELP); return 0; }
  const [from, target] = pos, dry = flags.has('--dry-run');
  if (!from || pos.length > 2 || (!target && !dry)) { console.error(HELP); return 1; }
  const kitchen = KITCHEN_FILE.test(from);
  if (!LIVEHOME_FILE.test(from) && !kitchen) { console.error(`import: ${from} is not a Live Home 3D project (.lhzd) or a kitchen planner project (.bmproj)`); return 1; }
  try {
    if ((await stat(from)).size > (kitchen ? 64 << 20 : LIVEHOME_LIMITS.maxBytes)) throw kitchen ? new PlannerError('the file is too big for a kitchen planner project') : new LiveHomeError('big');
    const made: Made = kitchen ? fromKitchen(await readFile(from, 'utf8'), name ?? basename(from).replace(KITCHEN_FILE, ''))
      : fromLiveHome(await importLiveHome(new Uint8Array(await readFile(from)), { name: name ?? basename(from).replace(LIVEHOME_FILE, '') }));
    let path: string | null = null;
    if (!dry && target && /\.ya?ml$/i.test(target)) {
      const file = resolve(target), old = await existingFile(file);
      if (old && !flags.has('--force')) { console.error(`import: ${target} already exists (--force overwrites it)`); return 2; }
      await mkdir(dirname(file), { recursive: true });
      await writeOver(file, old, made.text);
      path = file;
    } else if (!dry && target) {
      path = (await createProject(/\.hstudio$/i.test(target) ? target : `${target}.hstudio`, { name: made.name, houseText: made.text })).root;
    }
    say(made, path, flags.has('--json'));
    return 0;
  } catch (e) {
    console.error(`import: ${e instanceof Error ? e.message : e}`);
    return e instanceof CommitConflict ? 3 : e instanceof LiveHomeError || e instanceof PlannerError ? 1 : 2;
  }
}

const HEADS = { in: 'Brought in', changed: 'Changed on the way', out: 'Left out' } as const;
/** A new house and what was said about it: each line with its words in English. */
interface Made { text: string; name: string; report: { part: 'in' | 'changed' | 'out'; key: string; n?: number; text: string }[] }
const fromLiveHome = (m: LiveHome): Made => ({ text: m.text, name: m.name, report: m.report.map((l) => ({ ...l, text: lineText(l) })) });
function fromKitchen(text: string, name: string): Made {
  const m = kitchenHouse(readPlannerProject(text), { name });
  return { text: m.text, name: m.name, report: [...m.report.map((l) => ({ ...l, text: roomLineText(l) })), ...m.left.map((s) => ({ part: 'out' as const, key: 'kitchen', text: s }))] };
}

function say(made: Made, path: string | null, json: boolean): void {
  if (json) {
    console.log(JSON.stringify({ path, name: made.name, report: made.report }, null, 2));
    return;
  }
  console.log(path ? `created ${path}` : 'dry run: nothing was written');
  for (const part of ['in', 'changed', 'out'] as const) {
    const lines = made.report.filter((l) => l.part === part);
    if (lines.length) console.log(`${HEADS[part]}:\n${lines.map((l) => `  ${l.text}`).join('\n')}`);
  }
}
