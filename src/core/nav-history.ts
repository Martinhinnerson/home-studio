// O1 · Back/forward through selections: select a room, follow a lamp to its device, go back and the room is selected
// again. Pure and immutable: every function returns a new history. A selection is whatever the editor selects
// (an id, or a list of ids); `same` decides when a push is a repeat.
export interface NavHistory<T = string> { entries: T[]; index: number }
export const NAV_LIMIT = 100;

export const navStart = <T = string>(first?: T): NavHistory<T> => (first === undefined ? { entries: [], index: -1 } : { entries: [first], index: 0 });
export const navCurrent = <T>(h: NavHistory<T>): T | undefined => h.entries[h.index];
export const canBack = <T>(h: NavHistory<T>) => h.index > 0;
export const canForward = <T>(h: NavHistory<T>) => h.index < h.entries.length - 1;

const jsonSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A new selection: drops the forward entries, ignores a repeat of the current one, keeps the last NAV_LIMIT. */
export function navPush<T>(h: NavHistory<T>, sel: T, same: (a: T, b: T) => boolean = jsonSame): NavHistory<T> {
  const cur = navCurrent(h);
  if (cur !== undefined && same(cur, sel)) return h;
  let entries = [...h.entries.slice(0, h.index + 1), sel];
  if (entries.length > NAV_LIMIT) entries = entries.slice(entries.length - NAV_LIMIT);
  return { entries, index: entries.length - 1 };
}
export const navBack = <T>(h: NavHistory<T>): NavHistory<T> => (canBack(h) ? { ...h, index: h.index - 1 } : h);
export const navForward = <T>(h: NavHistory<T>): NavHistory<T> => (canForward(h) ? { ...h, index: h.index + 1 } : h);

/** Drops entries the editor can no longer show (a deleted thing), keeping the current one if it survives. */
export function navPrune<T>(h: NavHistory<T>, keep: (sel: T) => boolean): NavHistory<T> {
  const cur = navCurrent(h);
  const entries: T[] = []; let index = -1;
  h.entries.forEach((e, i) => { if (keep(e) && !(entries.length && jsonSame(entries[entries.length - 1], e))) { entries.push(e); if (i <= h.index) index = entries.length - 1; } });
  return { entries, index: cur !== undefined && keep(cur) ? index : Math.min(index, entries.length - 1) };
}
