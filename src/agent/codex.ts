// The Codex provider (#274): the installed `codex` command, headless (`codex exec --json`). It gets the home-studio MCP
// server for the conversation's draft and nothing else, and never `--write`. docs/agent-chat.md ("Codex") has the
// evidence for each point below.
//
// Codex gives its agent a shell, a patch tool, web search, subagents, skills, plugins and hooks by default. None of it is
// left to the prompt:
//   - Codex runs with its own login folder for Home Studio (HOME_STUDIO_CODEX_HOME, default ~/.home-studio/codex), never
//     the person's ~/.codex: there, skills and AGENTS.md are read even with --ignore-user-config. Before each turn that
//     folder may hold only what `codex login` and Codex's own state put there (checkCodexHome). HOME is a private empty
//     folder, so ~/.agents skills and shell start-up files are not found either.
//   - --ignore-user-config, --ignore-rules, --ephemeral, --no-subagents, features off (DISABLED_FEATURES), web search
//     off, project docs off, the patch tool taken out of the model catalog Codex reads, the sandbox read-only besides.
//   - Before the first turn `codex debug prompt-input` renders what the model is offered with exactly these settings;
//     the provider is unavailable unless that is Codex's script runner (`exec`, `wait`) over MCP tools (verifyTools).
//     The runner is a V8 isolate with no require, process, fetch or imports; its `tools` are the MCP tools.
//   - During a turn anything else (a command, a file change, a web search, another server) stops the turn (allowedItem).
// One-shot tasks (#431, task-protocol.ts) go further: no MCP server and no script runner either, so there is no tool at
// all (codexTaskArgs, taskCatalog), and verifyNoTools must have seen an offer without a single one.
// codexArgs is the whole command line; test/agent-codex.test.ts pins it.
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AgentFailure, PHOTO_RULES_ENV, toolSummary, type Provider, type ProviderEvent, type TaskTurnRequest, type TaskTurnResult, type TurnRequest, type TurnResult } from './provider.ts';
import type { ProviderInfo } from './protocol.ts';
import { SYSTEM_PROMPT } from './claude.ts';

const MAIN = resolve(import.meta.dir, '../cli/main.ts');
const SERVER = 'home-studio';

/** Features that give the agent something besides the MCP server, or that load the person's own setup. All off.
 *  (code_mode_host stays on: it runs the `exec` script runner, the only way this Codex reaches MCP tools.) */
export const DISABLED_FEATURES = [
  'shell_tool', 'unified_exec', 'shell_snapshot', 'multi_agent', 'multi_agent_v2', 'sleep_tool', 'view_image',
  'image_generation', 'apps', 'plugins', 'remote_plugin', 'hooks', 'browser_use', 'browser_use_external', 'computer_use',
  'in_app_browser', 'goals', 'tool_suggest', 'memories', 'external_agent_memory_import', 'skill_mcp_dependency_install',
  'workspace_dependencies',
] as const;

/** The only tools the model may be offered: Codex's script runner, and through it the MCP tools. */
export const ALLOWED_TOOLS = new Set(['exec', 'wait']);
/** Codex's own MCP helpers; they reach only configured servers, and home-studio is the only one. */
export const ALLOWED_NESTED = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']);

/** Whether an item `codex exec --json` reports is within what this provider allows. */
export function allowedItem(item: any): boolean {
  switch (item?.type) {
    case 'agent_message': case 'reasoning': case 'todo_list': case 'error': return true;
    case 'tool_call': return ALLOWED_TOOLS.has(String(item.tool));
    case 'mcp_tool_call': return item.server === SERVER || (item.server === 'codex' && ALLOWED_NESTED.has(String(item.tool)));
    default: return false;   // command_execution, file_change, web_search, collab_*: never
  }
}

const toml = (s: string) => JSON.stringify(s);   // a TOML basic string is a JSON string for what we put in it

/** The settings, shared by the turn and the tool check. Without `houseDir` (a one-shot task): no MCP server, and
 *  Codex's own question tool off too. */
export function codexConfig(o: { model: string; catalog: string; houseDir?: string; bun?: string; main?: string; systemPrompt?: string; photoRules?: boolean }): string[] {
  const kv = [
    `model=${toml(o.model)}`,
    `model_catalog_json=${toml(o.catalog)}`,
    'approval_policy="never"',
    'sandbox_mode="read-only"',
    'web_search="disabled"',
    'project_doc_max_bytes=0',
    'project_root_markers=[]',
    'skills.bundled.enabled=false',
    'agents.enabled=false',   // as --no-subagents, which `debug prompt-input` lacks; deprecated, so a Codex without it fails closed
    'memories.use_memories=false',
    'memories.generate_memories=false',
    'history.persistence="none"',
    'notify=[]',
    'shell_environment_policy.inherit="none"',
    `developer_instructions=${toml(o.systemPrompt ?? SYSTEM_PROMPT)}`,
    ...(o.houseDir === undefined ? ['tools.experimental_request_user_input.enabled=false'] : [
      `mcp_servers.${SERVER}.command=${toml(o.bun ?? process.execPath)}`,
      `mcp_servers.${SERVER}.args=[${[o.main ?? MAIN, 'mcp', o.houseDir].map(toml).join(', ')}]`,
      `mcp_servers.${SERVER}.required=true`,
      // its tools cannot write the draft (no --write); proposals are files in the conversation's folder
      `mcp_servers.${SERVER}.default_tools_approval_mode="approve"`,
      // a conversation that plans from photos (#403): its proposals follow the photo rules
      ...(o.photoRules ? Object.entries(PHOTO_RULES_ENV).map(([k, v]) => `mcp_servers.${SERVER}.env.${k}=${toml(v)}`) : []),
    ]),
  ];
  return [...DISABLED_FEATURES.flatMap((f) => ['--disable', f]), ...kv.flatMap((s) => ['-c', s])];
}

interface ArgsOptions { bin: string; model: string; catalog: string; folder: string; bun?: string; main?: string; systemPrompt?: string; photoRules?: boolean; images?: string[] }
/** The command line; the message goes on stdin (`-`). */
export const codexArgs = (o: ArgsOptions): string[] => execArgs(o, join(o.folder, 'house'));
/** The command line of a one-shot task (#431): as codexArgs, with no MCP server, so no tool of any kind. */
export const codexTaskArgs = (o: ArgsOptions & { systemPrompt: string }): string[] => execArgs(o, undefined);

function execArgs(o: ArgsOptions, houseDir: string | undefined): string[] {
  return [
    o.bin, 'exec',
    '--json', '--ephemeral', '--skip-git-repo-check',
    '--ignore-user-config', '--ignore-rules',
    '--sandbox', 'read-only', '--no-subagents',
    '--color', 'never',
    '-C', o.folder,
    ...codexConfig({ ...o, houseDir }),
    // photos (#403) attach to the message; the image tool (view_image) stays off
    ...(o.images ?? []).flatMap((f) => ['-i', f]),
    '-',
  ];
}

/** The environment: only what codex needs to start and reach its service. */
export function codexEnv(o: { home: string; codexHome: string; folder?: string }, from: Record<string, string | undefined> = process.env): Record<string, string> {
  const keep = ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ', 'USER', 'LOGNAME', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'CODEX_CA_CERTIFICATE',
    'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy'];
  const env: Record<string, string> = {};
  for (const k of keep) if (from[k] !== undefined) env[k] = from[k]!;
  env.HOME = o.home;
  env.CODEX_HOME = o.codexHome;
  if (o.folder) env.HOME_STUDIO_CACHE = join(o.folder, 'cache');
  return env;
}

/** What may be in Home Studio's Codex folder: the login and Codex's own state. A config.toml, hooks, rules, skills,
 *  AGENTS.md, plugins or anything unknown makes the provider unavailable until it is removed. */
const HOME_ENTRIES = /^(auth\.json|installation_id|version\.json|models_cache\.json|\.sandbox_migration|[a-z_]+_\d+\.sqlite(-wal|-shm)?|[\w.-]+\.lock|tmp|\.tmp|log|cache|shell_snapshots)$/;
export function checkCodexHome(dir: string): string | null {
  let names: string[];
  try { names = readdirSync(dir); } catch { return 'missing'; }
  for (const n of names) {
    if (HOME_ENTRIES.test(n)) continue;
    if (n === 'skills' || n === 'memories') {
      const inside = readdirSync(join(dir, n)).filter((x) => x !== '.system');   // bundled skills; turned off
      if (!inside.length) continue;
    }
    return n;
  }
  return null;
}

/** The model catalog with the patch tool taken out (Codex offers apply_patch to models whose entry names a type). */
export function stripCatalog(json: string, model: string): string {
  const c = JSON.parse(json);
  if (!Array.isArray(c?.models)) throw new Error('codex debug models gave no catalog');
  if (!c.models.some((m: any) => m?.slug === model)) throw new Error(`model ${model} is not in Codex's catalog`);
  for (const m of c.models) { m.apply_patch_tool_type = null; m.experimental_supported_tools = []; }
  return JSON.stringify(c);
}

/** The catalog for a one-shot task: a stripped one, with the script runner (`tool_mode`) and tool search out as well. */
export function taskCatalog(stripped: string): string {
  const c = JSON.parse(stripped);
  for (const m of c.models) { delete m.tool_mode; m.supports_search_tool = false; }
  return JSON.stringify(c);
}

/** Checks `codex debug prompt-input` output for a one-shot task: not one tool. `probe` is the message the check sent;
 *  an output without it is not the prompt this expects, and proves nothing. (The chat's check of the same Codex must
 *  pass first: it finds the script runner in the same place, so a tool here would be seen.) */
export function verifyNoTools(json: string, probe: string): string[] {
  let items: any[];
  try { items = JSON.parse(json); } catch { return ['codex debug prompt-input gave no JSON']; }
  if (!Array.isArray(items)) return ['codex debug prompt-input gave no list'];
  const problems: string[] = [];
  const names = (tools: any[], path: string): string[] => tools.flatMap((t) => (Array.isArray(t?.tools) && t.tools.length ? names(t.tools, `${path}${t.name}/`) : [`${path}${t?.name ?? t?.type}`]));
  let asked = false;
  for (const it of items) {
    if (it?.type === 'message') {
      const text = JSON.stringify(it.content ?? '');
      if (it.role === 'user' && (Array.isArray(it.content) ? it.content : []).some((c: any) => c?.text === probe)) asked = true;
      if (text.includes('<skills_instructions>')) problems.push('lists skills');
      if (text.includes('<multi_agent')) problems.push('offers subagents');
    } else if (it?.type !== 'additional_tools') problems.push(`has ${String(it?.type)}`);
    if (it?.tools !== undefined) problems.push(...(Array.isArray(it.tools) ? names(it.tools, '') : ['?']).map((n) => `offers ${n}`));
  }
  if (!asked && !problems.length) problems.push('does not show the message');
  return problems;
}

/** What `codex exec --json` may report during a one-shot task. */
export const allowedTaskItem = (item: any): boolean => ['agent_message', 'reasoning', 'error'].includes(item?.type);

/** Checks `codex debug prompt-input` output: what the model is offered. Returns the problems; empty means isolated. */
export function verifyTools(json: string): string[] {
  let items: any[];
  try { items = JSON.parse(json); } catch { return ['codex debug prompt-input gave no JSON']; }
  if (!Array.isArray(items)) return ['codex debug prompt-input gave no list'];
  const problems: string[] = [];
  let runner = false;
  const walk = (tools: any[], path: string) => {
    for (const t of tools ?? []) {
      if (Array.isArray(t?.tools)) { walk(t.tools, `${path}${t.name}/`); continue; }
      const name = String(t?.name ?? t?.type);
      if (path !== 'functions/' || !ALLOWED_TOOLS.has(name)) problems.push(`offers ${path}${name}`);
      if (name === 'exec') runner = true;
      for (const m of String(t?.description ?? '').matchAll(/^### `([^`]+)`/gm)) {
        if (!ALLOWED_NESTED.has(m[1]!) && !m[1]!.startsWith('mcp__home_studio__')) problems.push(`offers ${m[1]} through ${name}`);
      }
    }
  };
  for (const it of items) {
    if (Array.isArray(it?.tools)) walk(it.tools, '');
    const text = JSON.stringify(it?.content ?? '');
    if (text.includes('<skills_instructions>')) problems.push('lists skills');
    if (text.includes('<multi_agent')) problems.push('offers subagents');
  }
  if (!runner && !problems.length) problems.push('offers no way to call MCP tools');
  return problems;
}

export interface CodexOptions {
  /** the executable; default HOME_STUDIO_CODEX_BIN or `codex` on PATH */
  bin?: string;
  /** default HOME_STUDIO_CODEX_MODEL, else the first listed model in Codex's catalog */
  model?: string;
  /** Home Studio's own Codex login folder; default HOME_STUDIO_CODEX_HOME or ~/.home-studio/codex */
  codexHome?: string;
  /** after SIGTERM, how long to wait before SIGKILL */
  killMs?: number;
  /** how long the checks (codex --version, login status) may take; default 10 s */
  probeMs?: number;
}

async function run(argv: string[], env: Record<string, string>, cwd: string, ms = 20_000): Promise<{ status: number; out: string; err: string }> {
  const p = Bun.spawn(argv, { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  const timer = setTimeout(() => p.kill('SIGKILL'), ms);
  const [out, err, status] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer);
  return { status, out, err };
}

async function lines(stream: ReadableStream<Uint8Array>, take: (line: string) => void) {
  const decoder = new TextDecoder(); let buffer = '';
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    let at; while ((at = buffer.indexOf('\n')) >= 0) { take(buffer.slice(0, at)); buffer = buffer.slice(at + 1); }
  }
  if (buffer.trim()) take(buffer);
}

interface Exchange { person: string; answer: string }
/** Earlier turns, replayed before the message: with --ephemeral Codex keeps no session to resume. Only what was said,
 *  newest last, within a budget. */
export function withHistory(prompt: string, history: Exchange[], budget = 12_000): string {
  const rows: string[] = [];
  let used = 0;
  for (const h of [...history].reverse()) {
    const row = `Person: ${h.person}\nYou: ${h.answer}`;
    if (used + row.length > budget) break;
    rows.unshift(row); used += row.length;
  }
  return rows.length ? `[Earlier in this conversation]\n${rows.join('\n\n')}\n[/Earlier]\n\n${prompt}` : prompt;
}

function toolInput(item: any): Record<string, unknown> {
  const a = item?.arguments;
  if (a && typeof a === 'object') return a;
  try { return JSON.parse(String(a ?? '{}')); } catch { return {}; }
}

let providers = 0;
/** A private, empty place for the checks (no login, no config), removed when the server ends. */
const SCRATCH = join(tmpdir(), `home-studio-codex-check-${process.pid}`);
process.once('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));

export function createCodexProvider(opt: CodexOptions = {}): Provider {
  const bin = () => opt.bin ?? process.env.HOME_STUDIO_CODEX_BIN ?? Bun.which('codex');
  const codexHome = () => opt.codexHome ?? process.env.HOME_STUDIO_CODEX_HOME ?? join(homedir(), '.home-studio', 'codex');
  const wanted = () => opt.model ?? process.env.HOME_STUDIO_CODEX_MODEL;
  const scratch = join(SCRATCH, String(++providers));   // its own: two providers may check at once
  type Checked = { version?: string; model?: string; catalog?: string; error?: string; /** for one-shot tasks; missing when they cannot be made safe */ tasks?: string };
  let checked: { key: string; at: number; info: Promise<Checked> } | null = null;

  // checked again every ten minutes, so a Codex that updated itself is checked before it is used for long
  const check = (b: string): Promise<Checked> => {
    const key = `${b}\n${wanted() ?? ''}`;
    if (checked?.key !== key || Date.now() - checked.at > 600_000) checked = { key, at: Date.now(), info: (async (): Promise<Checked> => {
      try {
        mkdirSync(join(scratch, 'home'), { recursive: true, mode: 0o700 });
        mkdirSync(join(scratch, 'codex'), { recursive: true, mode: 0o700 });
        mkdirSync(join(scratch, 'house'), { recursive: true, mode: 0o700 });   // the MCP server starts for the check too
        const env = codexEnv({ home: join(scratch, 'home'), codexHome: join(scratch, 'codex') });
        const v = await run([b, '--version'], env, scratch, opt.probeMs ?? 10_000);
        if (v.status !== 0) return { error: `codex --version ended with status ${v.status}` };
        const version = v.out.trim().split('\n')[0]!.slice(0, 80);
        const models = await run([b, 'debug', 'models'], env, scratch);
        if (models.status !== 0) return { version, error: `codex debug models failed, so this Codex (${version}) cannot be checked` };
        const model = wanted() ?? JSON.parse(models.out)?.models?.find((m: any) => m?.visibility === 'list')?.slug;
        if (!model) return { version, error: 'Codex lists no model' };
        const catalog = stripCatalog(models.out, model);
        const catalogFile = join(scratch, 'catalog.json');
        await writeFile(catalogFile, catalog, { mode: 0o600 });
        const taskCat = taskCatalog(catalog), taskFile = join(scratch, 'task-catalog.json');
        await writeFile(taskFile, taskCat, { mode: 0o600 });
        const [p, one] = await Promise.all([
          run([b, 'debug', 'prompt-input', ...codexConfig({ model, catalog: catalogFile, houseDir: join(scratch, 'house') }), 'hello'], env, scratch),
          run([b, 'debug', 'prompt-input', ...codexConfig({ model, catalog: taskFile, systemPrompt: 'Answer.' }), 'hello'], env, scratch),
        ]);
        if (p.status !== 0) return { version, model, error: `Codex ${version} refused Home Studio's limits: ${(p.err.trim().split('\n').pop() ?? '').slice(0, 200)}` };
        const problems = verifyTools(p.out);
        if (problems.length) return { version, model, error: `Codex ${version} cannot be limited to Home Studio's tools (${problems.slice(0, 3).join('; ')}), so it is off` };
        return { version, model, catalog, ...(one.status === 0 && !verifyNoTools(one.out, 'hello').length ? { tasks: taskCat } : {}) };
      } catch (e) { return { error: `codex could not be checked: ${(e as Error).message.slice(0, 160)}` }; }
    })() };
    return checked.info;
  };

  /** Problems with Home Studio's Codex folder, in words; null when it is ready. */
  const loginProblem = async (b: string): Promise<string | null> => {
    const dir = codexHome();
    const login = `Sign Codex in for Home Studio once (its own login, so your Codex settings, MCP servers and skills stay out): CODEX_HOME=${dir} codex login`;
    if (!existsSync(dir)) return login;
    const extra = checkCodexHome(dir);
    if (extra) return `${dir} holds ${extra}, which Codex would load; Home Studio's Codex folder may hold only the login. Remove it, then reload.`;
    const s = await run([b, 'login', 'status'], codexEnv({ home: join(scratch, 'home'), codexHome: dir }), tmpdir(), opt.probeMs ?? 10_000);
    return s.status === 0 ? null : login;
  };

  return {
    id: 'codex',
    async info(): Promise<ProviderInfo> {
      const b = bin();
      const base = { id: 'codex' as const, label: 'Codex' };
      const destination = (model?: string) => `Codex on this computer${model ? `, model ${model}` : ''}: your message, the draft and the context go to OpenAI with Home Studio's Codex login`;
      if (!b) return { ...base, destination: destination(), available: false, note: 'Install Codex, then reload.' };
      const c = await check(b);
      if (c.error) return { ...base, destination: destination(c.model), available: false, ...(c.version ? { version: c.version } : {}), note: c.error };
      const problem = await loginProblem(b);
      if (problem) return { ...base, destination: destination(c.model), available: false, version: c.version, note: problem };
      return { ...base, destination: destination(c.model), available: true, photos: true, tasks: !!c.tasks, version: c.version,
        ...(c.tasks ? { taskDestination: `Codex on this computer, model ${c.model}: it goes to OpenAI with Home Studio's Codex login` } : {}),
        note: 'It can read the draft and propose changes for you to review; it has no shell, files or web, and cannot save, publish or reach Home Assistant.' + (c.tasks ? '' : ' Making furniture and other one-off requests need Claude Code.') };
    },

    async turn(req: TurnRequest, emit: (e: ProviderEvent) => void): Promise<TurnResult> {
      const b = bin();
      if (!b) throw new AgentFailure('unavailable', 'Codex is not installed');
      const c = await check(b);
      if (c.error || !c.model || !c.catalog) throw new AgentFailure('unavailable', c.error ?? 'Codex is not available');
      const extra = checkCodexHome(codexHome());
      if (extra) throw new AgentFailure('unavailable', extra === 'missing' ? 'Codex is not signed in for Home Studio' : `Home Studio's Codex folder holds ${extra}`);
      const own = join(req.folder, 'codex');
      await mkdir(join(own, 'home'), { recursive: true, mode: 0o700 });
      const catalog = join(own, 'catalog.json');
      await writeFile(catalog, c.catalog, { mode: 0o600 });
      const historyFile = join(own, 'history.json');
      let history: Exchange[] = [];
      if (req.resume) try { history = JSON.parse(await readFile(historyFile, 'utf8')); } catch { history = []; }

      // photos go to Codex as files in the conversation's folder (outside the house the tools reach), only for this turn
      const photoDir = join(req.folder, 'photos'), images: string[] = [];
      await rm(photoDir, { recursive: true, force: true });
      if (req.images?.length) {
        await mkdir(photoDir, { mode: 0o700 });
        for (const [i, p] of req.images.entries()) {
          const f = join(photoDir, `${i + 1}.jpg`);
          await writeFile(f, Buffer.from(p.data, 'base64'), { mode: 0o600, flag: 'wx' });
          images.push(f);
        }
      }
      try { return await answer(req, emit, { b, model: c.model, catalog, historyFile, history, own, images }); }
      finally { await rm(photoDir, { recursive: true, force: true }); }
    },

    async task(req: TaskTurnRequest): Promise<TaskTurnResult> {
      const b = bin();
      if (!b) throw new AgentFailure('unavailable', 'Codex is not installed');
      const c = await check(b);
      if (c.error || !c.model || !c.tasks) throw new AgentFailure('unavailable', c.error ?? 'This Codex cannot be used without tools, so it is not asked');
      const extra = checkCodexHome(codexHome());
      if (extra) throw new AgentFailure('unavailable', extra === 'missing' ? 'Codex is not signed in for Home Studio' : `Home Studio's Codex folder holds ${extra}`);
      // everything stays in the task's own folder, which is removed when the task ends
      const own = join(req.folder, 'codex'), historyFile = join(own, 'history.json'), catalog = join(own, 'catalog.json');
      await mkdir(join(own, 'home'), { recursive: true, mode: 0o700 });
      await writeFile(catalog, c.tasks, { mode: 0o600 });
      // Codex keeps no session (--ephemeral): asking again repeats what was said, with the first question's pictures
      let kept: { history: Exchange[]; images: string[] } = { history: [], images: [] };
      if (req.resume) kept = JSON.parse(await readFile(historyFile, 'utf8'));
      for (const [i, p] of (req.images ?? []).entries()) {
        const f = join(own, `picture-${i + 1}.${p.type.slice('image/'.length)}`);
        await writeFile(f, Buffer.from(p.data, 'base64'), { mode: 0o600 });
        kept.images.push(f);
      }
      const argv = codexTaskArgs({ bin: b, model: c.model, catalog, folder: req.folder, systemPrompt: req.systemPrompt, images: kept.images });
      let text = '';
      const r = await exec(argv, { own, folder: req.folder, input: withHistory(req.prompt, kept.history, 200_000), signal: req.signal, allowed: allowedTaskItem,
        take: (m) => { if (m.type === 'item.completed' && m.item?.type === 'agent_message' && typeof m.item.text === 'string') text = m.item.text; } });
      if (r.broken) throw new AgentFailure('provider_failed', `Codex used a tool where none is allowed (${r.broken}), so it was stopped`);
      const usage = finished(r, req.signal);
      kept.history.push({ person: req.prompt, answer: text });
      await writeFile(historyFile, JSON.stringify(kept), { mode: 0o600 });
      return { text, session: `codex-task-${kept.history.length}`, usage };
    },
  };

  interface Ran { broken?: string; failed?: string; usage?: TurnResult['usage']; status: number; stderr: string }
  /** Runs one `codex exec`: the input on stdin, each event to `take`. Anything `allowed` refuses stops it at once. */
  async function exec(argv: string[], o: { own: string; folder: string; input: string; signal: AbortSignal; allowed: (item: any) => boolean; take: (m: any) => void }): Promise<Ran> {
    const proc = Bun.spawn(argv, { cwd: o.folder, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
      env: codexEnv({ home: join(o.own, 'home'), codexHome: codexHome(), folder: o.folder }) });
    let killTimer: Timer | undefined;
    const stop = () => {
      proc.kill('SIGTERM');
      killTimer ??= setTimeout(() => proc.kill('SIGKILL'), opt.killMs ?? 3_000);
    };
    if (o.signal.aborted) stop(); else o.signal.addEventListener('abort', stop, { once: true });
    try {
      proc.stdin.write(o.input);
      await proc.stdin.end();
    } catch { /* it ended already; its status says why */ }

    const r: Ran = { status: 0, stderr: '' };
    const line = (text: string) => {
      let m: any;
      try { m = JSON.parse(text); } catch { return; }
      if (!m || typeof m !== 'object' || r.broken) return;
      const item = m.item;
      if (item && !o.allowed(item)) {
        r.broken = `${String(item.type)}${item.tool ? ` ${String(item.tool).slice(0, 40)}` : ''}${item.server ? ` on ${String(item.server).slice(0, 40)}` : ''}`;
        stop();
        return;
      }
      if (m.type === 'turn.completed') {
        const u = m.usage ?? {};
        const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
        r.usage = { inputTokens: n(u.input_tokens), outputTokens: n(u.output_tokens) + n(u.reasoning_output_tokens) };
      } else if (m.type === 'turn.failed') r.failed = String(m.error?.message ?? 'failed');
      else if (m.type === 'error' && !r.failed) r.failed = String(m.message ?? 'failed');
      o.take(m);
    };
    const errDone = lines(proc.stderr as ReadableStream<Uint8Array>, (l) => { r.stderr = (r.stderr + l + '\n').slice(-600); });
    await lines(proc.stdout as ReadableStream<Uint8Array>, line);
    r.status = await proc.exited;
    await errDone;
    clearTimeout(killTimer);
    o.signal.removeEventListener('abort', stop);
    return r;
  }

  /** The usage of a run that ended well; else throws why it did not. */
  function finished(r: Ran, signal: AbortSignal): NonNullable<TurnResult['usage']> {
    if (signal.aborted) throw signal.reason ?? new AgentFailure('provider_failed', 'stopped');
    if (r.failed) throw new AgentFailure('provider_failed', `codex: ${r.failed.slice(0, 300)}`);
    if (!r.usage) throw new AgentFailure('provider_failed', `codex ended with status ${r.status} and no answer${r.stderr.trim() ? `: ${r.stderr.trim().split('\n').pop()!.slice(0, 200)}` : ''}`);
    return r.usage;
  }

  async function answer(req: TurnRequest, emit: (e: ProviderEvent) => void, t: { b: string; model: string; catalog: string; historyFile: string; history: Exchange[]; own: string; images: string[] }): Promise<TurnResult> {
      const { b, catalog, historyFile, history, own, images } = t;
      const argv = codexArgs({ bin: b, model: t.model, catalog, folder: req.folder, photoRules: req.photoRules, images });
      const said: string[] = [], tools = new Set<string>();
      const r = await exec(argv, { own, folder: req.folder, input: withHistory(req.prompt, history), signal: req.signal, allowed: allowedItem, take: (m) => {
        const item = m.item;
        if (item?.type === 'mcp_tool_call' && item.server === 'home-studio') {
          if (m.type === 'item.started' && !tools.has(item.id)) {
            tools.add(item.id);
            const name = String(item.tool ?? 'tool');
            emit({ type: 'tool', name, summary: toolSummary(name, toolInput(item)) });
          } else if (m.type === 'item.completed') emit({ type: 'tool_done' });
        } else if (m.type === 'item.completed' && item?.type === 'agent_message' && typeof item.text === 'string' && item.text) {
          emit({ type: 'text', delta: (said.length ? '\n\n' : '') + item.text });
          said.push(item.text);
        }
      } });
      if (req.signal.aborted && !r.broken) {   // Stop: what was asked and said so far is replayed next time
        history.push({ person: req.prompt, answer: [...said, '(stopped before finishing)'].join('\n\n') });
        await writeFile(historyFile, JSON.stringify(history.slice(-20)), { mode: 0o600 });
        emit({ type: 'session', session: `codex-${history.length}` });
      }
      if (r.broken) throw new AgentFailure('provider_failed', `Codex tried to use something besides Home Studio's tools (${r.broken}), so the turn was stopped`);
      const usage = finished(r, req.signal);
      history.push({ person: req.prompt, answer: said.join('\n\n') });
      await writeFile(historyFile, JSON.stringify(history.slice(-20)), { mode: 0o600 });
      return { session: `codex-${history.length}`, usage };
  }
}
