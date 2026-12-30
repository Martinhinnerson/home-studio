// Recorded history of a few entities, read over any connection that answers a message: the dev server's socket or, inside
// Home Assistant, the panel (#988). No Node, no DOM.
import { historyFrom } from './panel-live.ts';

/** What the readers of what was recorded need of a connection: one read, answered or refused with an HaError. */
export interface HaReader { request(type: string, extra?: Record<string, any>, timeoutMs?: number): Promise<any> }

export const MAX_HISTORY_ENTITIES = 24;

/** History of a few entities, from HA's compressed answer to {entity_id: [{state, at}]}. */
export async function readHistory(c: HaReader, ids: string[], start: string, end: string, timeoutMs = 10_000) {
  const r = await c.request('history/history_during_period', { start_time: start, end_time: end, entity_ids: ids, minimal_response: true, no_attributes: true }, timeoutMs);
  return historyFrom(r, ids);
}
