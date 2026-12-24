// The Claude Code provider (#274): the installed `claude` command, headless, with the person's own login. It gets the
// home-studio MCP server for the conversation's draft and nothing else: no shell, files, web, settings, hooks, plugins,
// skills or other MCP servers, and never `--write`. claudeArgs is the whole command line; test/agent.test.ts pins it.
import { realpathSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { AgentFailure, PHOTO_RULES_ENV, toolSummary, type Provider, type ProviderEvent, type TaskTurnRequest, type TaskTurnResult, type TurnRequest, type TurnResult } from './provider.ts';
import type { ProviderInfo } from './protocol.ts';

const MAIN = resolve(import.meta.dir, '../cli/main.ts');
const PREFIX = 'mcp__home-studio__';

export const SYSTEM_PROMPT = `You are the assistant inside Home Studio, an editor for a model of the person's house.
The person is editing a draft; you see a copy of it through the home-studio tools (house.yaml). Start with inspect.
You cannot change the draft. To suggest changes, create a proposal (tool proposal, action create, expect = the revision
from inspect, groups of edit operations; dry_run help="ops" lists them by family, help="ops <family|op>" gives fields). The person reviews proposals in the editor.
The draft can change between messages: inspect again before relying on earlier answers or proposing.
Each message may start with an [Editor] block saying what the person is looking at and has selected.
The editor shows each proposal as a card with Accept and Reject under your answer; you cannot accept or withdraw one.
The [Editor] block says which proposals they accepted, rejected or undid since your last answer; do not propose a
rejected change again unless asked. An older proposal shown as stale may be one they accepted: check the draft first.
Answer briefly, in the person's language, in plain sentences and short lists (no headings or tables). Call rooms and
things by name. Metres and degrees.`;

/** The MCP configuration: only home-studio, read-only, for the conversation's house folder. */
export function mcpConfig(houseDir: string, bun = process.execPath, main = MAIN, env?: Record<string, string>) {
  return { mcpServers: { 'home-studio': { command: bun, args: [main, 'mcp', houseDir], ...(env ? { env } : {}) } } };
}

/** The message as Claude Code's stream-json input: the photos (#403), then the text. One line, on stdin. */
export function imageMessage(prompt: string, images: { type: string; data: string }[]): string {
  const content = [...images.map((p) => ({ type: 'image', source: { type: 'base64', media_type: p.type, data: p.data } })), { type: 'text', text: prompt }];
  return JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n';
}

/** The command line, without the message (sent on stdin). */
export function claudeArgs(o: { bin: string; model: string; mcpConfig: string; resume?: string; systemPrompt?: string; images?: boolean }): string[] {
  return [
    o.bin, '-p',
    '--model', o.model,
    '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    // with photos the message is one stream-json line (imageMessage) instead of plain text
    ...(o.images ? ['--input-format', 'stream-json'] : []),
    '--mcp-config', o.mcpConfig, '--strict-mcp-config',
    '--tools', '',
    '--allowedTools', 'mcp__home-studio',
    '--setting-sources', '',
    '--disable-slash-commands',
    '--no-chrome',
    '--system-prompt', o.systemPrompt ?? SYSTEM_PROMPT,
    ...(o.resume ? ['--resume', o.resume] : []),
  ];
}

/** The command line of a one-shot task (#418): as claudeArgs, but with no MCP server at all (--strict-mcp-config with
 *  no --mcp-config), so there is no tool of any kind. */
export function claudeTaskArgs(o: { bin: string; model: string; systemPrompt: string; resume?: string; images?: boolean }): string[] {
  return [
    o.bin, '-p',
    '--model', o.model,
    '--output-format', 'stream-json', '--verbose',
    ...(o.images ? ['--input-format', 'stream-json'] : []),
    '--strict-mcp-config',
    '--tools', '',
    '--setting-sources', '',
    '--disable-slash-commands',
    '--no-chrome',
    '--system-prompt', o.systemPrompt,
    ...(o.resume ? ['--resume', o.resume] : []),
  ];
}

export interface ClaudeOptions {
  /** the executable; default HOME_STUDIO_CLAUDE_BIN or `claude` on PATH */
  bin?: string;
  /** default HOME_STUDIO_AGENT_MODEL or sonnet */
  model?: string;
  /** after SIGTERM, how long to wait before SIGKILL */
  killMs?: number;
}

/** Where Claude Code keeps the transcripts of sessions started in `folder` (so --resume works). */
export function transcriptDir(folder: string, configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')): string | null {
  let real: string;
  try { real = realpathSync(folder); } catch { return null; }
  return /home-studio-chat-\d+-[A-Za-z0-9]+$/.test(real) ? join(configDir, 'projects', real.replace(/[^a-zA-Z0-9]/g, '-')) : null;
}

/** The environment for claude: ours, without the markers of a Claude Code session the server may run inside. The MCP
 *  server keeps its revision snapshots in the conversation's folder, so they go when it does. */
function childEnv(folder?: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'CLAUDECODE' && k !== 'CLAUDE_CODE_ENTRYPOINT') env[k] = v;
  if (folder) env.HOME_STUDIO_CACHE = join(folder, 'cache');
  return env;
}

async function lines(stream: ReadableStream<Uint8Array>, take: (line: string) => void) {
  const decoder = new TextDecoder(); let buffer = '';
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    let at; while ((at = buffer.indexOf('\n')) >= 0) { take(buffer.slice(0, at)); buffer = buffer.slice(at + 1); }
  }
  if (buffer.trim()) take(buffer);
}

export function createClaudeProvider(opt: ClaudeOptions = {}): Provider {
  const bin = () => opt.bin ?? process.env.HOME_STUDIO_CLAUDE_BIN ?? Bun.which('claude');
  const model = () => opt.model ?? process.env.HOME_STUDIO_AGENT_MODEL ?? 'sonnet';
  let checked: { bin: string; info: Promise<{ version?: string; error?: string }> } | null = null;
  const probe = (b: string) => {
    if (checked?.bin !== b) checked = { bin: b, info: (async () => {
      try {
        const p = Bun.spawn([b, '--version'], { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', env: childEnv() });
        const timer = setTimeout(() => p.kill('SIGKILL'), 10_000);
        const [out, status] = await Promise.all([new Response(p.stdout).text(), p.exited]);
        clearTimeout(timer);
        return status === 0 ? { version: out.trim().split('\n')[0]!.replace(/\s*\(Claude Code\)$/, '').slice(0, 80) } : { error: `claude --version ended with status ${status}` };
      } catch (e) { return { error: `claude could not start: ${(e as Error).message.slice(0, 120)}` }; }
    })() };
    return checked.info;
  };

  return {
    id: 'claude',
    forget(folder: string) {
      const dir = transcriptDir(folder);
      if (dir) rmSync(dir, { recursive: true, force: true });
    },
    async info(): Promise<ProviderInfo> {
      const b = bin(), base = { id: 'claude' as const, label: 'Claude Code', destination: `Claude Code on this computer, model ${model()}: your message, the draft and the context go to Anthropic with your Claude login` };
      if (!b) return { ...base, available: false, note: 'Install Claude Code and sign in (claude), then reload.' };
      const v = await probe(b);
      if (v.error) return { ...base, available: false, note: v.error };
      return { ...base, available: true, photos: true, tasks: true, taskDestination: `Claude Code on this computer, model ${model()}: it goes to Anthropic with your Claude login`, version: v.version, note: 'It can read the draft and propose changes for you to review; it cannot save, publish or reach Home Assistant.' };
    },

    async turn(req: TurnRequest, emit: (e: ProviderEvent) => void): Promise<TurnResult> {
      const b = bin();
      if (!b) throw new AgentFailure('unavailable', 'Claude Code is not installed');
      const config = join(req.folder, 'mcp.json');
      await writeFile(config, JSON.stringify(mcpConfig(join(req.folder, 'house'), undefined, undefined, req.photoRules ? { ...PHOTO_RULES_ENV } : undefined)), { mode: 0o600 });
      const images = req.images?.length ? req.images : undefined;
      const argv = claudeArgs({ bin: b, model: model(), mcpConfig: config, resume: req.resume, images: !!images });
      let session: string | undefined, told = false;
      const tools = new Set<string>();
      const take = (m: any) => {
        if (typeof m.session_id === 'string') session = m.session_id;
        if (m.parent_tool_use_id) return;   // no subagents are possible; ignore them all the same
        // the model has begun, so the transcript has the message and --resume will find it (at init it may not yet)
        if (!told && session && (m.type === 'stream_event' || m.type === 'assistant')) { told = true; emit({ type: 'session', session }); }
        if (m.type === 'stream_event') {
          const d = m.event?.type === 'content_block_delta' ? m.event.delta : null;
          if (d?.type === 'text_delta' && typeof d.text === 'string' && d.text) emit({ type: 'text', delta: d.text });
        } else if (m.type === 'assistant') {
          for (const c of m.message?.content ?? []) {
            if (c?.type !== 'tool_use' || tools.has(c.id)) continue;
            tools.add(c.id);
            const name = String(c.name ?? '').startsWith(PREFIX) ? String(c.name).slice(PREFIX.length) : String(c.name ?? 'tool');
            emit({ type: 'tool', name, summary: toolSummary(name, c.input ?? {}) });
          }
        } else if (m.type === 'user') {
          if ((m.message?.content ?? []).some?.((c: any) => c?.type === 'tool_result')) emit({ type: 'tool_done' });
        }
      };
      const result = await ask(argv, req.folder, images ? imageMessage(req.prompt, images) : req.prompt, req.signal, take);
      return { session: result.session_id ?? session, usage: usageOf(result) };
    },

    async task(req: TaskTurnRequest): Promise<TaskTurnResult> {
      const b = bin();
      if (!b) throw new AgentFailure('unavailable', 'Claude Code is not installed');
      const images = req.images?.length ? req.images : undefined;
      const argv = claudeTaskArgs({ bin: b, model: model(), systemPrompt: req.systemPrompt, resume: req.resume, images: !!images });
      const result = await ask(argv, req.folder, images ? imageMessage(req.prompt, images) : req.prompt, req.signal, (m, stop) => {
        // no tool may exist here; should Claude Code offer or call one all the same, the question ends
        const offered = m.type === 'system' && m.subtype === 'init' && Array.isArray(m.tools) && m.tools.length > 0;
        const called = m.type === 'assistant' && (m.message?.content ?? []).some?.((c: any) => c?.type === 'tool_use');
        if (offered || called) stop(new AgentFailure('provider_failed', 'Claude Code offered a tool where none is allowed, so it was stopped'));
      });
      return { text: String(result.result ?? ''), session: result.session_id, usage: usageOf(result) };
    },
  };

  /** Runs one `claude -p`: the input on stdin, each line of its stream to `take`, the successful result back. */
  async function ask(argv: string[], cwd: string, input: string, signal: AbortSignal, take: (m: any, stop: (why: AgentFailure) => void) => void): Promise<any> {
      const proc = Bun.spawn(argv, { cwd, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', env: childEnv(cwd) });
      let killTimer: Timer | undefined, broken: AgentFailure | undefined;
      const stop = () => {
        proc.kill('SIGTERM');
        killTimer ??= setTimeout(() => proc.kill('SIGKILL'), opt.killMs ?? 3_000);
      };
      if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
      try {
        proc.stdin.write(input);
        await proc.stdin.end();
      } catch { /* it ended already; its status says why */ }

      let result: any, stderr = '';
      const line = (text: string) => {
        let m: any;
        try { m = JSON.parse(text); } catch { return; }
        if (!m || typeof m !== 'object' || broken) return;
        if (m.type === 'result') result = m;
        take(m, (why) => { broken = why; stop(); });
      };
      const errDone = lines(proc.stderr as ReadableStream<Uint8Array>, (l) => { stderr = (stderr + l + '\n').slice(-600); });
      await lines(proc.stdout as ReadableStream<Uint8Array>, line);
      const status = await proc.exited;
      await errDone;
      clearTimeout(killTimer);
      signal.removeEventListener('abort', stop);
      if (broken) throw broken;
      if (signal.aborted) throw signal.reason ?? new AgentFailure('provider_failed', 'stopped');
      if (!result) throw new AgentFailure('provider_failed', `claude ended with status ${status} and no answer${stderr.trim() ? `: ${stderr.trim().split('\n').pop()!.slice(0, 200)}` : ''}`);
      if (result.is_error || result.subtype !== 'success') {
        throw new AgentFailure('provider_failed', `claude: ${String(result.result ?? result.subtype ?? 'failed').slice(0, 300)}`);
      }
      return result;
  }
}

function usageOf(result: any): NonNullable<TurnResult['usage']> {
  const u = result.usage ?? {};
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return { inputTokens: n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens), outputTokens: n(u.output_tokens),
    ...(typeof result.total_cost_usd === 'number' ? { costUsd: result.total_cost_usd } : {}) };
}
