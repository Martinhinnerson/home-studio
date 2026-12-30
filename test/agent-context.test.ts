// What a chat turn keeps and is told (#273): the house's model files, the person's decisions on proposals and the
// conversation after Stop. Stand-in `claude` only; no model is called.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createClaudeProvider } from '../src/agent/claude.ts';
import { createCodexProvider } from '../src/agent/codex.ts';
import { syncAssets, type Copied } from '../src/agent/assets.ts';
import type { Provider } from '../src/agent/provider.ts';
import { AgentSessions, contextText, parseChatRequest } from '../src/agent/sessions.ts';
import type { AgentEvent, ChatRequest } from '../src/agent/protocol.ts';

const DRAFT = readFileSync(resolve(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const FAKE_CLAUDE = resolve(import.meta.dir, 'fixtures/agent/fake-claude.ts');
const libraryModel = readdirSync(resolve(import.meta.dir, '../library/models'), { withFileTypes: true }).find((e) => e.isDirectory())!.name;
let base: string, bin: string, log: string;
const made: AgentSessions[] = [];

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'hs-agent-ctx-'));
  bin = join(base, 'claude');
  log = join(base, 'claude.log');
  await writeFile(bin, `#!/bin/sh\nFAKE_CLAUDE_LOG="${log}" exec "${process.execPath}" "${FAKE_CLAUDE}" "$@"\n`, { mode: 0o755 });
});
afterAll(async () => {
  await Promise.all(made.map((s) => s.close()));
  await rm(base, { recursive: true, force: true });
});

const sessions = () => {
  const s = new AgentSessions({ providers: [createClaudeProvider({ bin, model: 'haiku', killMs: 200 })], root: base });
  made.push(s);
  return s;
};
const req = (o: Partial<ChatRequest> = {}): ChatRequest => ({ provider: 'claude', conversation: 'conv-ctx1', message: 'hello', draft: { text: DRAFT }, ...o });
async function turn(s: AgentSessions, r: ChatRequest, stopAt?: AgentEvent['type']): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [], ac = new AbortController();
  await (await s.start(r)).run((e) => { events.push(e); if (e.type === stopAt) ac.abort(); }, ac.signal);
  return events;
}
const calls = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { argv: string[]; stdin: string }).filter((c) => c.argv[0] !== '--version');

describe('Stop on a first turn', () => {
  test('once the agent has answered something, the next message resumes that session', async () => {
    const s = sessions();
    await turn(s, req({ message: 'hang please' }), 'text');
    await turn(s, req({ message: 'and then?' }));
    const last = calls().at(-1)!;
    expect(last.argv.slice(-2)).toEqual(['--resume', 'fake-session-1']);
    expect(last.stdin).not.toContain('[Earlier');
  });
  test('before the agent has a session, the next message carries the stopped one', async () => {
    const s = sessions();
    await turn(s, req({ conversation: 'conv-ctx2', message: 'remember PELICAN' }), 'start');
    await turn(s, req({ conversation: 'conv-ctx2', message: 'what was the word?' }));
    const last = calls().at(-1)!;
    expect(last.argv).not.toContain('--resume');
    expect(last.stdin).toContain('remember PELICAN');
    await turn(s, req({ conversation: 'conv-ctx2', message: 'again' }));
    expect(calls().at(-1)!.stdin).not.toContain('PELICAN');
  });
});

test('Stop on a first Codex turn: the next one replays what was asked', async () => {
  const codex = join(base, 'codex'), seen = join(base, 'codex.log'), home = join(base, 'codex-home');
  await writeFile(codex, `#!/bin/sh\nexec "${process.execPath}" "${resolve(import.meta.dir, 'fixtures/agent/fake-codex.ts')}" "${seen}" isolated "$@"\n`, { mode: 0o755 });
  await mkdir(home);
  await writeFile(join(home, 'auth.json'), '{}');
  const s = new AgentSessions({ providers: [createCodexProvider({ bin: codex, codexHome: home, killMs: 200 })], root: base });
  made.push(s);
  await turn(s, req({ provider: 'codex', conversation: 'conv-ctx6', message: 'hang, the word is PELICAN' }), 'text');
  await turn(s, req({ provider: 'codex', conversation: 'conv-ctx6', message: 'what was the word?' }), 'text');
  const last = readFileSync(seen, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((c) => c.argv[0] === 'exec').at(-1);
  expect(last.stdin).toContain('the word is PELICAN');
  expect(last.stdin).toContain('(stopped before finishing)');
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

describe('decisions on proposals', () => {
  test('checked and written into the context block', () => {
    const body = { provider: 'claude', conversation: 'conv-ctx3', message: 'hi', draft: { text: 'x' }, house: 'villa',
      decisions: [{ id: 'a', decision: 'accepted', groups: ['g1'] }, { id: 'b', decision: 'rejected' }, { id: 'c', decision: 'undone' }] };
    const r = parseChatRequest(body, ['claude']);
    expect(r).toEqual(body as ChatRequest);
    const text = contextText({}, false, r.decisions);
    expect(text).toContain('proposal a: accepted by the person, groups g1');
    expect(text).toContain('proposal b: rejected by the person');
    expect(text).toContain('proposal c: accepted and then undone');
    for (const bad of [[{ id: 'a', decision: 'maybe' }], [{ id: 'a', decision: 'accepted', path: 'x' }], 'a']) {
      expect(() => parseChatRequest({ ...body, decisions: bad }, ['claude'])).toThrow();
    }
  });
  test('a turn sends them to the agent', async () => {
    await turn(sessions(), req({ conversation: 'conv-ctx4', decisions: [{ id: 'rename-studio', decision: 'rejected' }] }));
    expect(calls().at(-1)!.stdin).toContain('proposal rename-studio: rejected by the person');
  });
});

describe("the house's own files", () => {
  const draft = (model: string) => DRAFT + `\nx_assets: ['${model}']\n`;
  async function house() {
    const dir = await mkdtemp(join(base, 'house-'));
    await mkdir(join(dir, 'models'));
    await writeFile(join(dir, 'models/chair.glb'), 'glb');
    await writeFile(join(base, 'outside.glb'), 'secret');
    await symlink(join(base, 'outside.glb'), join(dir, 'models/out.glb'));
    await symlink('chair.glb', join(dir, 'models/inside.glb'));
    await writeFile(join(dir, '.env'), 'secret');
    await symlink('../.env', join(dir, 'models/env.glb'));
    return dir;
  }
  test('only referenced asset files inside the folder are copied, read-only, within limits', async () => {
    const source = await house(), target = await mkdtemp(join(base, 'target-')), copied: Copied = new Map();
    const names = ['models/chair.glb', './models/inside.glb', 'models/out.glb', 'models/env.glb', '../outside.glb',
      join(base, 'outside.glb'), 'models/none.glb', 'data/ha.json', 'house.yaml'];
    const notes = await syncAssets(`a: ${JSON.stringify(names)}`, source, target, copied);
    expect([...copied.keys()]).toEqual(['models/chair.glb', 'models/inside.glb']);
    const made = await stat(join(target, 'models/inside.glb'));
    expect(made.isFile() && (made.mode & 0o222) === 0).toBe(true);
    expect(existsSync(join(target, 'models/out.glb')) || existsSync(join(target, 'models/env.glb'))).toBe(false);
    expect(notes.join()).toContain('models/out.glb');
    expect(notes.join()).toContain('../outside.glb');
    expect(notes.join()).not.toContain('none.glb');
    // a changed file is copied again; one the draft no longer names is removed
    await writeFile(join(source, 'models/chair.glb'), 'glb2');
    await syncAssets('a: models/chair.glb', source, target, copied);
    expect(readFileSync(join(target, 'models/chair.glb'), 'utf8')).toBe('glb2');
    expect(existsSync(join(target, 'models/inside.glb'))).toBe(false);
    const small = await syncAssets('a: models/chair.glb', source, target, copied, { files: 1, file: 2, total: 2 });
    expect(small.join()).toContain('too large');
    expect(existsSync(join(target, 'models/chair.glb'))).toBe(false);
    expect((await syncAssets('a: models/chair.glb', undefined, target, copied)).join()).toContain('not in your copy');
  });
  test('a turn puts them beside the draft, so health finds the model; an unknown house gets none', async () => {
    const source = await house();
    await writeFile(join(source, 'models/chair.glb'), readFileSync(resolve(import.meta.dir, '../library/models', libraryModel, 'model.glb')));
    let seen = '';
    const spy: Provider = { id: 'fake', info: async () => ({ id: 'fake', label: 'f', available: true, destination: 'here' }),
      turn: async (r) => {
        const p = Bun.spawnSync([process.execPath, resolve(import.meta.dir, '../src/cli/main.ts'), 'assets', r.house, '--json']);
        seen = p.stdout.toString();
        return {};
      } };
    const s = new AgentSessions({ providers: [spy], root: base, houseDir: (n) => (n === 'villa' ? source : undefined) });
    made.push(s);
    const request = req({ provider: 'fake', conversation: 'conv-ctx5', house: 'villa', draft: { text: draft('models/chair.glb') } });
    await turn(s, request);
    expect(JSON.parse(seen).totals.missing).toBe(0);
    await turn(s, { ...request, house: '../villa' });
    expect(JSON.parse(seen).totals.missing).toBe(1);
  });
});
