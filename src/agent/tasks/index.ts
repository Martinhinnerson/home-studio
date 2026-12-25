// The kinds of one-shot task (#418, task-protocol.ts). A kind is one file beside this one and one entry in TASKS:
// how its input is checked, what the AI is asked, how the answer is checked. run.ts does the rest (link, retries,
// limits, events); docs/agent-tasks.md.
import { AgentFailure, type TaskImage } from '../provider.ts';
import type { ProviderId } from '../protocol.ts';
import type { TaskInput, TaskKind, TaskRequest, TaskResult } from '../task-protocol.ts';
import type { LinkOptions, LinkPage } from '../link.ts';
import { furniture } from './furniture.ts';
import { material } from './material.ts';
import { furnish } from './furnish.ts';
import { sketch } from './sketch.ts';
import { specCheck, type SpecCheck } from './spec-check.ts';

/** What the server can be given instead (tests). */
export interface TaskDeps {
  check?: SpecCheck;
  link?: LinkOptions;
  /** the longest one answer may take */
  turnMs: number;
}

export type ResultEvent = TaskResult;
export type Checked = { ok: true; result: ResultEvent } | { ok: false; problems: string[] };

export interface Task<Input> {
  /** checks what the page sent; throws AgentFailure('invalid_input') */
  parse(input: unknown, check: SpecCheck): Input;
  system: string;
  /** the question and its pictures; `page` is what the link gave */
  build(input: Input, page?: LinkPage): { prompt: string; images: TaskImage[] };
  /** the answer as a result, or what is wrong with it; `last`: no more tries, so return what can be used */
  check(answer: string, input: Input, check: SpecCheck, last?: boolean): Checked;
  /** asks for the answer again */
  again(problems: string[]): string;
}

export const TASKS: Record<TaskKind, Task<any>> = { furniture, material, furnish, sketch };

export const checkOf = (deps?: Partial<TaskDeps>): SpecCheck => deps?.check ?? specCheck;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const bad = (message: string): never => { throw new AgentFailure('invalid_input', message); };

/** Checks a POST /api/agent/task body; unknown fields are refused. */
export function parseTaskRequest(v: unknown, providers: readonly ProviderId[], deps?: Partial<TaskDeps>): TaskRequest {
  if (!isObj(v)) return bad('expected {provider, kind, input}');
  for (const k of Object.keys(v)) if (!['provider', 'kind', 'input'].includes(k)) bad(`unknown field '${k}'`);
  if (!providers.includes(v.provider)) bad(`provider is one of ${providers.join(', ') || '(none)'}`);
  if (typeof v.kind !== 'string' || !Object.hasOwn(TASKS, v.kind)) bad(`kind is one of ${Object.keys(TASKS).join(', ')}`);
  const kind = v.kind as TaskKind;
  return { provider: v.provider, kind, input: TASKS[kind].parse(v.input, checkOf(deps)) as TaskInput };
}
