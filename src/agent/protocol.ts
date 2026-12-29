// The editor chat's contract (#273, #274, #275): what the page and the local server send each other. Types only, so the
// server, the chat dock and the tests share it. docs/agent-chat.md says how the parts fit together.
import type { Proposal } from '../app/proposals.ts';

export type ProviderId = 'claude' | 'codex' | 'anthropic-api' | 'fake';
/** A model the person can choose for the chat (#274). `use` says what it is good for; the dock has the words. */
export interface ChatModel {
  id: string; label: string;
  use?: 'hardest' | 'most' | 'quick' | 'simple';
  /** US dollars per million tokens, where the price table has the model; `from`: long messages cost more */
  price?: { input: number; output: number; from?: boolean };
  /** used when the request names none */
  default?: boolean;
}
/** Where one answer ends, in US dollars or in tokens (in and out together). */
export type TurnLimit = { usd: number } | { tokens: number };
/** Why a request to the model's service did not get through. `spend`: the account's own spending limit. */
export type ServiceTrouble = 'busy' | 'rate' | 'spend' | 'server' | 'connection';

export interface ProviderInfo {
  id: ProviderId; label: string; available: boolean;
  /** where a message goes, in words the person can read before sending */
  destination: string;
  version?: string;
  /** why it is not available, or what to know first */
  note?: string;
  /** it can look at photos attached to a message (#403) */
  photos?: boolean;
  /** it can do one-shot tasks (#418, task-protocol.ts) */
  tasks?: boolean;
  /** the models to choose from; a provider without them uses the one it is set up with */
  models?: ChatModel[];
  /** it can end an answer at a limit the person sets */
  limits?: boolean;
  /** where a task goes, in words for the person (a task sends no draft and no house) */
  taskDestination?: string;
}
/** GET /api/agent */
export interface AgentInfo { providers: ProviderInfo[] }

export interface ContextRef { kind: string; id: string; label: string }
/** Everything besides the message and the draft. Each part is a chip the person can remove. */
export interface ChatContext { view?: 'plan' | '3d' | 'site'; floor?: string; selection?: ContextRef[] }

/** POST /api/agent/chat (application/json). The answer streams as one AgentEvent per line. Aborting the request stops the turn. */
/** What the person did with a proposal card since the last turn; 'undone' = accepted and then undone. */
export interface ProposalDecision { id: string; decision: 'accepted' | 'rejected' | 'undone'; groups?: string[] }

export interface ChatRequest {
  provider: ProviderId;
  /** chosen by the page, [a-z0-9-]{8,64}; the same value continues a conversation */
  conversation: string;
  message: string;
  /** the unsaved draft as it is now; the agent sees only this copy */
  draft: { text: string };
  context?: ChatContext;
  /** the served house the draft was opened from (GET /api/examples): its model files are copied for the agent */
  house?: string;
  decisions?: ProposalDecision[];
  /** room photos for the agent to plan from (#403): re-encoded by the page, so no camera or location data */
  photos?: PhotoSet;
  /** one of the provider's `models` */
  model?: string;
  /** only for a provider with `limits`; money only for a model with a price */
  limit?: TurnLimit;
}
/** One re-encoded photo: JPEG bytes as base64, nothing else (no file name, no camera data). */
export interface Photo { type: 'image/jpeg'; data: string }
/** Sizes the person knows, in metres; each optional. */
export interface KnownSizes { width?: number; depth?: number; height?: number }
export interface PhotoSet { images: Photo[]; /** the room the photos show, by key */ room?: string; known?: KnownSizes }
/** DELETE /api/agent/chat?conversation=ID forgets the conversation and its temporary folder. */

export type AgentEvent =
  | { type: 'start'; revision: string; sent: { message: number; draft: number; context: number; photos?: { count: number; bytes: number } } }   // characters; photos in bytes
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: string; summary: string }                      // a tool call, for "looking at the kitchen…"
  | { type: 'proposal'; proposal: Proposal }                             // staged in this turn, bound to `revision`
  /** the service did not answer; it is asked again in `seconds`, as try number `attempt` of `tries` */
  | { type: 'waiting'; why: ServiceTrouble; seconds: number; attempt: number; tries: number }
  /** `limited`: the answer ended at the person's limit, not because it was finished */
  | { type: 'done'; usage?: { inputTokens: number; outputTokens: number; costUsd?: number }; limited?: TurnLimit }
  /** `gaveUp`: the service was the trouble; `seconds`: when it says it can be asked again */
  | { type: 'error'; code: AgentErrorCode; message: string; gaveUp?: GaveUp };
export interface GaveUp { why: ServiceTrouble; tries: number; seconds?: number }

export type AgentErrorCode = 'invalid_input' | 'unavailable' | 'busy' | 'timeout' | 'provider_failed';
export const LIMITS = { message: 8_000, draft: 2_000_000, selection: 50, decisions: 50, turnMs: 300_000, running: 2,
  /** what a limit per answer may be */
  minUsd: 0.01, maxUsd: 1_000, minTokens: 1_000, maxTokens: 100_000_000,
  /** photos per message, bytes of one (decoded JPEG) and of all, the longest side the page re-encodes to */
  photos: 6, photoBytes: 700_000, photosBytes: 3_000_000, photoSide: 1600 } as const;
