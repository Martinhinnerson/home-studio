// `home-studio recipe list|show|run` (P2, #311). The recipes are core/recipes; this reads the file, prints the
// same JSON as `do`, and with --write --expect REV commits the ops as one batch with the same lock.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { commitHouse, CommitConflict } from './commit.ts';
import { recordRevision } from './inspect.ts';
import { SEMANTIC_EXIT } from './semantic.ts';
import { RecipeError, recipeInfo, recipeList, runRecipe } from '../core/recipes/index.ts';

const help = `home-studio recipe list
home-studio recipe show <name>
home-studio recipe run <house.yaml> <name> [--param value ...] [--ops | --write --expect REV]
A recipe does a common modelling job in one checked step and gives ordinary edit ops. \`show\` lists its parameters
(units, defaults, limits), prerequisites and what it creates. Default is a dry run: the ops are staged in memory and
the reply has them, the changes they make and any new clearance or collision problems. --ops prints only the ops
array (pipe it into \`edit\`). --write --expect REV applies them as one batch (one undo step, like any edit).
JSON v1: revision, dryRun, command, ops, changes, warnings, notes, creates, problems (new ones only).
Exit 1 I/O failure, 2 invalid input, 3 stale revision, 4 not found, 5 ambiguous (error.candidates lists the choices:
pick one and say it), 6 impossible (error.message says what is missing or in the way; nothing changed).`;

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('base64url');

export async function runRecipeCli(args: string[]) {
  if (!args.length || args.includes('--help')) return console.log(help);
  let status = 2;
  let file: string | undefined;
  try {
    const pos: string[] = [], params: Record<string, string> = Object.create(null);
    let write = false, dry = false, opsOnly = false, expect: string | undefined;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--json') continue;
      if (a === '--write') write = true;
      else if (a === '--dry-run') dry = true;
      else if (a === '--ops') opsOnly = true;
      else if (a.startsWith('--')) {
        const k = a.slice(2);
        if (args[i + 1] === undefined || args[i + 1].startsWith('--')) throw new Error(`${a} needs a value`);
        if (k === 'expect' ? expect !== undefined : k in params) throw new Error(`${a} given twice`);
        if (k === 'expect') expect = args[++i]; else params[k] = args[++i];
      } else pos.push(a);
    }
    const [sub, ...rest] = pos;
    if (sub === 'list' || sub === 'show') {
      if (write || dry || opsOnly || expect !== undefined || Object.keys(params).length || rest.length !== (sub === 'show' ? 1 : 0)) throw new Error(`recipe ${sub} takes ${sub === 'show' ? 'a recipe name' : 'nothing'}. See recipe --help`);
      console.log(JSON.stringify(sub === 'list' ? { version: 1, recipes: recipeList() } : { version: 1, ...recipeInfo(rest[0]) }));
      return;
    }
    if (sub !== 'run') throw new Error('expected list, show or run. See recipe --help');
    if (write && dry) throw new Error('--write and --dry-run exclude each other');
    if (write && opsOnly) throw new Error('--ops prints the ops only: drop --write');
    if (write && expect === undefined) throw new Error('--write requires --expect REV from inspect');
    const [f, name, extra] = rest;
    if (!f || !name) throw new Error('expected recipe run <house.yaml> <name>. See recipe --help');
    if (extra !== undefined) throw new Error(`unexpected argument ${extra}`);
    file = f;
    status = 1;
    const bytes = await readFile(file);
    const text = bytes.toString('utf8');
    const revision = sha(bytes);
    if (expect !== undefined && expect !== revision) { status = 3; throw new Error('source changed. Inspect again before retrying'); }
    status = 2;
    const run = runRecipe(text, name, { ...params });
    if (opsOnly) { console.log(JSON.stringify(run.ops)); return; }
    let resultRevision = revision;
    if (write) {
      status = 1;
      recordRevision(file, text, revision);
      await commitHouse(file, bytes, run.text);
      resultRevision = sha(run.text);
      recordRevision(file, run.text, resultRevision);
    }
    console.log(JSON.stringify({ version: 1, revision: resultRevision, dryRun: !write, units: 'm', command: run.recipe, ops: run.ops, changes: run.changes,
      warnings: run.warnings.slice(0, 5), notes: run.notes, creates: run.creates, problems: run.problems.slice(0, 10) }));
  } catch (e) {
    if (e instanceof CommitConflict) status = 3;
    let code = status === 3 ? 'stale_revision' : status === 1 ? 'io_failed' : 'invalid_input';
    let candidates;
    if (e instanceof RecipeError) { code = e.code; status = SEMANTIC_EXIT[e.code]; candidates = e.candidates?.slice(0, 20); }
    let current: string | undefined;
    if (status === 3 && file) current = await readFile(file).then(sha, () => undefined);
    console.log(JSON.stringify({ version: 1, error: { code, ...(current ? { revision: current } : {}), message: String((e as Error).message).slice(0, 600), ...(candidates ? { candidates } : {}) } }));
    process.exitCode = status;
  }
}
