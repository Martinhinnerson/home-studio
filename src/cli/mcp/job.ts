// One `mcp` tool call in its own process: the server can kill it to cancel, however busy it is, and nothing the
// shared code prints can reach the protocol stream. Reads {tool, args, root} on stdin, writes the result on stdout.
// The work is the CLI's own functions, so results and errors are the CLI's.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliFailure } from '../failure.ts';
import { inspect, inspectFailure } from '../inspect.ts';
import { query, queryFailure } from '../query.ts';
import { healthOf } from '../health.ts';
import { runPreview } from '../preview.ts';
import { editHouse } from '../edit.ts';
import { doHouse, DO_HELP, VALUE_FLAGS } from '../do.ts';
import { COMMANDS } from '../../app/commands.ts';
import { dispatch, parseArgs, proposalFailure } from '../propose.ts';
import { withPhotoRules } from '../../agent/photos.ts';
import { AgentFailure } from '../../agent/provider.ts';
import { recipeFailure, recipeRun } from '../recipe.ts';
import { recipeInfo, recipeList } from '../../core/recipes/index.ts';
import { adoptTrial, compareTrialSet, discardTrials, listTrialSets, parseLayouts, proposeTrial, runTrials, trialFailure, trialReportText } from '../trial.ts';
import { checkAltDir, checkProposalDir, dataPath, housePath, imagePath } from './paths.ts';
import { browses, CHANGE, invalid, writes } from './tools.ts';

export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/png' };
export interface Result { content: Content[]; isError?: boolean }
/** `legendDir`: the server's own temporary folder for the legends of this session's marked previews. */
export interface Job { tool: string; args: Record<string, any>; root: string; legendDir?: string }

/** Characters of text one call returns. */
export const PAGE = 16_000;
const MAX_PIXELS = 1_000_000, ISO_MS = 120_000, MAX_LEGENDS = 8, MAX_LAYOUT_BYTES = 256 << 10;
/** A legend of this session, as a marked preview names it: the start of its image's hash. */
const HANDLE = /^@([A-Za-z0-9_-]{12})$/;

const invalidInput = (message: string) => new CliFailure(2, { code: 'invalid_input', message: message.slice(0, 400) });
const text = (value: unknown): Content => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });

function page(value: unknown, offset = 0, rest?: string): Content[] {
  const all = typeof value === 'string' ? value : JSON.stringify(value);
  if (offset < 0 || (offset && offset >= all.length)) throw invalidInput(`offset is past the end (${all.length} characters)`);
  const end = Math.min(all.length, offset + PAGE);
  if (!offset && end === all.length) return [text(all)];
  return [text(all.slice(offset, end)), text(end === all.length ? `[end: characters ${offset}-${end} of ${all.length}]`
    : `[truncated: characters ${offset}-${end} of ${all.length}. ${rest ?? `Repeat the call with "offset": ${end} for more, or narrow it.`}]`)];
}

/** `--key value` pairs for a CLI parser. A value can never pass for a flag. */
function flags(args: Record<string, unknown>, keys: string[]): string[] {
  return keys.flatMap((k) => (args[k] === undefined ? [] : [`--${k}`, String(args[k])]));
}

async function image(make: (out: string) => Promise<object>): Promise<Content[]> {
  const dir = await mkdtemp(join(tmpdir(), 'home-studio-mcp-'));
  try {
    const out = join(dir, 'view.png');
    const { file: _file, ms: _ms, legend, ...summary } = await make(out) as Record<string, unknown>;
    // the legend file beside the temporary image goes with it; a handle to the session's copy stays
    if (typeof legend === 'string' && HANDLE.test(legend)) summary.legend = legend;
    return [{ type: 'image', data: (await readFile(out)).toString('base64'), mimeType: 'image/png' }, text(summary)];
  } finally { await rm(dir, { recursive: true, force: true }); }
}

function help(topic: string): string {
  if (topic === 'do') return DO_HELP;
  if (topic === 'ops') return 'Operations (dry_run {help: "<op>"} shows an example). A target may be "#7" from a marked preview, with legends=[its legend or a *.marks.json]:\n' + COMMANDS.map((c) => `${c.op}: ${c.fields.join(',')}`).join('\n');
  const c = COMMANDS.find((x) => x.op === topic);
  if (!c) throw invalidInput(`no op '${topic}'. help: "ops" lists them`);
  return `${c.op}: ${c.summary}\nfields: ${c.fields.join(', ')}\n${c.example}`;
}

function doOptions(spec: Record<string, any>, expect?: string): Record<string, string> {
  const wrong = invalid(CHANGE.do, spec, 'do');
  if (wrong) throw invalidInput(wrong);
  const opts: Record<string, string> = expect === undefined ? {} : { expect };
  for (const [k, v] of Object.entries(spec.options ?? {})) {
    if (k === 'add') { if (v) opts.add = ''; continue; }
    if (k === 'expect' || !VALUE_FLAGS.includes(k)) throw invalidInput(`unknown do option '${k}'. help: "do" lists them`);
    if (typeof v !== 'string' && typeof v !== 'number') throw invalidInput(`do option '${k}' must be a string or number`);
    opts[k] = String(v);
  }
  return opts;
}

/** The legend files a dry_run or apply names: a handle of this session's, or a file inside the folder. */
async function legendFiles({ args, root, legendDir }: Job): Promise<{ legends: string[]; image?: string }> {
  const names: string[] = args.legends ?? [];
  if (args.image !== undefined && !names.length) throw invalidInput('image needs legends');
  if (!names.length) return { legends: [] };
  if (args.ops === undefined) throw invalidInput('legends go with ops');
  if (names.length > MAX_LEGENDS) throw invalidInput(`at most ${MAX_LEGENDS} legends`);
  const legends: string[] = [];
  for (const name of names) {
    const handle = HANDLE.exec(name)?.[1];
    if (!handle) { legends.push(await dataPath(root, name)); continue; }
    const file = legendDir && join(legendDir, handle + '.marks.json');
    if (!file || !await Bun.file(file).exists()) throw new CliFailure(1, { code: 'read_failed', message: `no legend ${name} in this session: preview with marks again` });
    legends.push(file);
  }
  return { legends, image: args.image === undefined ? undefined : await imagePath(root, args.image) };
}

/** dry_run and apply: ops or a semantic command, on the same code as `edit` and `do`. */
async function change(job: Job): Promise<Content[]> {
  const { args, root } = job, write = job.tool === 'apply';
  if (args.help !== undefined) return page(help(args.help), args.offset);
  if ((args.ops === undefined) === (args.do === undefined)) throw invalidInput('give exactly one of ops and do');
  if (write && !args.expect) throw invalidInput('--write requires --expect REV from inspect');
  if (args.ops !== undefined && Buffer.byteLength(JSON.stringify(args.ops)) > 65536) throw invalidInput('batch exceeds 64 KiB');
  if (args.floor !== undefined && !args.preview) throw invalidInput('floor needs preview');
  const file = await housePath(root, args.house, write), refs = await legendFiles(job);
  const rest = write ? `The change is written; do not repeat it. inspect {"since": "${args.expect}"} shows it.` : undefined;
  let done: any, ops = args.ops;
  if (args.do) {
    done = await doHouse({ file, command: args.do.command, target: args.do.target, opts: doOptions(args.do, args.expect), write });
    ops = done.ops;
  }
  if (!args.preview) return page(done ?? await editHouse({ file, expected: args.expect, write, ...refs, batch: async () => ops }), args.offset, rest);
  if (done && !ops.length) return page(done, args.offset);
  let edited: any;
  const [picture] = await image(async (out) => {
    // a `do` plan was made from the revision it reports: preview exactly that one
    edited = await editHouse({ file, expected: args.expect ?? done?.revision, preview: out, floor: args.floor, ...refs, batch: async () => ops });
    return edited.preview;
  });
  const { file: _file, ms: _ms, ...preview } = edited.preview;
  return [picture, ...page(done ? { ...done, preview } : { ...edited, preview }, args.offset)];
}

/** `home-studio propose`, from the same parser and code. Its `status` is in the output (ok, groups), not an error. */
async function proposals(args: Record<string, any>, root: string): Promise<Content[]> {
  const { id } = args, { action } = args;
  // Models send the floor they were looking at, or preview=true, along with create: neither changes what is stored.
  if (action === 'create') args = { ...args, floor: undefined, preview: undefined };
  const file = await housePath(root, args.house, action === 'accept' || action === 'undo');
  await checkProposalDir(root, file);
  if (action === 'accept' && !args.expect) throw invalidInput('accept needs expect: the current revision from inspect');
  if ((args.proposal !== undefined) !== (action === 'create')) throw invalidInput('proposal={...} goes with action create, and only that; show and check take the stored id');
  if (args.preview && action !== 'show') throw invalidInput('preview is for show');
  if (args.proposal !== undefined && Buffer.byteLength(JSON.stringify(args.proposal)) > 65536) throw invalidInput('the proposal exceeds 64 KiB');
  // a chat that plans from photos (#403) starts this server with these rules: narrower proposals, new things guessed
  if (action === 'create' && process.env.HOME_STUDIO_PROPOSAL_RULES === 'photos') {
    try { args = { ...args, proposal: withPhotoRules(args.proposal) }; }
    catch (e) { throw e instanceof AgentFailure ? new CliFailure(2, { code: 'invalid_input', message: e.message.slice(0, 1200) }) : e; }
  }
  const argv = [file, action, ...(id === undefined ? [] : [id]), ...flags(args, ['expect', 'groups', 'note', 'floor']),
    ...(['all', 'ops', 'rebase', 'drop_refs'] as const).flatMap((k) => (args[k] ? [`--${k.replace('_', '-')}`] : []))];
  const run = async (more: string[] = []) => {
    try { return (await dispatch(parseArgs([...argv, ...more]), async () => args.proposal)).out; }
    catch (e) { throw await proposalFailure(e, file); }
  };
  const out = (value: object) => page({ version: 1, ...value }, args.offset, writes('proposal', args) ? 'It is done; do not repeat it. proposal {"action": "list", "all": true} shows the state.' : undefined);
  if (!args.preview) {
    if (args.floor !== undefined) throw invalidInput('floor needs preview');
    return out(await run());
  }
  let shown: Record<string, any> = {};
  const [picture] = await image(async (png) => (shown = await run(['--preview', png])).preview);
  const { file: _file, ms: _ms, changedIds: _ids, ...preview } = shown.preview;
  return [picture, ...out({ ...shown, preview })];
}

/** `home-studio recipe`, from the same code. The recipes and their parameters come from the registry. */
async function recipes(args: Record<string, any>, root: string): Promise<Content[]> {
  const { action, name, expect } = args;
  const runs = action === 'dry_run' || action === 'propose' || action === 'apply';
  if (!runs && (args.params !== undefined || expect !== undefined)) throw invalidInput('params and expect are for dry_run, propose and apply');
  if (action !== 'list' && !name) throw invalidInput(`${action} needs name; action "list" shows them`);
  if (action === 'list') return page({ version: 1, recipes: recipeList() }, args.offset);
  if (action === 'show') {
    try { return page({ version: 1, ...recipeInfo(name) }, args.offset); }
    catch (e) { throw await recipeFailure(e); }
  }
  const params: Record<string, unknown> = args.params ?? {};
  const scalar = (v: unknown) => typeof v === 'string' || typeof v === 'number';
  const wrong = Object.keys(params).find((k) => !scalar(params[k]) && !(Array.isArray(params[k]) && (params[k] as unknown[]).every(scalar)));
  if (wrong !== undefined) throw invalidInput(`params.${wrong.slice(0, 40)} must be a string, number or list`);
  if (Buffer.byteLength(JSON.stringify(params)) > 65536) throw invalidInput('params exceed 64 KiB');
  if (action !== 'dry_run' && !expect) throw invalidInput(`${action} needs expect: the current revision from inspect`);
  const file = await housePath(root, args.house, action === 'apply');
  if (action === 'propose') await checkProposalDir(root, file);
  const { out } = await recipeRun({ file, name, params, expect, write: action === 'apply', stage: action === 'propose' });
  return page(out, args.offset, action === 'dry_run' ? undefined : `It is done; do not repeat it. ${action === 'apply' ? `inspect {"since": "${expect}"}` : 'proposal {"action": "list"}'} shows the result.`);
}

/** `home-studio trial`, from the same functions. Layouts are edit operations; `expect` is the CLI's --from. */
async function trials(args: Record<string, any>, root: string): Promise<Content[]> {
  const { action, set, layout, expect } = args;
  if (action !== 'list' && !set) throw invalidInput(`${action} needs set, the name of the trial set; action "list" shows them`);
  if ((action === 'adopt' || action === 'propose') && !layout) throw invalidInput(`${action} needs layout`);
  if (action === 'run' ? !expect || !args.layouts : args.layouts !== undefined || expect !== undefined) throw invalidInput('run, and only run, takes expect (the revision from inspect) and layouts');
  if (args.layouts !== undefined && Buffer.byteLength(JSON.stringify(args.layouts)) > MAX_LAYOUT_BYTES) throw invalidInput('layouts exceed 256 KiB');
  const file = await housePath(root, args.house, action === 'adopt');
  await checkAltDir(root, file);
  if (action === 'propose') await checkProposalDir(root, file);
  const rest = writes('trial', args) ? 'It is done; do not repeat it. trial {"action": "list"} shows the sets.' : undefined;
  const out = (value: object) => page({ version: 1, ...value }, args.offset, rest);
  try {
    if (action === 'run' || action === 'compare') {
      const r = action === 'run' ? await runTrials(file, set, expect, parseLayouts(args.layouts)) : await compareTrialSet(file, set);
      return page(args.json ? r : trialReportText(r), args.offset, rest);
    }
    if (action === 'list') return out(await listTrialSets(file));
    if (action === 'adopt') return out(await adoptTrial(file, set, layout));
    if (action === 'propose') return out(await proposeTrial(file, set, layout, { title: args.title, reason: args.reason }));
    return out(await discardTrials(file, set, layout));
  } catch (e) {
    if (e instanceof CliFailure) throw e;
    const { code, status, message } = trialFailure(e);
    throw new CliFailure(status, { code, message: message.slice(0, 400) });
  }
}

/** The real paths of the snapshot and links files a call names, each inside the folder. */
async function dataFiles(root: string, names: string[]): Promise<string[]> {
  if (names.length > 4) throw invalidInput('at most 4 snapshots');
  const real: string[] = [];
  for (const name of names) real.push(await dataPath(root, name));
  return real;
}

/** A reading error would quote the file's full path and some of its content: name the file only. */
function unreadable(e: unknown, real: string[], names: string[]): void {
  const i = real.findIndex((path) => String((e as Error).message).includes(path));
  if (i >= 0) throw invalidInput(`'${names[i].slice(0, 200)}' is not a readable snapshot or links file`);
}

/** `query <house> graph find`, with snapshot and links files only from inside the folder. */
async function knowledge(args: Record<string, any>, root: string): Promise<Content[]> {
  const file = await housePath(root, args.house);
  const snaps: string[] = args.snapshot ?? [];
  const names = [...snaps, ...(args.links === undefined ? [] : [args.links])];
  if (snaps.length > 4) throw invalidInput('at most 4 snapshots');
  const real = await dataFiles(root, names.slice(0, snaps.length));
  if (args.links !== undefined) real.push(await dataPath(root, args.links));
  const argv = [file, 'graph', 'find', args.ask, ...flags(args, ['floor', 'room', 'rel', 'answer', 'fresh', 'fields', 'limit', 'cursor']), '--json',
    ...real.flatMap((path, i) => [i < snaps.length ? '--snapshot' : '--links', path])];
  const r = await query(argv).catch((e) => {
    const failure = queryFailure(e);
    unreadable(e, real, names);
    throw failure;
  });
  return page(r.envelope, 0);
}

/** `home-studio preview`: the plan, or the 3D view (CLI: --view iso --fast, or --width for a pixel budget). */
async function preview({ args, legendDir }: Job, file: string, signal?: AbortSignal): Promise<Content[]> {
  if (args.pixels !== undefined && !(args.pixels > 0 && args.pixels <= MAX_PIXELS)) throw invalidInput(`pixels must be 1..${MAX_PIXELS}`);
  const iso = args.view === 'iso';
  const size = !iso ? [] : args.pixels === undefined ? ['--fast'] : [`--width=${Math.max(1, Math.floor(Math.sqrt(args.pixels * 4 / 3)))}`];
  const argv = ['floor', 'focus', 'layers', 'bounds', ...(iso ? [] : ['pixels'])].flatMap((k) => (args[k] === undefined ? [] : [`--${k}=${args[k]}`]));
  if (args.marks) argv.push('--marks');
  const limit = iso && signal ? AbortSignal.any([signal, AbortSignal.timeout(ISO_MS)]) : signal;
  return image(async (out) => {
    let summary: Record<string, any> | undefined;
    await runPreview([file, '--view', iso ? 'iso' : 'plan', '--out', out, ...size, ...argv], (s) => { summary = s; }, limit).catch((e) => {
      if (limit?.aborted) throw new CliFailure(1, { code: 'render_failed', message: signal?.aborted ? 'stopped' : `the 3D view took more than ${ISO_MS / 1000} s` });
      if (/^browserType\.|start Chrome/.test(e.message)) throw new CliFailure(1, { code: 'render_failed', message: `the 3D view needs Chrome: ${e.message}`.slice(0, 400) });
      throw invalidInput(e.message);
    });
    // the CLI says this on stderr and draws nothing
    if (!summary) throw invalidInput(`'${String(args.focus).slice(0, 100)}' is a room: the 3D view frames items. Use view "plan"`);
    // Keep the legend for this session: dry_run and apply read "#7" from it.
    const { legend, ...rest } = summary;
    if (!args.marks || !legendDir || !legend) return rest;
    const data = await readFile(legend, 'utf8');
    const handle = String(JSON.parse(data).image.sha256).slice(0, 12);
    await mkdir(legendDir, { recursive: true, mode: 0o700 });
    await writeFile(join(legendDir, handle + '.marks.json'), data);
    return { ...rest, legend: '@' + handle };
  });
}

export async function runJob(job: Job, signal?: AbortSignal): Promise<Result> {
  const { tool, args, root } = job;
  try {
    for (const [k, v] of Object.entries(args)) if (typeof v === 'string' && v.startsWith('--')) throw invalidInput(`${k} cannot start with --`);
    if (tool === 'dry_run' || tool === 'apply') return { content: await change(job) };
    if (tool === 'proposal') return { content: await proposals(args, root) };
    if (tool === 'recipe') return { content: await recipes(args, root) };
    if (tool === 'trial') return { content: await trials(args, root) };
    if (tool === 'knowledge') return { content: await knowledge(args, root) };
    const file = await housePath(root, args.house);
    if (tool === 'inspect') {
      const argv = [file, ...flags(args, ['floor', 'kind', 'id', 'fields', 'bounds', 'limit', 'cursor', 'since'])];
      return { content: page(await inspect(argv).catch((e) => { throw inspectFailure(e); }), args.offset) };
    }
    if (tool === 'query') {
      const target: string[] = args.target === undefined ? [] : args.command === 'ground' ? args.target.split(/\s+/).filter(Boolean) : [args.target];
      if (target.some((t) => t.startsWith('--'))) throw invalidInput('target cannot start with --');
      const argv = [file, args.command, ...target,
        ...flags(args, ['floor', 'radius', 'limit', 'size', 'rot', 'grid', 'clear', 'width', 'depth', 'height', 'fields']), ...(args.json ? ['--json'] : [])];
      const r = await query(argv).catch((e) => { throw queryFailure(e); });
      return { content: page(r.json ? r.envelope : r.text, args.offset) };
    }
    if (tool === 'health') {
      const names: string[] = args.snapshot ?? [], snaps = await dataFiles(root, names);
      const r = await healthOf({ file, snaps, since: args.since }).catch((e) => { unreadable(e, snaps, names); throw e; });
      return { content: page(args.json ? r.json : r.text, args.offset) };
    }
    if (tool === 'preview') return { content: await preview(job, file, signal) };
    throw invalidInput(`unknown tool ${tool}`);
  } catch (e) {
    const failure = e instanceof CliFailure ? e : new CliFailure(1, { code: 'read_failed', message: String(e instanceof Error ? e.message : e).slice(0, 400) });
    return { content: [text(failure.body)], isError: true };
  }
}

if (import.meta.main) {
  console.log = console.info = console.error;   // stdout carries the result only
  const job = JSON.parse(await Bun.stdin.text()) as Job;
  // A 3D preview owns a Chrome: a signal closes it and then this process ends by itself.
  const stopped = new AbortController();
  if (browses(job.tool, job.args)) for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(s, () => stopped.abort());
  const result = JSON.stringify(await runJob(job, stopped.signal));
  process.stdout.on('error', () => process.exit(1));   // the server has gone
  process.stdout.write(result, () => process.exit(0));
}
