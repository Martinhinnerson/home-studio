// `home-studio recipe list|show|run` (P2, #311). The recipes are core/recipes; this reads the file, prints the
// same JSON as `do`, and with --write --expect REV commits the ops as one batch with the same lock.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { commitHouse, CommitConflict } from './commit.ts';
import { recordRevision } from './inspect.ts';
import { SEMANTIC_EXIT } from './semantic.ts';
import { CliFailure } from './failure.ts';
import { propose } from './proposal-store.ts';
import { proposalFailure } from './propose.ts';
import { ProposalError } from '../app/proposals.ts';
import { RecipeError, recipeInfo, recipeList, runRecipe } from '../core/recipes/index.ts';

const help = `home-studio recipe list
home-studio recipe show <name>
home-studio recipe run <house.yaml> <name> [--param value ...] [--ops | --write --expect REV | --propose --expect REV]
A recipe does a common modelling job in one checked step and gives ordinary edit ops. \`show\` lists its parameters
(units, defaults, limits), prerequisites and what it creates. Default is a dry run: the ops are staged in memory and
the reply has them, the changes they make and any new clearance or collision problems. --ops prints only the ops
array (pipe it into \`edit\`). --write --expect REV applies them as one batch (one undo step, like any edit).
A JSON parameter (measured-floor --rooms) takes its text: --rooms "$(cat rooms.json)".
--propose --expect REV stores the ops as a proposal for review (see \`propose\`) and leaves the house as it is.
JSON v1: revision, dryRun, command, ops, changes, warnings, notes, creates, problems (new ones only).
Exit 1 I/O failure, 2 invalid input, 3 stale revision, 4 not found, 5 ambiguous (error.candidates lists the choices:
pick one and say it), 6 impossible (error.message says what is missing or in the way; nothing changed).`;

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('base64url');

/** One `recipe run`, for the CLI and MCP: a dry run, written (`write`), or staged as a proposal (`stage`). */
export async function recipeRun(o: { file: string; name: string; params: Record<string, unknown>; expect?: string; write?: boolean; stage?: boolean }) {
  let status = 1;
  try {
    if ((o.write || o.stage) && o.expect === undefined) { status = 2; throw new Error(`${o.write ? '--write' : '--propose'} requires --expect REV from inspect`); }
    const bytes = await readFile(o.file);
    const text = bytes.toString('utf8');
    const revision = sha(bytes);
    if (o.expect !== undefined && o.expect !== revision) { status = 3; throw new Error('source changed. Inspect again before retrying'); }
    status = 2;
    const run = runRecipe(text, o.name, { ...o.params });
    let resultRevision = revision, proposal: string | undefined;
    status = 1;
    if (o.write) {
      recordRevision(o.file, text, revision);
      await commitHouse(o.file, bytes, run.text);
      resultRevision = sha(run.text);
      recordRevision(o.file, run.text, resultRevision);
    }
    if (o.stage) {
      const reason = [`Recipe ${run.recipe}`, ...run.creates, ...run.problems.map((p) => `new ${p.severity}: ${p.message}`)].join('. ').replace(/\s+/g, ' ').slice(0, 1000);
      proposal = (await propose(o.file, { title: `Recipe ${run.recipe}`, reason, ops: run.ops }, revision)).id;
    }
    return { run, out: { version: 1, revision: resultRevision, dryRun: !o.write, ...(proposal ? { proposal } : {}), units: 'm', command: run.recipe, ops: run.ops, changes: run.changes,
      warnings: run.warnings.slice(0, 5), notes: run.notes, creates: run.creates, problems: run.problems.slice(0, 10) } };
  } catch (e) { throw await recipeFailure(e, o.file, status); }
}

export async function recipeFailure(e: unknown, file?: string, status = 2): Promise<CliFailure> {
  if (e instanceof CliFailure) return e;
  if (e instanceof ProposalError) return proposalFailure(e, file);
  if (e instanceof CommitConflict) status = 3;
  let code: string = status === 3 ? 'stale_revision' : status === 1 ? 'io_failed' : 'invalid_input';
  let candidates;
  if (e instanceof RecipeError) { code = e.code; status = SEMANTIC_EXIT[e.code]; candidates = e.candidates?.slice(0, 20); }
  let current: string | undefined;
  if (status === 3 && file) current = await readFile(file).then(sha, () => undefined);
  return new CliFailure(status, { code, ...(current ? { revision: current } : {}), message: String((e as Error).message).slice(0, 600), ...(candidates ? { candidates } : {}) });
}

export async function runRecipeCli(args: string[]) {
  if (!args.length || args.includes('--help')) return console.log(help);
  try {
    const pos: string[] = [], params: Record<string, string> = Object.create(null);
    let write = false, dry = false, opsOnly = false, stage = false, expect: string | undefined;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--json') continue;
      if (a === '--write') write = true;
      else if (a === '--propose') stage = true;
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
      if (write || dry || stage || opsOnly || expect !== undefined || Object.keys(params).length || rest.length !== (sub === 'show' ? 1 : 0)) throw new Error(`recipe ${sub} takes ${sub === 'show' ? 'a recipe name' : 'nothing'}. See recipe --help`);
      console.log(JSON.stringify(sub === 'list' ? { version: 1, recipes: recipeList() } : { version: 1, ...recipeInfo(rest[0]) }));
      return;
    }
    if (sub !== 'run') throw new Error('expected list, show or run. See recipe --help');
    if (write && (dry || stage)) throw new Error(`--write and ${dry ? '--dry-run' : '--propose'} exclude each other`);
    if (stage && (dry || opsOnly)) throw new Error('--propose stores the proposal: drop --dry-run and --ops');
    if (write && opsOnly) throw new Error('--ops prints the ops only: drop --write');
    const [file, name, extra] = rest;
    if (!file || !name) throw new Error('expected recipe run <house.yaml> <name>. See recipe --help');
    if (extra !== undefined) throw new Error(`unexpected argument ${extra}`);
    const { run, out } = await recipeRun({ file, name, params, expect, write, stage });
    console.log(JSON.stringify(opsOnly ? run.ops : out));
  } catch (e) {
    const failure = await recipeFailure(e);
    console.log(JSON.stringify(failure.body));
    process.exitCode = failure.status;
  }
}
