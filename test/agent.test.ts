// The editor chat's server side (#274): request checks, conversations, the fake provider and the Claude Code provider
// run against a stand-in `claude` (test/fixtures/agent/fake-claude.ts). The real model is never called here.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { claudeArgs, createClaudeProvider, mcpConfig, SYSTEM_PROMPT, transcriptDir } from '../src/agent/claude.ts';
import { createFakeProvider } from '../src/agent/fake.ts';
import { AgentSessions, contextText, parseChatRequest, revisionOf } from '../src/agent/sessions.ts';
import { LIMITS, type AgentEvent, type ChatRequest } from '../src/agent/protocol.ts';

const DRAFT = readFileSync(resolve(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const FAKE_CLAUDE = resolve(import.meta.dir, 'fixtures/agent/fake-claude.ts');
let base: string, bin: string, log: string;
const made: AgentSessions[] = [];

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'hs-agent-'));
  bin = join(base, 'claude');
  log = join(base, 'claude.log');
  await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_CLAUDE}" "$@"\n`, { mode: 0o755 });
});
afterAll(async () => {
  await Promise.all(made.map((s) => s.close()));
  await rm(base, { recursive: true, force: true });
});

const sessions = (o: Partial<ConstructorParameters<typeof AgentSessions>[0]> = {}) => {
  const s = new AgentSessions({ providers: [createFakeProvider({ delayMs: 0 })], root: base, ...o });
  made.push(s);
  return s;
};
const req = (o: Partial<ChatRequest> = {}): ChatRequest => ({ provider: 'fake', conversation: 'conv-0001', message: 'hello', draft: { text: DRAFT }, ...o });
async function turn(s: AgentSessions, r: ChatRequest, signal = new AbortController().signal): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  await (await s.start(r)).run((e) => events.push(e), signal);
  return events;
}
const textOf = (ev: AgentEvent[]) => ev.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join('');

describe('requests', () => {
  test('checked field by field; unknown fields refused', () => {
    const ok = { provider: 'fake', conversation: 'abcdefgh', message: 'hi', draft: { text: 'x' }, context: { view: 'plan', floor: 'main', selection: [{ kind: 'room', id: 'studio', label: 'Studio' }] } };
    expect(parseChatRequest(ok, ['fake'])).toEqual(ok as ChatRequest);
    const bad = (v: object, ids: any[] = ['fake']) => expect(() => parseChatRequest({ ...ok, ...v }, ids)).toThrow();
    bad({ provider: 'claude' });
    bad({}, ['claude']);
    bad({ conversation: 'short' }); bad({ conversation: 'UPPER-CASE-1' }); bad({ conversation: 'x'.repeat(65) });
    bad({ message: '   ' }); bad({ message: 'x'.repeat(LIMITS.message + 1) });
    bad({ draft: 'text' }); bad({ draft: { text: 'x', path: '/etc' } });
    bad({ context: { view: 'roof' } }); bad({ context: { house: 'x' } });
    bad({ context: { selection: Array.from({ length: LIMITS.selection + 1 }, () => ({ kind: 'room', id: 'a', label: 'A' })) } });
    bad({ context: { selection: [{ kind: 'room', id: 'a', label: 'A', path: 'x' }] } });
    bad({ extra: 1 });
    expect(parseChatRequest({ ...ok, message: 'x'.repeat(LIMITS.message) }, ['fake']).message.length).toBe(LIMITS.message);
  });
  test('context reads as a short block before the message', () => {
    expect(contextText()).toBe('');
    expect(contextText({})).toBe('');
    expect(contextText({ view: 'plan', floor: 'main', selection: [{ kind: 'room', id: 'studio', label: 'The\nStudio' }] }))
      .toBe('[Editor]\nview: plan\nfloor: main\nselected: room studio "The Studio"\n[/Editor]\n\n');
  });
});

describe('the Claude Code command', () => {
  test('exact argv: only the home-studio server, no shell, files, web, settings or --write', () => {
    expect(claudeArgs({ bin: '/bin/claude', model: 'haiku', mcpConfig: '/t/mcp.json' })).toEqual([
      '/bin/claude', '-p', '--model', 'haiku', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--mcp-config', '/t/mcp.json', '--strict-mcp-config', '--tools', '', '--allowedTools', 'mcp__home-studio',
      '--setting-sources', '', '--disable-slash-commands', '--no-chrome', '--system-prompt', SYSTEM_PROMPT,
    ]);
    expect(claudeArgs({ bin: 'c', model: 'm', mcpConfig: 'x', resume: 's-1' }).slice(-2)).toEqual(['--resume', 's-1']);
    const cfg = mcpConfig('/t/house', '/bin/bun', '/repo/src/cli/main.ts');
    expect(cfg).toEqual({ mcpServers: { 'home-studio': { command: '/bin/bun', args: ['/repo/src/cli/main.ts', 'mcp', '/t/house'] } } });
    expect(JSON.stringify(cfg)).not.toContain('--write');
  });
  test('transcripts are only ever looked for under our own folders', () => {
    expect(transcriptDir('/nonexistent/home-studio-chat-1-abc')).toBeNull();
    expect(transcriptDir(base)).toBeNull();
  });
});

describe('conversations with the fake provider', () => {
  test('a turn streams start, text, a tool and done; the draft is written to a private folder', async () => {
    const s = sessions();
    const ev = await turn(s, req({ context: { view: 'plan' } }));
    expect(ev[0]).toEqual({ type: 'start', revision: revisionOf(DRAFT), sent: { message: 5, draft: DRAFT.length, context: contextText({ view: 'plan' }).length } });
    expect(ev.some((e) => e.type === 'tool' && e.name === 'inspect')).toBe(true);
    expect(textOf(ev)).toBe('Fake answer 1. The draft has 2 floors. You wrote 5 characters.');
    expect(ev.at(-1)).toEqual({ type: 'done', usage: { inputTokens: 100, outputTokens: 20, costUsd: 0 } });
    const folder = s.folderOf('conv-0001')!;
    expect(await readFile(join(folder, 'house', 'house.yaml'), 'utf8')).toBe(DRAFT);
    expect(textOf(await turn(s, req()))).toStartWith('Fake answer 2.');   // continues the session
    await s.forget('conv-0001');
    expect(existsSync(folder)).toBe(false);
  });

  test('"propose" stores a real proposal against this turn\'s draft; older proposals are not sent again', async () => {
    const s = sessions();
    const ev = await turn(s, req({ conversation: 'conv-prop1', message: 'please propose something' }));
    const p = ev.find((e) => e.type === 'proposal');
    expect(p?.type === 'proposal' && p.proposal.revision).toBe(revisionOf(DRAFT));
    expect(p?.type === 'proposal' && p.proposal.groups[0]!.ops).toEqual([{ op: 'room.rename', room: 'studio', floor: 'main', name: 'Studio (proposed)' }] as any);
    expect(textOf(ev)).toContain('I proposed renaming Studio (rename-studio).');
    expect(ev.at(-1)?.type).toBe('done');
    // the draft changes: the old proposal is now bound to an older revision and is not re-sent
    const edited = DRAFT.replace('Workshop', 'Workshop 2');
    const ev2 = await turn(s, req({ conversation: 'conv-prop1', message: 'hello', draft: { text: edited } }));
    expect(ev2.filter((e) => e.type === 'proposal')).toEqual([]);
    expect(ev2[0]).toMatchObject({ type: 'start', revision: revisionOf(edited) });
    const ev3 = await turn(s, req({ conversation: 'conv-prop1', message: 'propose again', draft: { text: edited } }));
    const p3 = ev3.filter((e) => e.type === 'proposal');
    expect(p3.length).toBe(1);
    expect(p3[0]!.type === 'proposal' && [p3[0].proposal.id, p3[0].proposal.revision]).toEqual(['rename-studio-2', revisionOf(edited)]);
  });

  test('busy: one turn per conversation, LIMITS.running at once', async () => {
    const s = sessions();
    const slow = (c: string) => s.start(req({ conversation: c, message: 'slow' }));
    const stop = new AbortController();
    const a = await slow('conv-busy1'), b = await slow('conv-busy2');
    await expect(slow('conv-busy1')).rejects.toMatchObject({ code: 'busy' });
    await expect(slow('conv-busy3')).rejects.toMatchObject({ code: 'busy' });
    const ea: AgentEvent[] = [];
    const runs = [a.run((e) => ea.push(e), stop.signal), b.run(() => {}, stop.signal)];
    stop.abort();
    await Promise.all(runs);
    expect(ea.at(-1)).toEqual({ type: 'error', code: 'provider_failed', message: 'stopped' });
    expect(s.running).toBe(0);
    expect((await turn(s, req({ conversation: 'conv-busy3' }))).at(-1)?.type).toBe('done');
  });

  test('a turn that runs too long ends with timeout', async () => {
    const s = sessions({ turnMs: 150 });
    const ev = await turn(s, req({ conversation: 'conv-slow1', message: 'slow' }));
    expect(ev.at(-1)).toMatchObject({ type: 'error', code: 'timeout' });
    expect(s.running).toBe(0);
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

  test('failures and closing', async () => {
    const s = sessions();
    expect((await turn(s, req({ conversation: 'conv-fail1', message: 'fail' }))).at(-1)).toEqual({ type: 'error', code: 'provider_failed', message: 'the fake provider was asked to fail' });
    const folder = s.folderOf('conv-fail1')!;
    expect(existsSync(folder)).toBe(true);
    await s.close();
    expect(existsSync(folder)).toBe(false);
    await expect(s.start(req())).rejects.toMatchObject({ code: 'unavailable' });
  });

  test('old conversations make room for new ones', async () => {
    const s = sessions({ maxConversations: 2 });
    await turn(s, req({ conversation: 'conv-old01' }));
    await turn(s, req({ conversation: 'conv-old02' }));
    const first = s.folderOf('conv-old01')!;
    await turn(s, req({ conversation: 'conv-old03' }));
    expect(s.size).toBe(2);
    expect(s.folderOf('conv-old01')).toBeUndefined();
    expect(existsSync(first)).toBe(false);
  });
});

describe('the Claude Code provider, against a stand-in claude', () => {
  const claude = () => sessions({ providers: [createClaudeProvider({ bin, model: 'haiku', killMs: 500 })] });
  const creq = (o: Partial<ChatRequest> = {}) => req({ provider: 'claude', conversation: 'conv-claude', ...o });
  const calls = async () => (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

  test('info names the destination and version', async () => {
    process.env.FAKE_CLAUDE_LOG = log;
    const i = await createClaudeProvider({ bin, model: 'haiku' }).info();
    expect(i).toMatchObject({ id: 'claude', available: true, version: '9.9.9 (Fake Claude)' });
    expect(i.destination).toContain('Anthropic');
    expect(await createClaudeProvider({ bin: join(base, 'missing') }).info()).toMatchObject({ available: false });
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

  test('a turn: message on stdin, exact argv, its own folder; events and usage; the next turn resumes', async () => {
    process.env.FAKE_CLAUDE_LOG = log;
    const prev = process.env.CLAUDECODE;
    process.env.CLAUDECODE = '1';
    const s = claude();
    const ctx = { floor: 'main' };
    try {
      const ev = await turn(s, creq({ message: 'what is here?', context: ctx }));
      expect(ev.map((e) => e.type)).toEqual(['start', 'text', 'text', 'tool', 'text', 'done']);
      expect(textOf(ev)).toBe('Hello there.');
      expect(ev.find((e) => e.type === 'tool')).toEqual({ type: 'tool', name: 'inspect', summary: 'Listing rooms' });
      expect(ev.at(-1)).toEqual({ type: 'done', usage: { inputTokens: 114, outputTokens: 7, costUsd: 0.0012 } });
      const folder = s.folderOf('conv-claude')!;
      const call = (await calls()).filter((c) => c.argv[0] !== '--version').at(-1);
      expect(call.argv).toEqual(claudeArgs({ bin, model: 'haiku', mcpConfig: join(folder, 'mcp.json') }).slice(1));
      expect(call.stdin).toBe(contextText(ctx) + 'what is here?');
      expect(call.argv.join(' ')).not.toContain('what is here?');
      expect(await import('node:fs').then((f) => f.realpathSync(call.cwd))).toBe(await import('node:fs').then((f) => f.realpathSync(folder)));
      expect(call.cache).toBe(join(folder, 'cache'));
      expect(call.claudecode).toBeNull();
      expect(JSON.parse(await readFile(join(folder, 'mcp.json'), 'utf8'))).toEqual(mcpConfig(join(folder, 'house')));

      const ev2 = await turn(s, creq({ message: 'and now?' }));
      expect(textOf(ev2)).toBe('Hello again.');
      expect((await calls()).at(-1).argv.slice(-2)).toEqual(['--resume', 'fake-session-1']);
      expect((await calls()).at(-1).stdin).toBe('and now?');
      await turn(s, creq({ message: 'and after an edit?', draft: { text: DRAFT + '# more\n' } }));
      expect((await calls()).at(-1).stdin).toBe(contextText({}, true) + 'and after an edit?');
      expect(contextText({}, true)).toContain('draft: edited');
    } finally { if (prev === undefined) delete process.env.CLAUDECODE; else process.env.CLAUDECODE = prev; }
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

  test('a proposal stored during the turn is sent once the tool call finishes', async () => {
    process.env.FAKE_CLAUDE_LOG = log;
    const ev = await turn(claude(), creq({ conversation: 'conv-cprop', message: 'propose a move' }));
    const kinds = ev.map((e) => e.type);
    expect(kinds.indexOf('proposal')).toBeGreaterThan(kinds.indexOf('tool'));
    expect(kinds.at(-1)).toBe('done');
    const p = ev.find((e) => e.type === 'proposal');
    expect(p?.type === 'proposal' && [p.proposal.title, p.proposal.revision]).toEqual(['Bigger cabinet', revisionOf(DRAFT)]);
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

  test('errors: an error result, a crash', async () => {
    process.env.FAKE_CLAUDE_LOG = log;
    const s = claude();
    expect((await turn(s, creq({ conversation: 'conv-cerr1', message: 'error' }))).at(-1)).toEqual({ type: 'error', code: 'provider_failed', message: 'claude: Not logged in' });
    expect((await turn(s, creq({ conversation: 'conv-cerr2', message: 'crash' }))).at(-1)).toEqual({ type: 'error', code: 'provider_failed', message: 'claude ended with status 3 and no answer: something broke' });
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

  test('Stop and timeouts kill the process it started', async () => {
    process.env.FAKE_CLAUDE_LOG = log;
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const s = claude(), stop = new AbortController();
    const t = await s.start(creq({ conversation: 'conv-chang', message: 'hang' }));
    const events: AgentEvent[] = [];
    const run = t.run((e) => events.push(e), stop.signal);
    for (let i = 0; i < 1200 && !events.some((e) => e.type === 'text'); i++) await Bun.sleep(25);
    const pid = (await calls()).filter((c) => c.stdin === 'hang').at(-1).pid;
    expect(alive(pid)).toBe(true);
    stop.abort();
    await run;
    expect(events.at(-1)).toEqual({ type: 'error', code: 'provider_failed', message: 'stopped' });
    expect(alive(pid)).toBe(false);

    const quick = sessions({ providers: [createClaudeProvider({ bin, killMs: 200 })], turnMs: 1500 });
    const ev = await turn(quick, creq({ conversation: 'conv-chang2', message: 'hang' }));
    expect(ev.at(-1)).toMatchObject({ type: 'error', code: 'timeout' });
    expect(alive((await calls()).filter((c) => c.stdin === 'hang').at(-1).pid)).toBe(false);
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
});
