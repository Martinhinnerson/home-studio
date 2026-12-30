// `home-studio import` (#504): a drawing from another program becomes a new house. So far Live Home 3D projects (.lhzd).
import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { importLiveHome, lineText, LIVEHOME_FILE, LIVEHOME_LIMITS, LiveHomeError, type LiveHome } from '../io/livehome.ts';
import { createProject } from '../io/project.ts';
import { CommitConflict, existingFile, writeOver } from './commit.ts';
import { runKitchenImport } from './kitchen-import.ts';

const HELP = `usage:
  home-studio import <plan.lhzd> <Name.hstudio | house.yaml> [--name NAME] [--force] [--json]
  home-studio import <plan.lhzd> --dry-run [--json]     only says what would be brought in
  home-studio import <kitchen.bmproj> --into <house> [--floor ID] [--near X,Y] [--replace] [--prefix P]
Makes a new house from a Live Home 3D project: floors, walls, doors, windows, rooms, roofs, garden paths, contour
lines and spot heights. It prints what was brought in, what was changed and what was left out. A name ending in .hstudio makes a project
folder; .yaml or .yml a loose house file (--force overwrites one). No measurement is marked as confirmed. Run check on the
result, then set the doors' kinds, the stairs and the furniture by hand.
A kitchen planner project (.bmproj, #1025) is not a house: --into prints the edit ops that put its cabinets into a house,
for \`edit --write\`. See import --into --help.`;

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
  if (!LIVEHOME_FILE.test(from)) { console.error(`import: ${from} is not a Live Home 3D project (.lhzd)`); return 1; }
  try {
    if ((await stat(from)).size > LIVEHOME_LIMITS.maxBytes) throw new LiveHomeError('big');
    const made = await importLiveHome(new Uint8Array(await readFile(from)), { name: name ?? basename(from).replace(LIVEHOME_FILE, '') });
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
    return e instanceof CommitConflict ? 3 : e instanceof LiveHomeError ? 1 : 2;
  }
}

const HEADS = { in: 'Brought in', changed: 'Changed on the way', out: 'Left out' } as const;
function say(made: LiveHome, path: string | null, json: boolean): void {
  if (json) {
    console.log(JSON.stringify({ path, name: made.name, report: made.report.map((l) => ({ ...l, text: lineText(l) })) }, null, 2));
    return;
  }
  console.log(path ? `created ${path}` : 'dry run: nothing was written');
  for (const part of ['in', 'changed', 'out'] as const) {
    const lines = made.report.filter((l) => l.part === part);
    if (lines.length) console.log(`${HEADS[part]}:\n${lines.map((l) => `  ${lineText(l)}`).join('\n')}`);
  }
}
