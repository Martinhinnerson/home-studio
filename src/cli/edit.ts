import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { commitHouse, CommitConflict } from './commit.ts';
import { dirname } from 'node:path';
import { renderEditPreview } from './edit-preview.ts';
import { recordRevision } from './inspect.ts';
import { CliFailure } from './failure.ts';
import { loadLegends, resolveBatch, type Resolved } from './mark-refs.ts';
import { MarkError } from './marks.ts';
import { CommandError, stageCommands } from '../app/commands.ts';
import { opList, opTopic } from './op-help.ts';
import { HouseDocument } from '../core/index.ts';
import { expandSelectBatch, SelectError } from '../core/ops/select.ts';
import { stageWithConstraints } from '../core/constraints-stage.ts';
import { houseBatchFiles } from './batch-files.ts';
import { newChecks } from '../core/house-checks.ts';
import { fitFindings } from '../core/inspect/fit.ts';
import { freeBreaks, newBreaks } from '../core/rule-check.ts';
import { parse as parseYaml } from 'yaml';

const help = `home-studio edit <house.yaml> [--expect REV] [--dry-run | --write] [--strict]
  [--preview OUT.png [--view plan|3d] [--floor ID]] [--unlock ID:QTY[,ID:QTY...] [--reconfirm]]
  [--legend FILE.marks.json]... [--image FILE] [--partial]
Read 1..100 operations (at most 64 KiB) on stdin, as a JSON or YAML list. Default is dry run.
A partial batch (home-studio ha draft ... changes --partial) is refused unless you give --partial: it does not
hold every change, and names those it lacks.
To commit, pass --write --expect REV using the revision from inspect. Cooperating
writers use a lock. Avoid concurrent external saves during the final rename.
A batch is all or nothing: a failing operation leaves the file as it was.
A change that breaks a design rule (home-studio rules) is made; JSON lists the results it added in "breaks" and first
in "warnings". --strict refuses it. Locks, confirmed measurements, a wall of no length and a file that does not load
are refused either way.
Targets: items by id; walls "floor.walls[i]" and openings "floor.walls[i].openings[j]"
(inspect --kind wall,opening); rooms by key (+ floor if the key is on two floors).
Wall and opening indexes are derived: they need --expect, and they refer to the state
after earlier operations. "as" binds a target for later operations via "@alias".
Lengths are metres or text ("90 cm", "2,4 m"). Points are [x, y] metres.
Losing a Home Assistant binding (door sensor, room area, motion) needs "drop_refs": true.
A file may start empty: house.init, then floor.add.
Numbered references (preview --marks): with --legend, a target field (id, wall, opening, room, sensor, stair,
feature, gate, refs) may be "#7", the object numbered 7 in that image. With several legends write "#7@<image>",
the first characters (6 or more) of the image's SHA-256 as the legend records it; --image FILE keeps only the
legend of exactly that file. Refused: ambiguous, another image's legend, or a house changed since it was drawn
(exit 3). A matched legend stands in for --expect on a dry run; --write still needs it. JSON gains "resolved".
Confirmed measurements (#362, docs/agent-guide.md "Certainty"): a batch that changes a quantity marked
confirmed (directly, or through a joined wall, a default ...) is refused. Only with the owner's say-so:
--unlock w1:length (or w1:all) allows it (the same as an "unlock" op in the batch); the quantity becomes
unmarked, or stays confirmed with its new value with --reconfirm.
--preview stages the batch in memory and writes OUT.png: BEFORE | AFTER side by side, same framing around the
changed ids (changed items highlighted in AFTER). Dry run only; the file is never touched. plan (default) needs
no Chrome; 3d uses headless Chrome. OUT must not exist. JSON gains a "preview" summary.
Operations by family (op names only):
${opList()}
home-studio edit --help <family|op> for fields, summaries and examples (e.g. edit --help wall, edit --help stair.add).
Example:
  echo '[{"op":"move","id":"cabinet","at":[3,2],"as":"x"},{"op":"turn","id":"@x","deg":90}]' | home-studio edit house.yaml --dry-run
JSON v1: revision, changes, warnings. Error index is zero-based (-1 for batch).
Exit 1 I/O failure, 2 invalid input, 3 stale revision (error.revision has the current one).
--json is accepted and changes nothing: output is always JSON.`;

export interface EditRequest {
  file: string; expected?: string; write?: boolean;
  preview?: string; view?: string; floor?: string;
  /** "<id>:<quantity>" a confirmed quantity this batch may change (#362); reconfirm keeps it confirmed. */
  unlock?: string[]; reconfirm?: boolean;
  /** Marks legends that "#7" references in the batch are read from (#313); `image` picks the one of that file. */
  legends?: string[]; image?: string;
  /** The operations, read only once the revision has been checked. Errors count as invalid input. */
  batch: () => Promise<unknown>;
  /** For a batch our own code builds (#642, CommandHooks.maxOps); never taken from a request. */
  maxOps?: number;
  /** Refuse a change that breaks a design rule (#914); by default it is made and named in `breaks`. */
  strict?: boolean;
}

async function failure(e: unknown, status: number, file?: string): Promise<CliFailure> {
  if (e instanceof CommitConflict) status = 3;
  if (e instanceof MarkError) status = e.code === 'stale' ? 3 : 2;
  const code = e instanceof MarkError ? 'mark_' + e.code : status === 3 ? 'stale_revision' : status === 1 ? 'io_failed' : 'invalid_input';
  const details = e instanceof CommandError ? {index:e.index,target:e.target.slice(0,128),field:e.field?.slice(0,64)} : {};
  // A stale write names the current revision so the agent can retry without another inspect.
  let current: string | undefined;
  if (status === 3 && file) current = await readFile(file).then(b => createHash('sha256').update(b).digest('base64url'), () => undefined);
  const detail = (e as { detail?: string }).detail;   // exact refs and coordinates for agents
  return new CliFailure(status, {code,...details,...(current ? {revision:current} : {}),message:String((e as Error).message).slice(0,320),...(detail ? {detail:detail.slice(0,400)} : {})});
}

/** Stage a batch on a house file, and commit it with `write`. Throws CliFailure. */
export async function editHouse({ file, expected, write = false, preview, view = 'plan', floor, batch, unlock, reconfirm, legends = [], image, maxOps, strict = false }: EditRequest) {
  let status = 1;
  try {
    status = 2;
    if (write && !expected) throw new Error('--write requires --expect REV from inspect');
    status = 1;
    const bytes = await readFile(file);
    const revision = createHash('sha256').update(bytes).digest('base64url');
    if (expected && expected !== revision) {
      status = 3;
      throw new Error('source changed. Inspect again before retrying');
    }
    recordRevision(file, bytes.toString('utf8'), revision);   // so inspect --since can diff against the state before this edit
    status = 2;
    let commands = await batch() as Parameters<typeof stageCommands>[1];
    let resolved: Resolved[] = [];
    const marked = await loadLegends(legends, image);
    ({ commands, resolved } = resolveBatch(commands, marked, revision) as { commands: typeof commands; resolved: Resolved[] });
    if (unlock?.length && Array.isArray(commands)) commands = [...commands, { op: 'unlock', quantities: unlock, ...(reconfirm ? { reconfirm: true } : {}) } as any];
    // a legend that matched proves which revision a dry run's index and derived ids belong to; --write needs --expect anyway
    const explicit = !expected && !resolved.length;
    const text = bytes.toString('utf8');
    const files = await houseBatchFiles(file, commands);   // terrain.import's heights, from the house's folder
    // select ops (#210) are planned into ordinary ops against the state the ops before them leave, in this one batch
    const back = (e: unknown, planned: unknown[], origin: number[]) => e instanceof CommandError && e.index >= 0 && e.index < origin.length && planned !== commands
      ? new CommandError(origin[e.index], e.target, selectedOp(planned, e.index) + e.message, e.field) : e;
    let expanded;
    try {
      expanded = expandSelectBatch(commands, (prefix, origin) => {
        if (!prefix.length) return HouseDocument.parse(text).raw();
        try { return stageWithConstraints(text, prefix, explicit, { maxOps, files }, !strict).document.raw(); } catch (e) { throw back(e, prefix, origin); }
      });
    } catch (e) { throw e instanceof SelectError ? new CommandError(e.index, '', e.message, e.field) : e; }
    const { ops: planned, origin, selected } = expanded;
    let staged;
    if (!planned.length && selected.length) staged = { document: HouseDocument.parse(text), changes: [], warnings: [] as string[] };   // the select ops found nothing to do
    else try { staged = stageWithConstraints(text, planned, explicit, { maxOps, files }, !strict); } catch (e) { throw back(e, planned, origin); }
    const { document, changes } = staged;
    // what this batch brought far off, or into another floor's height (#580), first: the list is cut short
    const replaced = changes.filter((c: any) => c.op === 'item.replace').map((c: any) => String(c.id));      // #724: does the new piece fit there?
    const fit = () => { try { return fitFindings(document.house({ dir: dirname(file) }), replaced, document.raw()).map((f) => `${f.ref}: ${f.reason}`); } catch { return []; } };
    const warnings = changes.length ? [...newChecks(() => HouseDocument.parse(text).raw(), document.raw(), dirname(file)), ...(replaced.length ? fit() : []), ...staged.warnings] : staged.warnings;
    // free editing (#914): the results of the house check this change added
    const breaks = strict || !changes.length ? [] : newBreaks(freeBreaks(HouseDocument.parse(text)), freeBreaks(document)).map((v) => ({ rule: v.rule, level: v.level, ref: v.ref, text: v.text }));
    // ...and as warnings first, so whoever reads only those still sees them
    const broken = breaks.slice(0, 10).map((b) => `breaks the design rule ${b.rule} (${b.level}): ${b.text}`);
    let resultRevision = revision;
    if (write) {
      status = 1;
      const updated = document.toString();
      await commitHouse(file, bytes, updated);
      resultRevision = createHash('sha256').update(updated).digest('base64url');
      recordRevision(file, updated, resultRevision);
    }
    let summary;
    if (preview) {
      status = 1;
      summary = await renderEditPreview(changes, document, { out: preview, view: view as 'plan'|'3d', floor, source: bytes.toString('utf8'), dir: dirname(file) });
    }
    return {version:1, revision:resultRevision, dryRun:!write, units:'m', changes, warnings:[...broken, ...warnings.slice(0,5)], ...(breaks.length ? {breaks:breaks.slice(0,20)} : {}), ...(resolved.length ? {resolved} : {}), ...(selected.length ? {selected} : {}), ...(summary ? {preview:{...summary, sourceBytes:bytes.length}} : {})};
  } catch (e) {
    throw await failure(e, status, file);
  }
}

const selectedOp = (planned: unknown[], i: number) => { const op = (planned[i] as any)?.op; return typeof op === 'string' ? `(planned ${op}) ` : ''; };

/** The operations of a batch file: a list, as JSON or YAML (#815). A file that says it is partial needs a yes. */
export function batchOf(text: string, partial = false): unknown {
  const v: any = /^\s*[[{"]/.test(text) ? JSON.parse(text) : parseYaml(text);
  if (!v || typeof v !== 'object' || Array.isArray(v) || v.partial !== true || !Array.isArray(v.operations)) return v;
  if (partial) return v.operations;
  const n = Array.isArray(v.not_covered) ? v.not_covered.length : 0;
  throw new Error(`this batch is partial: ${n || 'some'} change${n === 1 ? ' is' : 's are'} not in it${n ? ` (${v.not_covered.slice(0, 3).map(String).join('; ')}${n > 3 ? '; ...' : ''})` : ''}. Add --partial to use it all the same`);
}

async function readBatch(partial = false) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 65536) throw new Error('batch exceeds 64 KiB');
    chunks.push(chunk);
  }
  return batchOf(Buffer.concat(chunks).toString('utf8'), partial);
}

export async function runEdit(args: string[]) {
  if (args.length === 1 && args[0] === '--help') return console.log(help);
  if (args.length === 2 && args[0] === '--help') {
    const detail = opTopic(args[1]);
    if (detail) return console.log(detail);
    console.log(JSON.stringify(new CliFailure(2, {code:'invalid_input',message:`no op or family '${args[1].slice(0,64)}'. Families:\n${opList()}`}).body));
    process.exitCode = 2;
    return;
  }
  let file: string | undefined;
  try {
    let expected: string | undefined, dry = false, write = false;
    let preview: string | undefined, view = 'plan', floor: string | undefined, unlock: string[] | undefined, reconfirm = false, partial = false, strict = false;
    const legends: string[] = [];
    let image: string | undefined;
    for (let i=0; i<args.length; i++) {
      const arg = args[i];
      if (arg === '--json') continue;   // output is always JSON
      if (arg === '--dry-run' && !dry && !write) dry = true;
      else if (arg === '--write' && !write && !dry) write = true;
      else if (arg === '--expect' && !expected && args[i+1] && !args[i+1].startsWith('--')) expected = args[++i];
      else if (arg === '--preview' && !preview && args[i+1] && !args[i+1].startsWith('--')) preview = args[++i];
      else if (arg === '--view' && args[i+1] && !args[i+1].startsWith('--')) view = args[++i];
      else if (arg === '--floor' && !floor && args[i+1] && !args[i+1].startsWith('--')) floor = args[++i];
      else if (arg === '--unlock' && args[i+1] && !args[i+1].startsWith('--')) unlock = [...(unlock ?? []), ...args[++i].split(',').map((x) => x.trim()).filter(Boolean)];
      else if (arg === '--reconfirm' && !reconfirm) reconfirm = true;
      else if (arg === '--partial' && !partial) partial = true;
      else if (arg === '--strict' && !strict) strict = true;
      else if (arg === '--legend' && args[i+1] && !args[i+1].startsWith('--')) legends.push(args[++i]);
      else if (arg === '--image' && !image && args[i+1] && !args[i+1].startsWith('--')) image = args[++i];
      else if (!arg.startsWith('-') && !file) file = arg;
      else if (!arg.startsWith('-') && file) throw new Error(`invalid arguments: unexpected argument ${arg}. See edit --help`);
      else if (['--expect','--preview','--view','--floor','--unlock','--legend','--image'].includes(arg)) throw new Error(`invalid arguments: ${arg} needs a value, given once. See edit --help`);
      else throw new Error(`invalid arguments: unknown or repeated flag ${arg}. See edit --help`);
    }
    if (write && !expected) throw new Error('--write requires --expect REV from inspect');
    if (preview && write) throw new Error('--preview is a dry run: drop --write');
    if (preview && !preview.toLowerCase().endsWith('.png')) throw new Error('--preview needs a .png file');
    if (!preview && (floor || view !== 'plan')) throw new Error('--view and --floor need --preview');
    if (view !== 'plan' && view !== '3d') throw new Error('--view is plan or 3d');
    if (reconfirm && !unlock) throw new Error('--reconfirm needs --unlock');
    if (image && !legends.length) throw new Error('--image needs --legend');
    if (!file) throw new Error('expected a house file. See edit --help');
    console.log(JSON.stringify(await editHouse({ file, expected, write, preview, view, floor, batch: () => readBatch(partial), unlock, reconfirm, legends, image, strict })));
  } catch (e) {
    const f = e instanceof CliFailure ? e : await failure(e, 2, file);
    console.log(JSON.stringify(f.body));
    process.exitCode = f.status;
  }
}
