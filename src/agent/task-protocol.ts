// CONTRACT (#418). "Ask the AI for one thing": a button in a tool sends an input, the provider answers once, the server
// checks the answer and sends back a typed result. No conversation shown, no house sent unless the task says so.
// One entry in TASKS (src/agent/tasks/) per kind; furniture is the first.
import type { ModelSpec } from '../core/model-spec.ts';
import type { AgentErrorCode, Photo, ProviderId } from './protocol.ts';

export type TaskKind = 'furniture';
export interface FurnitureInput {
  /** what the person wants, in their words */
  text: string;
  /** a page showing the piece: this computer fetches it, the AI gets its text and main picture */
  link?: string;
  /** re-encoded by the page (src/app/chat-photos.ts), as for the chat */
  photos?: Photo[];
  /** sizes the person knows, metres: these win over anything the pictures or page say */
  size?: { width?: number; depth?: number; height?: number };
  /** change this piece instead of making a new one; `text` says how */
  change?: ModelSpec;
}
/** POST /api/agent/task (application/json), answered as NDJSON TaskEvents. Aborting the request stops it. */
export interface TaskRequest { provider: ProviderId; kind: TaskKind; input: FurnitureInput }

export type TaskEvent =
  | { type: 'step'; step: 'reading_link' | 'asking' | 'checking' | 'fixing' }
  /** what was read from the link, before it is sent on */
  | { type: 'link'; title: string; picture: boolean; note?: string }
  | { type: 'result'; kind: 'furniture'; spec: ModelSpec }
  | { type: 'done'; usage?: { inputTokens: number; outputTokens: number; costUsd?: number } }
  | { type: 'error'; code: AgentErrorCode | 'link_failed'; message: string };

export const TASK_LIMITS = { text: 4_000, link: 2_000, photos: 6, /** answers asked for again with what was wrong */ retries: 2, turnMs: 240_000,
  /** a fetched page and its picture, bytes */ page: 3_000_000, picture: 8_000_000, linkMs: 15_000 } as const;

// The person's own library, kept on this computer (<config>/library/<id>.json) and shared by their houses:
//   GET    /api/library/models        → { models: LibraryEntry[] }
//   PUT    /api/library/models/<id>   LibraryEntry without id → the entry saved
//   DELETE /api/library/models/<id>
export interface LibraryEntry { id: string; spec: ModelSpec; made: string; by?: 'ai' | 'person' }
