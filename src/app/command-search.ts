// The command palette's pure parts (#217, #330): fuzzy matching and ranking, and the pinned and recent lists.
// No DOM: test/command-search.test.ts.

export interface Searchable {
  /** the name as shown, in the chosen language */
  label: string;
  /** other names, English and Swedish, separated by '|' */
  words: string;
  /** why it cannot run now; empty: it can */
  reason?: string;
}

/** Lower case without marks, so å ä ö are also found as a a o. */
export const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const split = (s: string): string[] => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** `token`'s letters in order in `word`: the number of letters skipped, or -1. */
function gaps(token: string, word: string): number {
  let at = 0, skipped = 0;
  for (const c of token) {
    const next = word.indexOf(c, at);
    if (next < 0) return -1;
    skipped += next - at;
    at = next + 1;
  }
  return skipped;
}

/** How well one typed word fits one word of a name; 0: not at all. */
export function wordScore(token: string, w: string): number {
  if (w.startsWith(token)) return 100 + (w === token ? 10 : 0);
  if (token.length >= 3 && w.includes(token)) return 40;
  if (token.length >= 2 && w[0] === token[0]) {
    const g = gaps(token, w);                              // letters left out within one word
    if (g >= 0 && g <= token.length) return 30 - g;
  }
  return 0;
}

/** How well one typed word fits a name's words; 0: not at all. `loose` also takes letters spread over several words. */
function tokenScore(token: string, words: string[], loose: boolean): number {
  let best = 0;
  words.forEach((w, i) => {
    const s = wordScore(token, w);
    best = Math.max(best, i === 0 && s >= 100 ? s + 10 : s);
  });
  if (best || token.length < 2) return best;
  const initials = words.map((w) => w[0]).join('');
  if (initials.includes(token)) return 60;
  if (!loose) return 0;
  // letters in order over the whole name, from the start of a word; fewer skipped letters is better
  let found = 0;
  for (let i = 0; i < words.length; i++) {
    if (words[i]![0] !== token[0]) continue;
    const g = gaps(token, words.slice(i).join(''));
    if (g >= 0) found = Math.max(found, Math.max(1, 20 - g));
  }
  return found;
}

/** How the typed words were found: 3, they are the shown name; 2, each starts a word of the name; 1, inside a word or as initials; 0, with letters left out. */
type Tier = 0 | 1 | 2 | 3;
export interface Hit {
  score: number;
  tier: Tier;
  /** the typed text is the start of the shown name, or a whole other name: Enter takes it before a thing in the house */
  strong: boolean;
}

/** The command's fit to what was typed, or null. Every typed word must be found in the same name. */
export function match(query: string, c: Searchable, loose = false): Hit | null {
  const q = split(fold(query));
  if (!q.length) return null;
  const typed = q.join(' ');
  let best = 0, tier: Tier = 0, strong = false;
  [c.label, ...c.words.split('|')].forEach((name, i) => {
    const words = split(fold(name));
    if (!words.length) return;
    let sum = 0, least = Infinity;
    for (const token of q) {
      const s = tokenScore(token, words, loose);
      if (!s) return;
      sum += s;
      least = Math.min(least, s);
    }
    const whole = words.join(' ');
    const how: Tier = i === 0 && whole === typed ? 3 : least >= 100 ? 2 : least >= 40 ? 1 : 0;
    let score = sum / q.length + (whole === typed ? 100 : whole.startsWith(typed) ? 60 : 0) + (i === 0 ? 15 : 0) - whole.length / 20;
    if (q.length > 1 && whole.includes(typed)) score += 20;
    if (how > tier || (how === tier && score > best)) best = score;
    if (how > tier) tier = how;
    if (i === 0 ? whole.startsWith(typed) : whole === typed || (q.length > 1 && whole.startsWith(typed))) strong = true;
  });
  return best ? { score: best, tier, strong } : null;
}

/** The matching commands: names with a word that starts as typed before names that only have it inside ("tour" is no
 *  "contour"), and guesses with letters left out only when there is nothing else (#750). Within each, those that can
 *  run first, then those that cannot, each best first. */
export function rank<T extends Searchable>(query: string, list: readonly T[], loose = false): ({ item: T } & Hit)[] {
  const hits = list.flatMap((item) => { const m = match(query, item, loose); return m ? [{ item, ...m }] : []; });
  const top = Math.max(0, ...hits.map((h) => h.tier));
  return hits.filter((h) => !top || h.tier).sort((a, b) => b.tier - a.tier || Number(!!a.item.reason) - Number(!!b.item.reason) || b.score - a.score);
}

export const RECENT_MAX = 8;
export interface Kept { pins: string[]; recent: string[] }

/** What was stored; anything broken or unexpected is left out. */
export function readKept(raw: string | null): Kept {
  const out: Kept = { pins: [], recent: [] };
  try {
    const v = JSON.parse(raw ?? 'null') as { pins?: unknown; recent?: unknown } | null;
    const ids = (x: unknown) => (Array.isArray(x) ? [...new Set(x.filter((id): id is string => typeof id === 'string' && !!id))] : []);
    out.pins = ids(v?.pins);
    out.recent = ids(v?.recent).slice(0, RECENT_MAX);
  } catch { /* not ours, or broken */ }
  return out;
}
export const ran = (k: Kept, id: string): Kept => ({ pins: k.pins, recent: [id, ...k.recent.filter((x) => x !== id)].slice(0, RECENT_MAX) });
export const pinned = (k: Kept, id: string): Kept => ({ recent: k.recent, pins: k.pins.includes(id) ? k.pins.filter((x) => x !== id) : [...k.pins, id] });
