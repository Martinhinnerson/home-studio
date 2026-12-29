// Which language the editor starts in (#405, #701). Apart from i18n.ts, because start.ts asks before any text is read.
// index.html asks the same in a line of its own, before the page is drawn (test/swedish-later.test.ts compares them).
export type Lang = 'en' | 'sv';
export const LANGUAGE_KEY = 'home-studio:language';

/** The stored choice wins; with none, the browser's first language decides. Nothing is written here: only choosing does. */
export function pickLanguage(stored: string | null, browser: readonly string[]): Lang {
  if (stored !== null) return stored === 'sv' ? 'sv' : 'en';
  return /^sv(-|$)/i.test(browser[0] ?? '') ? 'sv' : 'en';
}

export function wantedLanguage(): Lang {
  let stored: string | null = null;
  try { stored = globalThis.localStorage?.getItem(LANGUAGE_KEY) ?? null; } catch { /* storage unavailable */ }
  // only a page follows the browser: the CLI and unit tests stay English whatever this computer is set to
  if (typeof document === 'undefined') return pickLanguage(stored, []);
  return pickLanguage(stored, globalThis.navigator?.languages ?? [globalThis.navigator?.language ?? '']);
}
