// A file made in Swedish by the English editor (a drawing, a shared view): its words are fetched first (#910).
import { t } from './i18n.ts';
import { loadSwedish } from './lang/pack.ts';

/** Before a file in `language` is made. Throws what to tell the person when the words cannot be had. */
export async function wordsFor(language: string | undefined): Promise<void> {
  if (language !== 'sv') return;
  try { await loadSwedish(); } catch { throw new Error(t('The Swedish words could not be fetched. Check the connection and try again.')); }
}
