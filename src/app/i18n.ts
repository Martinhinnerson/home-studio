// The editor's languages (#405). The English text is the key: English needs no dictionary, and a language
// pack (lang/sv.ts) is part of the editor bundle.
// A choice is kept in this browser; with none, a Swedish browser gets Swedish (#701). The house file's own `language` key is something else (generated ids).
// Never translate what code compares or sends, nor the user's own names. See docs/languages.md.

import { addWords } from '../viewer/i18n.ts';
// imported, not awaited: a top-level await made this module arrive empty in modules that call t() while loading
// (Bun's dev server), so the editor did not start. The pack is small next to the editor.
import { words as SV } from './lang/sv.ts';

export type Lang = 'en' | 'sv';
export type Vars = Record<string, string | number>;
const KEY = 'home-studio:language';

/** The stored choice wins; with none, the browser's first language decides. Nothing is written here: only choosing does. */
export function pickLanguage(stored: string | null, browser: readonly string[]): Lang {
  if (stored !== null) return stored === 'sv' ? 'sv' : 'en';
  return /^sv(-|$)/i.test(browser[0] ?? '') ? 'sv' : 'en';
}
function starting(): Lang {
  let stored: string | null = null;
  try { stored = globalThis.localStorage?.getItem(KEY) ?? null; } catch { /* storage unavailable */ }
  // only a page follows the browser: the CLI and unit tests stay English whatever this computer is set to
  if (typeof document === 'undefined') return pickLanguage(stored, []);
  return pickLanguage(stored, globalThis.navigator?.languages ?? [globalThis.navigator?.language ?? '']);
}
export const lang: Lang = starting();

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

/** Translate index.html's own text, titles and labels. Once, at start, before a house is loaded. */
export function translatePage(root: Element = document.body): void {
  if (lang === 'en') return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue!.trim();
    if (text && words[text]) n.nodeValue = n.nodeValue!.replace(text, words[text]!);
  }
  for (const e of [root, ...root.querySelectorAll('*')]) for (const a of ['title', 'aria-label', 'placeholder']) {
    const v = e.getAttribute(a);
    if (v && words[v]) e.setAttribute(a, words[v]!);
  }
}

/** Keep the choice and load the page again in it. The browser asks first when there are unsaved edits; the
 *  choice is stored only when the page really goes. */
export function chooseLanguage(next: Lang): void {
  if (next === lang) return;
  reloadKeeping(() => { try { localStorage.setItem(KEY, next); } catch { /* storage unavailable */ } });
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
