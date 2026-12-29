// The editor's languages (#405). The English text is the key: English needs no dictionary. The Swedish one (lang/sv.ts)
// is a file of its own, fetched before this module is (start.ts, #910), so `t()` may be called while a module loads.
// A choice is kept in this browser; with none, a Swedish browser gets Swedish (#701). The house file's own `language` key is something else (generated ids).
// Never translate what code compares or sends, nor the user's own names. See docs/languages.md.

import { addWords } from '../viewer/i18n.ts';
import { words as SV } from '#swedish';
import { LANGUAGE_KEY, wantedLanguage, type Lang } from './lang/choose.ts';
import { haveSwedish } from './lang/pack.ts';

export { pickLanguage, type Lang } from './lang/choose.ts';
export type Vars = Record<string, string | number>;

/** English also when the Swedish words could not be fetched. */
export const lang: Lang = wantedLanguage() === 'sv' && haveSwedish() ? 'sv' : 'en';

let words: Record<string, string> = {};
if (lang !== 'en') {
  words = SV;
  addWords(lang, words);      // the shared viewer (Render) looks its few words up in its own table
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

/** The text in the chosen language, with {name} placeholders filled in. `…|context` tells two meanings of one
 *  English word apart; the context is never shown. */
export function t(english: string, vars?: Vars): string {
  let s = words[english] ?? english.replace(/\|[a-z ]+$/, '');
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => String(vars[k] ?? m));
  return s;
}

/** One or several: `tn(n, '{n} room', '{n} rooms')`. */
export function tn(n: number, one: string, other: string, vars?: Vars): string {
  return t(n === 1 ? one : other, { n, ...vars });
}

/** Marks a key that is kept in English and passed to t() later (a table that code also compares). */
export const msg = (english: string): string => english;

/** Keep the choice and load the page again in it. The browser asks first when there are unsaved edits; the
 *  choice is stored only when the page really goes. */
export function chooseLanguage(next: Lang): void {
  if (next === lang) return;
  reloadKeeping(() => { try { localStorage.setItem(LANGUAGE_KEY, next); } catch { /* storage unavailable */ } });
}

/** Load the page again (or `go` elsewhere), running `keep` only when it really goes (the browser may ask about unsaved edits). */
export function reloadKeeping(keep: () => void, go: () => void = () => location.reload()): void {
  const stayed = () => {
    removeEventListener('pagehide', keep);
    for (const e of ['pointerdown', 'keydown']) removeEventListener(e, stayed, true);
  };
  addEventListener('pagehide', keep, { once: true });
  setTimeout(() => { for (const e of ['pointerdown', 'keydown']) addEventListener(e, stayed, true); });
  go();
}
