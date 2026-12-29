// What a chat provider does for one turn (#274). A provider gets a folder holding the draft as house/house.yaml and a
// prompt, streams what it says and does, and returns the session to continue from. src/agent/sessions.ts owns folders,
// limits and proposals; providers only talk to their agent.
import type { AgentErrorCode, GaveUp, Photo, ProviderId, ProviderInfo, ServiceTrouble, TurnLimit } from './protocol.ts';
import type { TaskInput, TaskKind } from './task-protocol.ts';

export interface TurnRequest {
  /** the conversation's folder: house/house.yaml is the draft, the provider may keep its own files beside it */
  folder: string;
  /** house/house.yaml */
  house: string;
  /** the draft's revision, as inspect reports it */
  revision: string;
  /** the editor context, then the person's message */
  prompt: string;
  message: string;
  /** the session returned by the previous turn of this conversation */
  resume?: string;
  signal: AbortSignal;
  /** photos sent with this message (#403): passed to the model as part of the message, never as files it can open */
  images?: Photo[];
  /** this conversation plans from photos: its MCP server applies the photo rules to proposals (src/agent/photos.ts) */
  photoRules?: boolean;
  /** one of the provider's own `models`, and where the answer ends: checked by sessions.ts */
  model?: string;
  limit?: TurnLimit;
}
/** The MCP server's environment for a conversation with photo rules. */
export const PHOTO_RULES_ENV = { HOME_STUDIO_PROPOSAL_RULES: 'photos' } as const;
export type ProviderEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: string; summary: string }
  /** the service did not answer and is asked again in `seconds` */
  | { type: 'waiting'; why: ServiceTrouble; seconds: number; attempt: number; tries: number }
  /** a tool call finished: its files (proposals) can be read now */
  | { type: 'tool_done' }
  /** the agent's session now holds this turn's message: resume it even if the turn is stopped */
  | { type: 'session'; session: string };
export interface TurnResult {
  session?: string;
  usage?: { inputTokens: number; outputTokens: number; costUsd?: number };
  /** the turn ended at the limit asked for, before the agent was finished */
  limited?: boolean;
}

/** One question of a one-shot task (#418, src/agent/tasks/): no house, no tools, the task's own system prompt. */
export interface TaskTurnRequest {
  /** a private temporary folder of this task: where the provider runs; removed when the task ends */
  folder: string;
  systemPrompt: string;
  prompt: string;
  /** sent with the first question only */
  images?: TaskImage[];
  /** the session of the answer that is being asked for again */
  resume?: string;
  signal: AbortSignal;
  /** what was asked for and what the person sent (the fake provider answers from them) */
  kind: TaskKind;
  input: TaskInput;
}
export interface TaskImage { type: 'image/jpeg' | 'image/png' | 'image/webp'; data: string }
export interface TaskTurnResult extends TurnResult { /** the whole answer */ text: string }

export interface Provider {
  id: ProviderId;
  info(): Promise<ProviderInfo>;
  turn(req: TurnRequest, emit: (e: ProviderEvent) => void): Promise<TurnResult>;
  /** one question without tools, for tasks; a provider that cannot do that safely leaves it out */
  task?(req: TaskTurnRequest): Promise<TaskTurnResult>;
  /** removes what the provider kept outside the folder for a conversation in it (a transcript, say) */
  forget?(folder: string): void | Promise<void>;
}

export class AgentFailure extends Error {
  constructor(readonly code: AgentErrorCode, message: string, readonly gaveUp?: GaveUp) { super(message); }
}

/** A tool call in words, for "Looking at the kitchen…". Arguments are summarised, never echoed whole. */
export function toolSummary(name: string, input: Record<string, unknown> = {}): string {
  const short = (v: unknown) => String(v).replace(/\s+/g, ' ').slice(0, 40);
  switch (name) {
    case 'inspect': return input.id ? `Inspecting ${short(input.id)}` : input.kind ? `Listing ${short(input.kind)}s` : 'Inspecting the house';
    case 'query': return input.command ? `Asking ${short(input.command)}${input.target ? ` about ${short(input.target)}` : ''}` : 'Asking about the house';
    case 'health': return 'Checking the house for problems';
    case 'preview': return input.view === 'iso' ? 'Drawing a 3D view' : 'Drawing a plan';
    case 'dry_run': return 'Trying an edit without saving it';
    case 'trial': return 'Comparing layouts';
    case 'proposal': return input.action === 'create' ? 'Writing a proposal for you to review' : `Proposal: ${short(input.action ?? 'list')}`;
    default: return `Using ${short(name)}`;
  }
}
