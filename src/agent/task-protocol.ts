// CONTRACT (#418). "Ask the AI for one thing": a button in a tool sends an input, the provider answers once, the server
// checks the answer and sends back a typed result. No conversation shown, no house sent unless the task says so.
// One entry in TASKS (src/agent/tasks/) per kind: furniture (#418), material, furnish a room, rooms from a sketch (#419).
import type { ModelSpec } from '../core/model-spec.ts';
import type { AgentErrorCode, Photo, ProviderId } from './protocol.ts';

export type TaskKind = 'furniture' | 'material' | 'furnish' | 'sketch';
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

type P2 = [number, number];
type P3 = [number, number, number];

/** One material as the house file writes it (material.add), without its id. */
export interface MaterialDraft {
  name: string; color: string;
  pattern?: string;
  /** the pattern's size, 1 = as drawn */
  scale?: number;
  rough?: number; metal?: number; kind?: string;
  note?: string;
}
export interface MaterialInput {
  text: string;
  link?: string;
  photos?: Photo[];
  /** change this material instead of making a new one; `text` says how */
  change?: MaterialDraft;
}

/** What the AI is told of the room to furnish: geometry in metres with the room's own lower left corner at 0, 0, and
 *  catalogue types. No names, ids, Home Assistant anything or place on the earth (src/app/ai-room-context.ts). */
export interface RoomContext {
  /** the room's outline on the wall centre lines: one polygon, or the rectangles it is made of */
  outline: P2[][];
  height?: number;
  /** the solid stretches of the walls round it */
  walls: P2[][];
  /** doors and open passages: the leaf's sweep (empty without a leaf) and the way through */
  doors: { swing: P2[]; passage: P2[]; height: number }[];
  /** windows: the strip of floor in front of each */
  windows: { zone: P2[]; a: P2; b: P2; sill: number; head: number }[];
  /** what stands there already (never moved): a catalogue type or 'other' */
  things: { type: string; shape: P2[][]; z0: number; z1: number; flat?: boolean }[];
  /** what may be placed, with the usual size [width, depth, height] */
  types: { id: string; size: P3 }[];
}
export interface FurnishInput { text: string; photos?: Photo[]; room: RoomContext }
/** `rot` as the house file's: degrees counter-clockwise, 0: front towards +y. */
export interface Placement { type: string; at: P2; rot: number; size: P3; color?: string }
export type LeftOutReason = 'type' | 'size' | 'outside' | 'wall' | 'overlap' | 'door' | 'window';

export interface SketchInput { text: string; photos: Photo[] }
/** Walls, rooms and openings read from a sketch, metres, lower left of the drawing at 0, 0. `read`: the sketch or the
 *  person gave the size; otherwise it was guessed and is marked so. */
export interface SketchPlan {
  walls: { from: P2; to: P2; outer: boolean; read: boolean }[];
  rooms: { name: string; points: P2[]; read: boolean }[];
  openings: { wall: number; kind: 'door' | 'window' | 'open'; centre: number; width: number; sill?: number; head?: number; read: boolean }[];
  note?: string;
}

export type TaskInput = FurnitureInput | MaterialInput | FurnishInput | SketchInput;
/** POST /api/agent/task (application/json), answered as NDJSON TaskEvents. Aborting the request stops it. */
export interface TaskRequest { provider: ProviderId; kind: TaskKind; input: TaskInput }

export type TaskResult =
  | { type: 'result'; kind: 'furniture'; spec: ModelSpec }
  | { type: 'result'; kind: 'material'; material: MaterialDraft }
  | { type: 'result'; kind: 'furnish'; items: Placement[]; leftOut: { type: string; why: LeftOutReason }[] }
  /** no plan: no measurement could be read, and one is needed */
  | { type: 'result'; kind: 'sketch'; plan?: SketchPlan; needMeasurement?: boolean };

export type TaskEvent =
  | { type: 'step'; step: 'reading_link' | 'asking' | 'checking' | 'fixing' }
  /** what was read from the link, before it is sent on */
  | { type: 'link'; title: string; picture: boolean; note?: string }
  | TaskResult
  | { type: 'done'; usage?: { inputTokens: number; outputTokens: number; costUsd?: number } }
  | { type: 'error'; code: AgentErrorCode | 'link_failed'; message: string };

export const TASK_LIMITS = { text: 4_000, link: 2_000, photos: 6, /** answers asked for again with what was wrong */ retries: 2, turnMs: 240_000,
  /** a fetched page and its picture, bytes */ page: 3_000_000, picture: 8_000_000, linkMs: 15_000 } as const;

// The person's own library, kept on this computer (<config>/library/<id>.json) and shared by their houses:
//   GET    /api/library/models        → { models: LibraryEntry[] }
//   PUT    /api/library/models/<id>   LibraryEntry without id → the entry saved
//   DELETE /api/library/models/<id>
export interface LibraryEntry { id: string; spec: ModelSpec; made: string; by?: 'ai' | 'person' }
