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
import { find, findFailure } from '../find.ts';
import { healthOf } from '../health.ts';
import { completenessOf } from '../completeness.ts';
import { runPreview } from '../preview.ts';
import { editHouse } from '../edit.ts';
import { doHouse, DO_HELP, VALUE_FLAGS } from '../do.ts';
import { opList, opTopic } from '../op-help.ts';
import { dispatch, parseArgs, proposalFailure } from '../propose.ts';
import { withPhotoRules } from '../../agent/photos.ts';
import { AgentFailure } from '../../agent/provider.ts';
import { recipeFailure, recipeRun } from '../recipe.ts';
import { recipeInfo, recipeList } from '../../core/recipes/index.ts';
import { adoptTrial, compareTrialSet, discardTrials, listTrialSets, parseLayouts, proposeTrial, runTrials, trialFailure, trialReportText } from '../trial.ts';
import { placeGuide, type PlaceGuideAction } from '../place-guide.ts';
import { checkAltDir, checkAutomationDir, checkScenarioDir, checkProposalDir, dataPath, housePath, imagePath } from './paths.ts';
import { explainOf, HELP as AUTOMATION_HELP, listDrafts, loadFor, readStored, saveDraft, simulateDraft } from '../automation.ts';
import { runScenarios } from '../scenario.ts';
import { automationYaml, draftYaml, resolveDraft } from '../../core/automation-draft.ts';
import { browses, CHANGE, invalid, writes } from './tools.ts';
import { autoSnapshot } from '../../io/snapshots.ts';

export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/png' };
export interface Result { content: Content[]; isError?: boolean }
/** `legendDir`: the server's own temporary folder for the legends of this session's marked previews. */
export interface Job { tool: string; args: Record<string, any>; root: string; legendDir?: string; hideHa?: boolean }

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
  // two levels (#443): "ops" lists the op names by family; "ops <family|op>" (or just the family or op) the details
  const t = topic.replace(/^ops\b\s*/, '');
  const detail = t ? opTopic(t) : undefined;
  if (detail) return detail;
  return (t ? `no op or family '${t.slice(0, 64)}'. ` : '') + 'Operations by family; help "ops <family|op>" (e.g. "ops wall", "stair.add") gives fields, summaries and examples. A target may be "#7" from a marked preview, with legends=[its legend or a *.marks.json]:\n' + opList('');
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
  if (write) autoSnapshot(file, 'before-agent');   // at most one per 10 minutes; a failure never blocks the change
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
  const json = new Set(recipeList().some((r) => r.name === name) ? recipeInfo(name).params.filter((p) => p.type === 'json').map((p) => p.name) : []);
  const wrong = Object.keys(params).find((k) => !json.has(k) && !scalar(params[k]) && !(Array.isArray(params[k]) && (params[k] as unknown[]).every(scalar)));
  if (wrong !== undefined) throw invalidInput(`params.${wrong.slice(0, 40)} must be a string, number or list`);
  if (Buffer.byteLength(JSON.stringify(params)) > 65536) throw invalidInput('params exceed 64 KiB');
  if (action !== 'dry_run' && !expect) throw invalidInput(`${action} needs expect: the current revision from inspect`);
  const file = await housePath(root, args.house, action === 'apply');
  if (action === 'propose') await checkProposalDir(root, file);
  if (action === 'apply') autoSnapshot(file, 'before-agent');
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

/** `home-studio automation`: drafts only. Nothing here talks to Home Assistant, and there is no install over MCP. */
async function automations(args: Record<string, any>, root: string): Promise<Content[]> {
  const { action, name } = args;
  if (action === 'help') return page(AUTOMATION_HELP.replace(/^usage:.*\n/, '') + DRAFT_HELP, args.offset);
  if (action !== 'list' && action !== 'scenario' && !name) throw invalidInput(`${action} needs name, the draft's name (hall-motion-lights)`);
  if ((args.draft !== undefined) !== (action === 'draft')) throw invalidInput('draft, and only draft, takes draft');
  if ((args.events !== undefined) !== (action === 'simulate')) throw invalidInput('simulate, and only simulate, takes events');
  if (args.draft !== undefined && Buffer.byteLength(JSON.stringify(args.draft)) > 65536) throw invalidInput('draft exceeds 64 KiB');
  if (args.events !== undefined && Buffer.byteLength(JSON.stringify(args.events)) > 1 << 20) throw invalidInput('events exceed 1 MiB');
  const file = await housePath(root, args.house);
  await checkAutomationDir(root, file);
  const l = loadFor(file);
  const out = (value: object) => page({ version: 1, ...value }, args.offset);
  // every draft against made-up events (#327): a built-in or a scenario of the project by name, never a path
  if (action === 'scenario') {
    if (name !== undefined && !/^[a-z0-9][a-z0-9_-]*$/.test(name)) throw invalidInput('name is a scenario name, such as arrival');
    if (args.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(args.date)) throw invalidInput('date is YYYY-MM-DD');
    await checkScenarioDir(root, file);
    return out({ simulated: true, ...runScenarios(file, { name, date: args.date ?? new Date().toISOString().slice(0, 10) }) });
  }
  if (action === 'list') return out({ drafts: listDrafts(l) });
  if (action === 'show') return page(draftYaml(readStored(l, name)), args.offset);
  if (action === 'explain') return out(explainOf(l, name));
  if (action === 'draft') {
    const { draft, resolved: r } = saveDraft(l, args.draft, name, args.force === true);
    return page({ version: 1, name, ok: r.ok, explain: r.explain, problems: r.problems, draft }, args.offset, 'It is saved; do not repeat it.');
  }
  if (action === 'resolve') {
    const r = resolveDraft(l.house, l.raw, readStored(l, name), l.ix);
    return page(`# ${r.ok ? 'ready' : 'NOT READY'} · review ${r.review}${r.problems.map((p) => `\n# ${p.severity} ${p.code} ${p.at}: ${p.message}`).join('')}\n# Installing is the owner's reviewed step (CLI: automation install --reviewed ${r.review}), not available here.\n${automationYaml(r)}`, args.offset);
  }
  const { resolved, report } = simulateDraft(l, name, args.events);
  return out({ name, ok: resolved.ok, problems: resolved.problems, ...report });
}
const DRAFT_HELP = `
scenario {name?, date?} runs all drafts against the built-in scenarios (arrival, bedtime, ...) and the project's, simulated.
Over MCP: draft {name, draft: {title?, trigger: [{motion: "Hall"}], conditions: [{between: ["sunset", "23:00"]}, {dark: "Hall", below: 30}, "someone_home"],
  actions: [{turn_on: "Hall", for: "5m"}]}} stores it (places may be names; they are stored as model ids), then explain, resolve, simulate {events}.
Triggers: motion, occupied, vacant (for), opened, closed (for), pressed, sun (offset), time. Conditions: between, dark (below, sensor), someone_home, nobody_home.
Actions: turn_on, turn_off, toggle (a thing, a room or floor = its lamps, or a list; only: lamp|any, for, brightness 1-100).`;

/** The owner started the server with --hide-ha: what would show Home Assistant's names is refused. */
const hidden = (what: string) => new CliFailure(2, { code: 'hidden', message: `${what} is off: the owner started this server with --hide-ha. knowledge answers windows, batteries, links and entities with numbers for names` });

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
async function knowledge(args: Record<string, any>, root: string, hideHa = false): Promise<Content[]> {
  if (hideHa && args.snapshot?.length && (args.ask === 'find' || args.ask === 'completeness')) throw hidden(`ask "${args.ask}" with a snapshot`);
  const file = await housePath(root, args.house);
  if (args.ask === 'find') return findThings(args, root, file);
  if (args.text !== undefined || args.filter !== undefined) throw invalidInput('text and filter are for ask "find"');
  const snaps: string[] = args.snapshot ?? [];
  const names = [...snaps, ...(args.links === undefined ? [] : [args.links])];
  if (snaps.length > 4) throw invalidInput('at most 4 snapshots');
  const real = await dataFiles(root, names.slice(0, snaps.length));
  if (args.ask === 'completeness') {
    if (!snaps.length) throw invalidInput('completeness needs a snapshot');
    return page(JSON.stringify(await completenessOf(file, real[0]).catch((e) => { unreadable(e, real, names); throw e; }), null, 1), 0);
  }
  if (args.links !== undefined) real.push(await dataPath(root, args.links));
  const argv = [file, 'graph', 'find', args.ask, ...flags(args, ['entity', 'floor', 'room', 'rel', 'answer', 'fresh', 'fields', 'limit', 'cursor']), ...(hideHa ? ['--hide-ha'] : []), '--json',
    ...real.flatMap((path, i) => [i < snaps.length ? '--snapshot' : '--links', path])];
  const r = await query(argv).catch((e) => {
    const failure = queryFailure(e);
    unreadable(e, real, names);
    throw failure;
  });
  return page(r.envelope, 0);
}

/** `home-studio place-guide`, from the same function. The snapshot is a file inside the folder; place needs --write. */
async function guide(args: Record<string, any>, root: string): Promise<Content[]> {
  const place = args.action === 'place';
  if (place && !args.expect) throw invalidInput('place needs expect: the current revision from inspect');
  if (!place && (args.at !== undefined || args.floor !== undefined || args.expect !== undefined)) throw invalidInput('at, floor and expect go with place');
  let at: [number, number] | undefined;
  if (args.at !== undefined) {
    const p = String(args.at).split(',').map(Number);
    if (p.length !== 2 || !p.every(Number.isFinite)) throw invalidInput('at is "x,y" in metres');
    at = [p[0], p[1]];
  }
  const file = await housePath(root, args.house, place), names = [args.snapshot], snaps = await dataFiles(root, names);
  const only = args.only === undefined ? undefined : String(args.only).split(',').map((s) => s.trim()).filter(Boolean);
  const r = await placeGuide({ file, snapshot: snaps[0], action: args.action as PlaceGuideAction, id: args.id, at, floor: args.floor, only, expect: args.expect })
    .catch((e) => { unreadable(e, snaps, names); throw e; });
  return page(r, args.offset, writes('place_guide', args) ? 'It is done; do not repeat it. place_guide {"action": "next"} shows the next device.' : undefined);
}

/** `find` (O6): a phrase or a structured filter; questions come back as a result (ran: false), not as an error. */
async function findThings(args: Record<string, any>, root: string, file: string): Promise<Content[]> {
  if ((args.text === undefined) === (args.filter === undefined)) throw invalidInput('find needs text or filter (one of them)');
  const stray = ['links', 'floor', 'room', 'rel', 'answer', 'fresh', 'fields', 'cursor'].find((k) => args[k] !== undefined);
  if (stray) throw invalidInput(`find does not take ${stray}: say it in text or filter`);
  const snaps: string[] = args.snapshot ?? [];
  const real = await dataFiles(root, snaps);
  const argv = [file, ...(args.text !== undefined ? [String(args.text)] : ['--filter', JSON.stringify(args.filter)]), '--json',
    ...(args.limit !== undefined ? ['--limit', String(args.limit)] : []), ...real.flatMap((path) => ['--snapshot', path])];
  const r = await find(argv).catch((e) => {
    const failure = findFailure(e);
    unreadable(e, real, snaps);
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
  for (const k of ['marks', 'collisions', 'xray']) if (args[k]) argv.push(`--${k}`);
  if (args.collisions && iso) throw invalidInput('collisions needs view "plan"');
  if (args.xray && !iso) throw invalidInput('xray needs view "iso"');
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
    if (!(args.marks || args.collisions) || !legendDir || !legend) return rest;
    // a messy house: the first pairs here, all of them in the legend
    if (rest.collisions?.length > 30) Object.assign(rest, { collisions: rest.collisions.slice(0, 30), moreCollisions: rest.collisions.length - 30 });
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
    if (tool === 'knowledge') return { content: await knowledge(args, root, job.hideHa) };
    if (job.hideHa && (tool === 'place_guide' || (tool === 'health' && args.snapshot?.length))) throw hidden(tool === 'health' ? 'health with a snapshot' : 'place_guide');
    if (tool === 'place_guide') return { content: await guide(args, root) };
    if (tool === 'automation') return { content: await automations(args, root) };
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
