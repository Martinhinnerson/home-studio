// What a wall change, a split or a merge does to the rooms, worked out without the page (#421). The core
// (core/room-repair.ts) plans it; here it is decided what the editor does at once and what it asks first,
// and what a merge would drop.
import type { HouseDocument } from './document.ts';
import { applyRoomChange, mergeRooms, roomChangeFor, roomMergeFor, type RoomChange, type RoomMerge, type RoomSplit } from '../core/room-repair.ts';
import type { P2 } from '../core/spec.ts';

/** One room field a merge would lose: the room it was on, the field as the house file names it, its value. */
export interface Loss { key: string; name: string; field: string; value: unknown }

/** What drawing walls through `points` does to the rooms. Splits the chain already made before its last
 *  wall are left out: they were answered then. */
export function drawnWallPlan(doc: HouseDocument, floor: string, points: P2[], closed = false): RoomChange {
  const plan = roomChangeFor(doc, { op: 'wall.add', floor, points, closed });
  if (closed || points.length < 3) return plan;
  const before = new Set(roomChangeFor(doc, { op: 'wall.add', floor, points: points.slice(0, -1) }).split.map((s) => s.key));
  return { ...plan, split: plan.split.filter((s) => !before.has(s.key)) };
}

/** What running a wall on to `at` (wall.extend) does: the wall as it will run, drawn as a new one. */
export function extendedWallPlan(doc: HouseDocument, floor: string, from: P2, at: P2): RoomChange | null {
  try { return roomChangeFor(doc, { op: 'wall.add', floor, from, to: at }); } catch { return null; }
}

/** What cutting away the piece `gone` of a wall (wall.trim) does: that piece deleted, on a copy. */
export function trimmedWallPlan(doc: HouseDocument, floor: string, wall: number, gone: [P2, P2]): RoomChange | null {
  return pieceGonePlan(doc, floor, { from: gone[0], to: gone[1] }, wall);
}

/** What deleting a wall that is already gone does: the wall put back on a copy, and deleted there. Used to
 *  go through several deleted walls one after another, on the rooms as the earlier answers left them. */
export function goneWallPlan(doc: HouseDocument, floor: string, wall: any): RoomChange | null {
  return pieceGonePlan(doc, floor, wall, null);
}

function pieceGonePlan(doc: HouseDocument, floor: string, wall: any, at: number | null): RoomChange | null {
  try {
    const trial = doc.clone();
    const fi = (trial.raw().floors ?? []).findIndex((f: any) => String(f?.id) === floor);
    const n = trial.raw().floors[fi].walls?.length ?? 0;
    const i = at ?? n;
    const { openings: _, id: __, ...bare } = Array.isArray(wall) ? { from: [wall[0], wall[1]], to: [wall[2], wall[3]], thickness: wall[4] } as any : wall;
    const entry = Object.fromEntries(Object.entries(bare).filter(([k, v]) => v !== undefined && (at === null || k === 'from' || k === 'to')));
    if (at === null) {
      if (n) trial.insert(['floors', fi, 'walls'], n, entry); else trial.set(['floors', fi, 'walls'], [entry]);
    } else for (const [k, v] of Object.entries(entry)) trial.set(['floors', fi, 'walls', i, k], v);
    return deletedWallPlan(trial, `${floor}.walls[${i}]`);
  } catch { return null; }
}

/** Some part of the plan is a question: an unclear split or merge, or more than a name would be dropped. */
export function planNeedsAsk(doc: HouseDocument, plan: RoomChange): boolean {
  return plan.split.some((s) => s.ambiguous) || plan.merge.some((m) => mergeNeedsAsk(doc, m));
}

/** What deleting a wall does to the rooms; asked before the wall is gone. Null when it cannot be told. */
export function deletedWallPlan(doc: HouseDocument, wall: string): RoomChange | null {
  try { return roomChangeFor(doc, { op: 'wall.delete', wall }); } catch { return null; }
}

/** A line drawn across one room: its split, or null while the line does not cross it. */
export function lineSplit(doc: HouseDocument, floor: string, key: string, points: P2[]): { plan: RoomChange; split: RoomSplit } | null {
  if (points.length < 2) return null;
  const plan = roomChangeFor(doc, { op: 'wall.add', floor, points });
  const split = plan.split.find((s) => s.key === key);
  return split ? { plan: { ...plan, split: [split] }, split } : null;
}

/** The plan of merging two or more rooms that touch, or null. */
export function mergePlan(doc: HouseDocument, floor: string, keys: string[]): { plan: RoomChange; merge: RoomMerge } | null {
  const merge = roomMergeFor(doc, floor, keys);
  if (!merge) return null;
  return { merge, plan: { change: { op: 'wall.delete', wall: '' }, floor, split: [], merge: [merge], reshaped: [], unchanged: [], ambiguous: merge.ambiguous, notes: [] } };
}

export function roomsByKey(doc: HouseDocument, floor: string): Map<string, any> {
  const f = (doc.raw().floors ?? []).find((x: any) => String(x?.id) === floor);
  return new Map((f?.rooms ?? []).map((r: any) => [String(r?.key), r]));
}

/** What a merge keeping room `keep` (renamed `name`) would lose, tried on a copy. */
export function mergeLosses(doc: HouseDocument, m: RoomMerge, keep = m.keep, name?: string): Loss[] {
  const before = roomsByKey(doc, m.floor);
  const trial = doc.clone();
  const fi = (trial.raw().floors ?? []).findIndex((f: any) => String(f?.id) === m.floor);
  const { counts_as } = mergeRooms(trial, fi, m.keys, m.outline, { keep, ...(name ? { name } : {}) });
  const result = roomsByKey(trial, m.floor).get(keep);
  // a room that said nothing about the area totals, and will count otherwise than it did
  const counted = Object.entries(counts_as?.dropped ?? {}).filter(([key]) => before.get(key)?.counts_as === undefined)
    .map(([key, value]) => ({ key, name: String(before.get(key)?.name ?? key), field: 'counts_as', value }));
  return [...counted, ...[keep, ...m.keys.filter((k) => k !== keep)].flatMap((key) => {
    const room = before.get(key);
    return Object.keys(room ?? {}).filter((f) => !['key', 'id', 'rects', 'points'].includes(f) && JSON.stringify(result?.[f]) !== JSON.stringify(room[f]))
      .map((field) => ({ key, name: String(room.name ?? key), field, value: room[field] }));
  })];
}

/** A merge after a deleted wall is made at once only when nothing but a name is dropped. */
export function mergeNeedsAsk(doc: HouseDocument, m: RoomMerge): boolean {
  return needsAsk(m, m.ambiguous ? [] : mergeLosses(doc, m));
}
/** The same, when what it would lose is already known. */
export const needsAsk = (m: RoomMerge, losses: Loss[]): boolean => m.ambiguous || losses.some((l) => l.field !== 'name');

/** Makes one split of a plan: which part keeps the room, and the names. */
export function applySplit(doc: HouseDocument, plan: RoomChange, split: RoomSplit, choice: { keep?: number; names?: (string | null)[] } = {}) {
  return applyRoomChange(doc, { ...plan, split: [split], merge: [] }, { split: { [split.key]: choice } });
}

export function applyMerge(doc: HouseDocument, plan: RoomChange, merge: RoomMerge, choice: { keep?: string; name?: string } = {}) {
  return applyRoomChange(doc, { ...plan, split: [], merge: [merge] }, { merge: [{ keep: choice.keep ?? merge.keep, name: choice.name }] });
}
