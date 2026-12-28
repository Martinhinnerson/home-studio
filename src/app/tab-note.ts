// What a tab remembers over a reload (#821): which house was open and where in it one was. Kept in the tab's own session
// storage, so two tabs never mix and a new tab starts on the start page. Only ids and numbers: no name, path or text.
// The house itself is in Open recent, the drafts, the houses kept here or the address (tab-house.ts).

export interface TabNote {
  /** this tab, to tell it from a copy of it */
  tab: string;
  /** the draft of the open house, whether or not it has one now */
  draft?: string;
  /** its place in Open recent */
  recent?: string;
  /** a house kept in this browser */
  kept?: string;
  view?: 'floor' | 'plan';
  level?: number | 'site' | 'roof';
  /** whole walls, not cut */
  whole?: boolean;
  /** a fingerprint of the alternative on show */
  alt?: string;
  /** openings in a row that did not end well */
  tries?: number;
}

const KEY = 'home-studio:tab';
/** Openings that may fail before the start page is shown instead. */
export const TRIES = 2;
export const newId = (): string => crypto.getRandomValues(new Uint32Array(4)).join('-');
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function readNote(store: Store): TabNote | null {
  try {
    const v = JSON.parse(store.getItem(KEY) ?? 'null');
    if (!v || typeof v !== 'object' || typeof v.tab !== 'string') return null;
    const id = (x: unknown) => (typeof x === 'string' && x ? x : undefined);
    const note: TabNote = { tab: v.tab, draft: id(v.draft), recent: id(v.recent), kept: id(v.kept), alt: id(v.alt),
      view: v.view === 'plan' || v.view === 'floor' ? v.view : undefined,
      level: v.level === 'site' || v.level === 'roof' || (Number.isInteger(v.level) && v.level >= 0) ? v.level : undefined,
      whole: typeof v.whole === 'boolean' ? v.whole : undefined,
      tries: Number.isInteger(v.tries) && v.tries > 0 ? v.tries : undefined };
    return note;
  } catch { return null; }
}
export function writeNote(store: Store, note: TabNote): void { try { store.setItem(KEY, JSON.stringify(note)); } catch { /* storage unavailable: a reload shows the start page */ } }
export function dropNote(store: Store): void { try { store.removeItem(KEY); } catch { /* as above */ } }

/** The page was loaded again, or come back to: not a new visit, which starts on the start page. */
export const cameBack = (type: string | undefined, discarded = false): boolean => discarded || type === 'reload' || type === 'back_forward';

/** The address of a house: `?example=` for one the server or the site has, else none. The rest of a link (view, floor,
 *  tool) belongs to the house it named. Null: nothing to change. */
export function addressFor(search: string, example: string): string | null {
  const now = new URLSearchParams(search), named = now.get('example') ?? '';
  if (named === example) return null;
  for (const k of ['example', 'view', 'floor', 'tool']) if (named || example) now.delete(k);
  if (example) now.set('example', example);
  const next = now.toString();
  return next ? `?${next}` : '';
}
