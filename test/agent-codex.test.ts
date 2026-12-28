// The Codex provider (#274) against a stand-in `codex` (test/fixtures/agent/fake-codex.ts): the exact command line, the
// isolation check that decides whether it is offered at all, the login folder check, and the turn stopped when Codex
// does anything besides Home Studio's tools. The real model is never called here; docs/agent-chat.md ("Codex") records
// the checks made against the real codex.
import { afterAll, beforeAll, describe, expect, test, setDefaultTimeout } from 'bun:test';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SYSTEM_PROMPT } from '../src/agent/claude.ts';
import { allowedItem, checkCodexHome, codexArgs, codexEnv, codexTaskArgs, createCodexProvider, DISABLED_FEATURES, stripCatalog, taskCatalog, verifyNoTools, verifyTools, withHistory } from '../src/agent/codex.ts';
import { parseTaskRequest } from '../src/agent/tasks/index.ts';
import { EXAMPLE, SYSTEM } from '../src/agent/tasks/furniture.ts';
import { runTask } from '../src/agent/tasks/run.ts';
import type { TaskEvent } from '../src/agent/task-protocol.ts';
import { AgentSessions, contextText, revisionOf } from '../src/agent/sessions.ts';
import { createAgentApi } from '../src/app/agent-api.ts';
import type { AgentEvent, ChatRequest } from '../src/agent/protocol.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

const DRAFT = readFileSync(resolve(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const FAKE = resolve(import.meta.dir, 'fixtures/agent/fake-codex.ts');
const MAIN = resolve(import.meta.dir, '../src/cli/main.ts');
let base: string, log: string, home: string;
const made: AgentSessions[] = [];
const bins: Record<string, string> = {};

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'hs-codex-'));
  log = join(base, 'codex.log');
  for (const mode of ['isolated', 'shell', 'skills', 'tasktool']) {
    bins[mode] = join(base, `codex-${mode}`);
    await writeFile(bins[mode]!, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "${log}" ${mode} "$@"\n`, { mode: 0o755 });
  }
  home = join(base, 'codex-home');
  mkdirSync(home);
  writeFileSync(join(home, 'auth.json'), '{}');
});
afterAll(async () => {
  await Promise.all(made.map((s) => s.close()));
  await rm(base, { recursive: true, force: true });
});

const provider = (o: Parameters<typeof createCodexProvider>[0] = {}) => createCodexProvider({ bin: bins.isolated, codexHome: home, killMs: 300, probeMs: 60_000, ...o });
const sessions = (o: Partial<ConstructorParameters<typeof AgentSessions>[0]> = {}) => {
  const s = new AgentSessions({ providers: [provider()], root: base, ...o });
  made.push(s);
  return s;
};
const req = (o: Partial<ChatRequest> = {}): ChatRequest => ({ provider: 'codex', conversation: 'conv-codex', message: 'hello', draft: { text: DRAFT }, ...o });
async function turn(s: AgentSessions, r: ChatRequest, signal = new AbortController().signal): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  await (await s.start(r)).run((e) => events.push(e), signal);
  return events;
}
const textOf = (ev: AgentEvent[]) => ev.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join('');
const calls = async () => (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

describe('the Codex command', () => {
  test('exact argv: its own login folder, no user config, rules, shell, patch, web, subagents or --write', () => {
    const argv = codexArgs({ bin: '/bin/codex', model: 'gpt-test', catalog: '/t/c/codex/catalog.json', folder: '/t/c', bun: '/bin/bun', main: '/hs/main.ts', systemPrompt: 'Be brief.' });
    expect(argv).toEqual([
      '/bin/codex', 'exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules',
      '--sandbox', 'read-only', '--no-subagents', '--color', 'never', '-C', '/t/c',
      ...['shell_tool', 'unified_exec', 'shell_snapshot', 'multi_agent', 'multi_agent_v2', 'sleep_tool', 'view_image', 'image_generation',
        'apps', 'plugins', 'remote_plugin', 'hooks', 'browser_use', 'browser_use_external', 'computer_use', 'in_app_browser', 'goals',
        'tool_suggest', 'memories', 'external_agent_memory_import', 'skill_mcp_dependency_install', 'workspace_dependencies'].flatMap((f) => ['--disable', f]),
      ...[
        'model="gpt-test"', 'model_catalog_json="/t/c/codex/catalog.json"', 'approval_policy="never"', 'sandbox_mode="read-only"',
        'web_search="disabled"', 'project_doc_max_bytes=0', 'project_root_markers=[]', 'skills.bundled.enabled=false', 'agents.enabled=false',
        'memories.use_memories=false', 'memories.generate_memories=false', 'history.persistence="none"', 'notify=[]',
        'shell_environment_policy.inherit="none"', 'developer_instructions="Be brief."',
        'mcp_servers.home-studio.command="/bin/bun"', 'mcp_servers.home-studio.args=["/hs/main.ts", "mcp", "/t/c/house"]',
        'mcp_servers.home-studio.required=true', 'mcp_servers.home-studio.default_tools_approval_mode="approve"',
      ].flatMap((kv) => ['-c', kv]),
      '-',
    ]);
    expect(argv).not.toContain('--write');
    expect(DISABLED_FEATURES).not.toContain('code_mode_host');   // the script runner is how MCP tools are reached
    const sys = codexArgs({ bin: 'c', model: 'm', catalog: 'x', folder: '/f' });
    expect(sys).toContain(`developer_instructions=${JSON.stringify(SYSTEM_PROMPT)}`);
    expect(sys).toContain(`mcp_servers.home-studio.args=${JSON.stringify([MAIN, 'mcp', '/f/house']).replace(/","/g, '", "')}`);
  });

  test('environment: a private HOME, the given login folder, nothing else of ours', () => {
    const env = codexEnv({ home: '/f/codex/home', codexHome: '/l', folder: '/f' }, { PATH: '/bin', HOME: '/Users/x', CODEX_HOME: '/Users/x/.codex', OPENAI_API_KEY: 'k', CLAUDECODE: '1', CODEX_THREAD_ID: 't', LANG: 'C' });
    expect(env).toEqual({ PATH: '/bin', LANG: 'C', HOME: '/f/codex/home', CODEX_HOME: '/l', HOME_STUDIO_CACHE: '/f/cache' });
  });

  test('the catalog loses the patch tool; an unknown model is refused', () => {
    const c = JSON.parse(stripCatalog(JSON.stringify({ models: [{ slug: 'a', apply_patch_tool_type: 'freeform', experimental_supported_tools: ['clock'] }] }), 'a'));
    expect(c.models[0]).toEqual({ slug: 'a', apply_patch_tool_type: null, experimental_supported_tools: [] });
    expect(() => stripCatalog('{"models":[]}', 'a')).toThrow('not in');
  });

  test('verifyTools: only exec and wait over MCP tools; no skills or subagents', () => {
    const offer = (tools: object[], text = 'hi') => JSON.stringify([{ type: 'additional_tools', tools: [{ type: 'namespace', name: 'functions', tools }] }, { type: 'message', content: [{ text }] }]);
    const exec = (nested: string[]) => ({ name: 'exec', description: nested.map((n) => `### \`${n}\`\n`).join('\n') });
    expect(verifyTools(offer([exec(['list_mcp_resources', 'mcp__home_studio__inspect']), { name: 'wait' }]))).toEqual([]);
    expect(verifyTools(offer([exec(['exec_command', 'apply_patch'])]))).toEqual(['offers exec_command through exec', 'offers apply_patch through exec']);
    expect(verifyTools(offer([exec([]), { name: 'shell' }]))).toEqual(['offers functions/shell']);
    expect(verifyTools(JSON.stringify([{ tools: [{ type: 'namespace', name: 'collaboration', tools: [{ name: 'spawn_agent' }] }] }]))).toEqual(['offers collaboration/spawn_agent']);
    expect(verifyTools(offer([exec([])], '<skills_instructions>'))).toEqual(['lists skills']);
    expect(verifyTools(offer([{ name: 'wait' }]))).toEqual(['offers no way to call MCP tools']);
    expect(verifyTools('nope')).toEqual(['codex debug prompt-input gave no JSON']);
  });

  test('allowedItem: messages, the runner, home-studio and Codex\'s MCP helpers; nothing else', () => {
    expect([{ type: 'agent_message' }, { type: 'reasoning' }, { type: 'error' }, { type: 'tool_call', tool: 'exec' }, { type: 'tool_call', tool: 'wait' },
      { type: 'mcp_tool_call', server: 'home-studio', tool: 'inspect' }, { type: 'mcp_tool_call', server: 'codex', tool: 'list_mcp_resources' }].every(allowedItem)).toBe(true);
    expect([{ type: 'command_execution' }, { type: 'file_change' }, { type: 'web_search' }, { type: 'collab_tool_call' }, { type: 'tool_call', tool: 'exec_command' },
      { type: 'mcp_tool_call', server: 'ha-mcp', tool: 'x' }, { type: 'mcp_tool_call', server: 'codex', tool: 'spawn' }, {}].some(allowedItem)).toBe(false);
  });

  test('the login folder may hold only the login and Codex\'s state', () => {
    const dir = join(base, 'homes');
    const make = (name: string, files: string[]) => {
      const d = join(dir, name);
      for (const f of files) { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), ''); }
      mkdirSync(d, { recursive: true });
      return d;
    };
    expect(checkCodexHome(make('ok', ['auth.json', 'auth.json.lock', 'installation_id', 'logs_2.sqlite', 'state_5.sqlite-wal', 'tmp/x', 'log/y', 'skills/.system/a/SKILL.md']))).toBeNull();
    expect(checkCodexHome(make('config', ['auth.json', 'config.toml']))).toBe('config.toml');
    expect(checkCodexHome(make('hooks', ['hooks.json']))).toBe('hooks.json');
    expect(checkCodexHome(make('agents', ['AGENTS.md']))).toBe('AGENTS.md');
    expect(checkCodexHome(make('skill', ['skills/mine/SKILL.md']))).toBe('skills');
    expect(checkCodexHome(make('rules', ['rules/default.rules']))).toBe('rules');
    expect(checkCodexHome(join(dir, 'none'))).toBe('missing');
  });

  test('history is replayed newest last within a budget', () => {
    expect(withHistory('now', [])).toBe('now');
    const h = [{ person: 'a', answer: 'A' }, { person: 'b', answer: 'B' }];
    expect(withHistory('now', h)).toBe('[Earlier in this conversation]\nPerson: a\nYou: A\n\nPerson: b\nYou: B\n[/Earlier]\n\nnow');
    expect(withHistory('now', h, 20)).toBe('[Earlier in this conversation]\nPerson: b\nYou: B\n[/Earlier]\n\nnow');
  });
});

describe('the Codex provider, against a stand-in codex', () => {
  test('info: offered only when the isolation check passes and Home Studio\'s login is ready', async () => {
    const signedOut = join(base, 'signed-out'), leaky = join(base, 'leaky');
    for (const d of [signedOut, leaky]) mkdirSync(d, { recursive: true });
    writeFileSync(join(leaky, 'config.toml'), '');
    const [ok, shell, skills, missing, nowhere, out, config, model] = await Promise.all([{}, { bin: bins.shell }, { bin: bins.skills }, { bin: join(base, 'missing') },
      { codexHome: join(base, 'nowhere') }, { codexHome: signedOut }, { codexHome: leaky }, { model: 'gpt-nope' }].map((o) => provider(o).info()));
    expect(ok!).toMatchObject({ id: 'codex', available: true, version: 'codex-cli 9.9.9' });
    expect(ok!.destination).toContain('OpenAI');
    expect(ok!.destination).toContain('gpt-test');
    expect(shell).toMatchObject({ available: false, note: expect.stringContaining('offers exec_command through exec') });
    expect(skills).toMatchObject({ available: false, note: expect.stringContaining('lists skills') });
    expect(missing).toMatchObject({ available: false });
    expect(nowhere).toMatchObject({ available: false, note: expect.stringContaining('codex login') });
    expect(out).toMatchObject({ available: false, note: expect.stringContaining('codex login') });
    expect(config).toMatchObject({ available: false, note: expect.stringContaining('config.toml') });
    expect(model).toMatchObject({ available: false, note: expect.stringContaining('gpt-nope') });
    // the check ran with an empty login folder and the turn's own settings
    const check = (await calls()).find((c) => c.argv[0] === 'debug' && c.argv[1] === 'prompt-input' && c.argv.some((a: string) => a.startsWith('mcp_servers.')));
    expect(check.argv).toContain('--disable');
    expect(check.argv).toContain('mcp_servers.home-studio.required=true');
    expect(check.env.CODEX_HOME).not.toBe(home);
  }, 60_000);

  test('a turn: message on stdin, exact argv, private HOME; text, tools and usage; the next turn replays the first', async () => {
    process.env.FAKE_SECRET = 'leak';
    const s = sessions();
    const ctx = { floor: 'main' };
    try {
      const ev = await turn(s, req({ message: 'what is here?', context: ctx }));
      expect(ev.map((e) => e.type)).toEqual(['start', 'text', 'tool', 'text', 'done']);
      expect(textOf(ev)).toBe('Looking.\n\nHello there.');
      expect(ev.find((e) => e.type === 'tool')).toEqual({ type: 'tool', name: 'inspect', summary: 'Listing rooms' });
      expect(ev.at(-1)).toEqual({ type: 'done', usage: { inputTokens: 120, outputTokens: 10 } });
      const folder = s.folderOf('conv-codex')!;
      const call = (await calls()).filter((c) => c.argv[0] === 'exec').at(-1);
      expect(call.argv).toEqual(codexArgs({ bin: bins.isolated!, model: 'gpt-test', catalog: join(folder, 'codex', 'catalog.json'), folder }).slice(1));
      expect(call.stdin).toBe(contextText(ctx) + 'what is here?');
      expect(call.argv.join(' ')).not.toContain('what is here?');
      expect(realpathSync(call.cwd)).toBe(realpathSync(folder));
      expect(call.env).toEqual({ HOME: join(folder, 'codex', 'home'), CODEX_HOME: home, HOME_STUDIO_CACHE: join(folder, 'cache'), SECRET: null });
      expect(JSON.parse(await readFile(join(folder, 'codex', 'catalog.json'), 'utf8')).models[0]).toMatchObject({ slug: 'gpt-test', apply_patch_tool_type: null });

      const ev2 = await turn(s, req({ message: 'and now?' }));
      expect(textOf(ev2)).toBe('Looking.\n\nHello again.');
      const second = (await calls()).filter((c) => c.argv[0] === 'exec').at(-1);
      expect(second.stdin).toBe(`[Earlier in this conversation]\nPerson: ${contextText(ctx)}what is here?\nYou: Looking.\n\nHello there.\n[/Earlier]\n\nand now?`);
    } finally { delete process.env.FAKE_SECRET; }
  }, 60_000);

  test('a proposal stored during the turn is sent once the tool call finishes', async () => {
    const ev = await turn(sessions(), req({ conversation: 'conv-xprop', message: 'propose a move' }));
    const kinds = ev.map((e) => e.type);
    expect(kinds.indexOf('proposal')).toBeGreaterThan(kinds.lastIndexOf('tool'));
    expect(kinds.at(-1)).toBe('done');
    const p = ev.find((e) => e.type === 'proposal');
    expect(p?.type === 'proposal' && [p.proposal.title, p.proposal.revision]).toEqual(['Bigger cabinet', revisionOf(DRAFT)]);
  }, 60_000);

  test('anything besides Home Studio\'s tools stops the turn', async () => {
    const s = sessions();
    expect((await turn(s, req({ conversation: 'conv-xsh', message: 'shell' }))).at(-1)).toEqual({ type: 'error', code: 'provider_failed',
      message: 'Codex tried to use something besides Home Studio\'s tools (command_execution), so the turn was stopped' });
    expect((await turn(s, req({ conversation: 'conv-xot', message: 'other' }))).at(-1)).toEqual({ type: 'error', code: 'provider_failed',
      message: 'Codex tried to use something besides Home Studio\'s tools (mcp_tool_call ha_restart on ha-mcp), so the turn was stopped' });
  }, 60_000);

  test('errors: a failed turn, a crash, a login folder that changed', async () => {
    const s = sessions();
    expect((await turn(s, req({ conversation: 'conv-xf1', message: 'fail' }))).at(-1)).toEqual({ type: 'error', code: 'provider_failed', message: 'codex: Not logged in' });
    expect((await turn(s, req({ conversation: 'conv-xf2', message: 'crash' }))).at(-1)).toEqual({ type: 'error', code: 'provider_failed', message: 'codex ended with status 3 and no answer: something broke' });
    const later = join(base, 'later'); mkdirSync(later, { recursive: true }); writeFileSync(join(later, 'auth.json'), '{}');
    const p = provider({ codexHome: later });
    expect((await p.info()).available).toBe(true);
    writeFileSync(join(later, 'hooks.json'), '{}');
    const s2 = sessions({ providers: [p] });
    expect((await turn(s2, req({ conversation: 'conv-xf3' }))).at(-1)).toMatchObject({ type: 'error', code: 'unavailable' });
  }, 60_000);

  test('Stop kills the process it started', async () => {
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const s = sessions(), stop = new AbortController();
    const t = await s.start(req({ conversation: 'conv-xhang', message: 'hang' }));
    const events: AgentEvent[] = [];
    const run = t.run((e) => events.push(e), stop.signal);
    for (const end = Date.now() + 30_000; Date.now() < end && !events.some((e) => e.type === 'text');) await Bun.sleep(25);   // time, not a count: slow under a loaded landing (#760)
    const pid = (await calls()).filter((c) => c.stdin === 'hang').at(-1).pid;
    expect(alive(pid)).toBe(true);
    stop.abort();
    await run;
    expect(events.at(-1)).toEqual({ type: 'error', code: 'provider_failed', message: 'stopped' });
    expect(alive(pid)).toBe(false);
  }, 60_000);

  test('the server offers Codex beside Claude; with the fake provider only when asked', async () => {
    const ids = async (o: Parameters<typeof createAgentApi>[0]) => {
      const api = createAgentApi({ claude: { bin: join(base, 'no-claude') }, ...o });
      try { return api.sessions.ids(); } finally { await api.close(); }
    };
    expect(await ids({ fake: false, codex: { bin: bins.isolated, codexHome: home } })).toEqual(['claude', 'codex', 'anthropic-api']);
    expect(await ids({ fake: true })).toEqual(['claude', 'fake']);
    expect(await ids({ fake: true, codex: { bin: bins.isolated } })).toEqual(['claude', 'codex', 'fake']);
    expect(await ids({ fake: false, codex: false })).toEqual(['claude', 'anthropic-api']);
    expect(await ids({ fake: false, codex: false, anthropicApi: false })).toEqual(['claude']);
    expect(await ids({ fake: true, anthropicApi: {} })).toEqual(['claude', 'anthropic-api', 'fake']);
  });
});

describe('one-shot tasks with Codex (#431)', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]).toString('base64');
  async function task(input: object, p = provider(), signal = new AbortController().signal) {
    const events: TaskEvent[] = [];
    await runTask({ turnMs: 15_000 }, p, parseTaskRequest({ provider: 'codex', kind: 'furniture', input }, ['codex']), await sessions({ providers: [p] }).reserve(), (e) => events.push(e), signal);
    return events;
  }
  beforeAll(() => writeFileSync(join(base, 'answer.json'), JSON.stringify(EXAMPLE)));

  test('exact argv: the chat\'s limits, no MCP server, no question tool', () => {
    const o = { bin: 'c', model: 'm', catalog: 'x', folder: '/f', systemPrompt: 'S' };
    const chat = codexArgs(o), one = codexTaskArgs(o);
    expect(one.join(' ')).not.toContain('mcp_servers');
    const kept = chat.filter((a, i) => !a.startsWith('mcp_servers.') && !chat[i + 1]?.startsWith('mcp_servers.'));
    expect(one).toEqual([...kept.slice(0, -1), '-c', 'tools.experimental_request_user_input.enabled=false', '-']);
  });

  test('verifyNoTools: not one tool, and only on output that shows the message', () => {
    const user = { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] };
    const offer = (...items: object[]) => verifyNoTools(JSON.stringify([...items, user]), 'hello');
    expect(offer()).toEqual([]);
    expect(offer({ type: 'additional_tools', tools: [] })).toEqual([]);
    expect(offer({ type: 'additional_tools', tools: [{ type: 'tool_search' }, { type: 'namespace', name: 'functions', tools: [{ name: 'exec' }] }] })).toEqual(['offers tool_search', 'offers functions/exec']);
    expect(offer({ type: 'additional_tools', tools: { exec: {} } })).toEqual(['offers ?']);
    expect(offer({ type: 'message', role: 'developer', content: [], tools: [{ name: 'x' }] })).toEqual(['offers x']);
    expect(offer({ type: 'something_new' })).toEqual(['has something_new']);
    expect(offer({ type: 'message', role: 'developer', content: [{ text: '<skills_instructions>' }] })).toEqual(['lists skills']);
    expect(verifyNoTools('[]', 'hello')).toEqual(['does not show the message']);
    expect(verifyNoTools('{}', 'hello')).toHaveLength(1);
    expect(verifyNoTools('nope', 'hello')).toHaveLength(1);
  });

  test('the catalog loses the script runner and tool search', () => {
    expect(JSON.parse(taskCatalog('{"models":[{"slug":"a","tool_mode":"code_mode_only","supports_search_tool":true}]}')).models).toEqual([{ slug: 'a', supports_search_tool: false }]);
  });

  test('offered only when no tool is left; else chat still works and says so', async () => {
    const [ok, no] = await Promise.all([provider().info(), provider({ bin: bins.tasktool }).info()]);
    expect(ok).toMatchObject({ available: true, tasks: true, taskDestination: expect.stringContaining('OpenAI') });
    expect(ok.note).not.toContain('Claude Code');
    expect(no).toMatchObject({ available: true, tasks: false, note: expect.stringContaining('need Claude Code') });
    expect((await task({ text: 'a chair' }, provider({ bin: bins.tasktool }))).at(-1)).toMatchObject({ type: 'error', code: 'unavailable' });
  }, 60_000);

  test('asked again with what was said and the pictures; the answer is the last message', async () => {
    const ev = await task({ text: 'bad chair', photos: [{ type: 'image/jpeg', data: jpeg }] });
    expect(ev.map((e) => (e.type === 'step' ? e.step : e.type))).toEqual(['asking', 'checking', 'fixing', 'checking', 'result', 'done']);
    expect(ev.at(-1)).toEqual({ type: 'done', usage: { inputTokens: 20, outputTokens: 6 } });
    const [a, b] = (await calls()).filter((c) => c.argv[0] === 'exec').slice(-2);
    for (const c of [a, b]) {
      expect(c.argv).toContain(`developer_instructions=${JSON.stringify(SYSTEM)}`);
      expect(c.argv.filter((x: string) => x === '-i')).toHaveLength(1);
      expect(c.argv.join(' ')).not.toContain('bad chair');
      expect(c.env.CODEX_HOME).toBe(home);
    }
    expect(b.stdin).toStartWith('[Earlier in this conversation]');
    expect(b.stdin).toContain('That answer cannot be used');
  }, 60_000);

  test('a tool used all the same stops it; Stop ends it', async () => {
    expect((await task({ text: 'shell' })).at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('none is allowed (tool_call exec)') });
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 400);
    expect((await task({ text: 'hang' }, provider(), stop.signal)).at(-1)).toEqual({ type: 'error', code: 'provider_failed', message: 'stopped' });
  }, 60_000);
});
