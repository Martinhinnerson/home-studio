// The editor chat's contract (#273, #274, #275): what the page and the local server send each other. Types only, so the
// server, the chat dock and the tests share it. docs/agent-chat.md says how the parts fit together.
import type { Proposal } from '../app/proposals.ts';

export type ProviderId = 'claude' | 'codex' | 'fake';
export interface ProviderInfo {
  id: ProviderId; label: string; available: boolean;
  /** where a message goes, in words the person can read before sending */
  destination: string;
  version?: string;
  /** why it is not available, or what to know first */
  note?: string;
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
}
/** DELETE /api/agent/chat?conversation=ID forgets the conversation and its temporary folder. */

export type AgentEvent =
  | { type: 'start'; revision: string; sent: { message: number; draft: number; context: number } }   // characters
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: string; summary: string }                      // a tool call, for "looking at the kitchen…"
  | { type: 'proposal'; proposal: Proposal }                             // staged in this turn, bound to `revision`
  | { type: 'done'; usage?: { inputTokens: number; outputTokens: number; costUsd?: number } }
  | { type: 'error'; code: AgentErrorCode; message: string };

export type AgentErrorCode = 'invalid_input' | 'unavailable' | 'busy' | 'timeout' | 'provider_failed';
export const LIMITS = { message: 8_000, draft: 2_000_000, selection: 50, decisions: 50, turnMs: 300_000, running: 2 } as const;
