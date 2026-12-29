// The words the editor starts with (#910). Whatever reads texts while it loads (i18n.ts and nearly all of the editor) is
// imported after this: start.ts, pwa.ts and src/ha/panel-host.ts do, each with an import() of its own. Not a top-level
// await in i18n.ts: Bun's dev server then handed out an empty module.
import { wantedLanguage } from './choose.ts';
import { loadSwedish } from './pack.ts';

export const wordsReady: Promise<void> = wantedLanguage() === 'sv'
  ? loadSwedish().catch((e) => console.warn('The Swedish texts could not be fetched, so the editor is in English:', e))
  : Promise.resolve();
