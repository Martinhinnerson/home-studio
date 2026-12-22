// `home-studio do <house.yaml> <command> ...` (D1, #233): semantic architectural commands. Each one plans a batch of
// ordinary edit ops (src/cli/semantic.ts) and stages it through the same command layer as `edit`, so the reply has
// the same changes and warnings, a dry run is the default, and --write --expect REV commits with the same lock.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { commitHouse, CommitConflict } from './commit.ts';
import { recordRevision } from './inspect.ts';
import { CommandError, stageCommands } from '../app/commands.ts';
import { CliFailure } from './failure.ts';
import { planSemantic, SemanticError, SEMANTIC_EXIT } from './semantic.ts';

const help = `home-studio do <house.yaml> <command> [target] [options] [--ops | --write --expect REV]
Semantic commands: say what you want, get ordinary edit ops. Default is a dry run: the ops are staged in memory and
the reply shows them with the changes they make. --ops prints only the ops array (pipe it into \`edit\`).
--write --expect REV applies them as one batch (one undo step, like any edit).
Commands:
  centre-window <opening | wall> [--room KEY] [--add [--width W] [--sill S] [--head H]]
      centre an opening on its wall: within the face the room it sits in sees (between the walls that meet it).
      --room centres it within that room's face instead. A wall with one window centres that window; with --add,
      a new window is added centred. (center-window works too.)
      -> opening.move {centre} or opening.add
  against <item> [--room KEY] [--wall WALL] [--facing ITEM] [--gap M] [--clear M] [--along U]
      put an item with its back against a room wall, square to it and facing into the room. --facing ITEM picks the
      wall opposite that item and centres on it (a sofa facing the TV); --wall names the wall; --along U is metres
      from the wall's from end. --gap is the space behind (0), --clear the free depth required in front (0: not
      checked). The nearest free stretch along the wall is used. Things standing on the item move with it.
      -> move, turn (for it and its riders)
  match-pad [pad] [--floor ID] [--margin M]
      make a flat terrain pad match a floor: its outline the floor's outer-wall footprint plus --margin, its level the
      floor's. The floor defaults to the house's base floor; the pad to the only pad (or the only one under the floor).
      With no pad at all a new one is added.
      -> terrain.line.set {points, h} or terrain.line.add
Targets take the same ids as edit (an opening's or wall's own id, "main.walls[2].openings[0]", item ids or uids,
room keys or floor/key, pad uid or name).
JSON v1: revision, dryRun, command, ops, changes, warnings, notes (what was decided: wall, face, centre, rot ...).
Nothing to do: ops [] and notes.already.
Exit 1 I/O failure, 2 invalid input, 3 stale revision, 4 not found, 5 ambiguous (error.candidates lists the choices,
with ids: pick one and say it), 6 impossible (error.message says why; nothing changed).`;

export const DO_HELP = help;
export const VALUE_FLAGS = ['room', 'wall', 'facing', 'gap', 'clear', 'along', 'width', 'sill', 'head', 'floor', 'margin', 'expect'];

export interface DoRequest {
  file: string; command: string; target?: string; write?: boolean;
  /** The command's options by flag name, `expect` among them. */
  opts: Record<string, string>;
}

async function failure(e: unknown, status: number, file?: string): Promise<CliFailure> {
  if (e instanceof CommitConflict) status = 3;
  let code = status === 3 ? 'stale_revision' : status === 1 ? 'io_failed' : 'invalid_input';
  let candidates;
  if (e instanceof SemanticError) { code = e.code; status = SEMANTIC_EXIT[e.code]; candidates = e.candidates?.slice(0, 20); }
  let current: string | undefined;
  if (status === 3 && file) current = await readFile(file).then(b => createHash('sha256').update(b).digest('base64url'), () => undefined);
  return new CliFailure(status, { code, ...(current ? { revision: current } : {}), message: String((e as Error).message).slice(0, 400), ...(candidates ? { candidates } : {}) });
}

/** Plan a semantic command and stage its ops, committing with `write`. Throws CliFailure. */
export async function doHouse({ file, command, target, opts, write = false }: DoRequest) {
  let status = 2;
  try {
    if (write && opts.expect === undefined) throw new Error('--write requires --expect REV from inspect');
    status = 1;
    const bytes = await readFile(file);
    const text = bytes.toString('utf8');
    const revision = createHash('sha256').update(bytes).digest('base64url');
    if (opts.expect !== undefined && opts.expect !== revision) { status = 3; throw new Error('source changed. Inspect again before retrying'); }
    status = 2;
    const { expect: _e, ...planOpts } = opts;
    const plan = planSemantic(text, command, target, planOpts);
    let changes: Record<string, unknown>[] = [], warnings: string[] = [], resultRevision = revision;
    if (plan.ops.length) {
      let staged;
      try { staged = stageCommands(text, plan.ops, false); }
      catch (e) {
        if (e instanceof CommandError) throw new SemanticError('impossible', `op ${e.index} (${plan.ops[e.index]?.op}) fails: ${e.message}`);
        throw e;
      }
      changes = staged.changes; warnings = staged.warnings;
      if (write) {
        status = 1;
        recordRevision(file, text, revision);
        const updated = staged.document.toString();
        await commitHouse(file, bytes, updated);
        resultRevision = createHash('sha256').update(updated).digest('base64url');
        recordRevision(file, updated, resultRevision);
      }
    }
    return { version: 1, revision: resultRevision, dryRun: !write, units: 'm', command: plan.command, ops: plan.ops, changes, warnings: warnings.slice(0, 5), notes: plan.notes };
  } catch (e) {
    throw await failure(e, status, file);
  }
}

export async function runDo(args: string[]) {
  if (!args.length || args[0] === '--help' || args.includes('--help')) return console.log(help);
  let file: string | undefined;
  try {
    const pos: string[] = [], opts: Record<string, string> = {};
    let write = false, dry = false, opsOnly = false;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--json') continue;
      if (a === '--write') write = true;
      else if (a === '--dry-run') dry = true;
      else if (a === '--ops') opsOnly = true;
      else if (a === '--add') opts.add = '';
      else if (a.startsWith('--')) {
        const k = a.slice(2);
        if (!VALUE_FLAGS.includes(k)) throw new Error(`unknown flag ${a}. See do --help`);
        if (opts[k] !== undefined) throw new Error(`${a} given twice`);
        if (args[i + 1] === undefined || (args[i + 1].startsWith('--'))) throw new Error(`${a} needs a value`);
        opts[k] = args[++i];
      } else pos.push(a);
    }
    if (write && dry) throw new Error('--write and --dry-run exclude each other');
    if (write && opsOnly) throw new Error('--ops prints the ops only: drop --write');
    if (write && opts.expect === undefined) throw new Error('--write requires --expect REV from inspect');
    const [f, command, target, extra] = pos;
    if (!f || !command) throw new Error('expected <house.yaml> <command>. See do --help');
    if (extra !== undefined) throw new Error(`unexpected argument ${extra}`);
    file = f;
    const out = await doHouse({ file, command, target, opts, write });
    console.log(JSON.stringify(opsOnly ? out.ops : out));
  } catch (e) {
    const failed = e instanceof CliFailure ? e : await failure(e, 2, file);
    console.log(JSON.stringify(failed.body));
    process.exitCode = failed.status;
  }
}
