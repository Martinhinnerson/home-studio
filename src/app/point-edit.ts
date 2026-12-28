// The chosen point of the selected garden thing (#848), and what can be done with its points without a modifier key: the
// Select tool's own handles (tool-site.ts) put themselves here, and the panel, the right-click menu and the keys use them.
// A point is chosen by a click on it; it belongs to one place in the file with one number of points, so that undo, or an
// edit that adds or takes points away elsewhere, lets go of it by itself.
import type { Editor } from './editor.ts';

type At = { clientX: number; clientY: number };
export interface PointEdit {
  /** the selected thing's points and the fewest it can have; null: it has none to edit */
  points(): { count: number; min: number; chosen: number | null } | null;
  /** what is under the pointer: one of its points, one of its edges, or neither */
  under(ev: At): 'point' | 'edge' | null;
  /** a new point on the edge under the pointer; without one, in the middle of the edge after the chosen point (else of
   *  the longest). It becomes the chosen one. */
  add(ev?: At | null): void;
  /** the point under the pointer, else the chosen one */
  remove(ev?: At | null): void;
  /** #850: it can be turned; turn it about its middle, one undo step; and the same as commands (for a preview) */
  turnable(): boolean;
  turn(deg: number): boolean;
}

interface State { path: string; count: number; index: number }
const edits = new WeakMap<Editor, PointEdit>();
const chosen = new WeakMap<Editor, State>();
const told = new WeakMap<Editor, Set<() => unknown>>();

export const pointEdit = (ed: Editor): PointEdit | undefined => edits.get(ed);
export const offerPoints = (ed: Editor, p: PointEdit): void => { edits.set(ed, p); };

/** The chosen point's number, when it is still one of these `count` points at `path`. */
export function chosenPoint(ed: Editor, path: readonly (string | number)[], count: number): number | null {
  const c = chosen.get(ed);
  return c && c.count === count && c.index < count && c.path === path.join('.') ? c.index : null;
}
export function choosePoint(ed: Editor, at: { path: readonly (string | number)[]; count: number; index: number } | null): void {
  if (at) chosen.set(ed, { path: at.path.join('.'), count: at.count, index: at.index }); else if (!chosen.delete(ed)) return;
  for (const fn of [...told.get(ed) ?? []]) if (fn() === false) told.get(ed)!.delete(fn);
}
/** Another thing selected: its point is let go, so that Delete, when the first is selected again, means the whole thing. */
export function keepPoint(ed: Editor): void {
  const c = chosen.get(ed);
  if (c && (ed.selected.length !== 1 || ed.selection!.path.join('.') !== c.path)) choosePoint(ed, null);
}
/** Called when another point is chosen, or none; a function that returns false is not called again. */
export function onPointChosen(ed: Editor, fn: () => unknown): void {
  if (!told.has(ed)) told.set(ed, new Set());
  told.get(ed)!.add(fn);
}

/** A path's widths and heights given at a point's number (`point: 2`), as the file has them, when a point is added at `i`
 *  or taken away there: the later numbers move with their points, and one at the point taken away goes. The keys to set
 *  with the points; empty when nothing is numbered. */
export function renumbered(raw: any, i: number, by: 1 | -1): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const move = (list: any): any[] | null => !Array.isArray(list) || !list.some((s) => typeof s?.point === 'number') ? null
    : list.filter((s) => by > 0 || s?.point !== i).map((s) => (typeof s?.point === 'number' && s.point >= i ? { ...s, point: s.point + by } : s));
  const widths = move(raw?.widths), stations = move(raw?.profile?.stations);
  if (widths) out.widths = widths.length ? widths : null;
  if (stations) out.profile = { ...raw.profile, stations };
  return out;
}
