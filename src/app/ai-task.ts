// "Ask the AI for one thing" from a tool (#418, #419): which AI can, and one request with its steps. The server does the
// asking and the checking (src/agent/tasks/); this only shows what comes back.
import { fetchFeatures } from './hosted.ts';
import type { AgentInfo, ProviderInfo } from '../agent/protocol.ts';
import type { TaskEvent, TaskInput, TaskKind, TaskRequest, TaskResult } from '../agent/task-protocol.ts';
import { t } from './i18n.ts';

let able: Promise<ProviderInfo[]> | null = null, ready = false;
/** An AI can be asked from a tool; false until taskProviders() has said so. */
export const aiReady = (): boolean => ready;
/** The AIs that can be asked from a tool; none without a local server or a signed-in AI. */
export function taskProviders(): Promise<ProviderInfo[]> {
  return able ??= (async () => {
    try {
      const f = await fetchFeatures();
      if (!f.ok || (await f.json())?.agent !== true) return [];
      const r = await fetch('api/agent');
      const found = r.ok ? ((await r.json()) as AgentInfo).providers.filter((p) => p.available && p.tasks) : [];
      ready = found.length > 0;
      return found;
    } catch { return []; }
  })();
}

export class TaskFailure extends Error { constructor(readonly code: string, message: string) { super(message); } }

/** Ask, reporting each step; the last `result` event. Rejects with a TaskFailure, or an AbortError when stopped. */
export async function runTask<K extends TaskKind>(req: Omit<TaskRequest, 'kind' | 'input'> & { kind: K; input: TaskInput }, step: (e: TaskEvent) => void, signal: AbortSignal): Promise<Extract<TaskResult, { kind: K }>> {
  const r = await fetch('api/agent/task', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req), signal });
  if (!r.body) throw new TaskFailure('provider_failed', `HTTP ${r.status}`);
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '', result: Extract<TaskResult, { kind: K }> | null = null;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      const lines = (rest + (value ?? '')).split('\n');
      rest = done ? '' : lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        let e: TaskEvent;
        try { e = JSON.parse(line); } catch { throw new TaskFailure('provider_failed', `HTTP ${r.status}`); }
        if (e.type === 'error') throw new TaskFailure(e.code, e.message);
        if (e.type === 'result' && e.kind === req.kind) result = e as Extract<TaskResult, { kind: K }>;
        step(e);
      }
      if (done) break;
    }
  } finally { void reader.cancel().catch(() => {}); }
  if (!result) throw new TaskFailure('provider_failed', t('no answer'));
  return result;
}
