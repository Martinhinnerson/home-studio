// The Swedish texts, fetched when somebody needs them (#910): before the editor starts when it is in Swedish (ready.ts),
// in the English editor when a search is typed (Swedish words find things there too) or a file is made in Swedish.
import { words } from '#swedish';

export function haveSwedish(): boolean {
  for (const _ in words) return true;
  return false;
}

let asked: Promise<void> | null = null;
/** Resolves when the words are in `#swedish`. After a failure the next call tries again. */
export function loadSwedish(): Promise<void> {
  if (haveSwedish()) return Promise.resolve();
  return asked ??= import('./sv.ts').then((m) => { Object.assign(words, m.words); }, (e) => { asked = null; throw e; });
}

const waiting = new Map<object, () => void>();
let failedAt = -Infinity;
const RETRY_MS = 10_000;
/** For a list that is searched in both languages: false when that can be done now. Otherwise the words are on their way,
 *  and `again` is called when they are here, or cannot be had: then the answer in English stands. One `again` for each
 *  `who`, the latest. */
export function swedishComing(who: object, again: () => void): boolean {
  if (haveSwedish() || Date.now() - failedAt < RETRY_MS) return false;
  const first = !waiting.size;
  waiting.set(who, again);
  if (!first) return true;
  const tell = () => { const all = [...waiting.values()]; waiting.clear(); for (const f of all) f(); };
  void loadSwedish().then(tell, () => { failedAt = Date.now(); tell(); });
  return true;
}
