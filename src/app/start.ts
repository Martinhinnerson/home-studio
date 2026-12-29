// The page's own script (#910): the words first, then the editor. In Swedish index.html shows the frame without words until its
// texts are translated here, so English is never shown first. The published site and Home Assistant's panel ask for the
// words and the editor at the same time (first-scripts.ts).
import { haveSwedish } from './lang/pack.ts';
import { translatePage } from './lang/page.ts';
import { wordsReady } from './lang/ready.ts';
import { wantedLanguage } from './lang/choose.ts';

void wordsReady.then(() => {
  const root = document.documentElement;
  root.lang = 'en';
  if (wantedLanguage() === 'sv' && haveSwedish()) { translatePage(); root.lang = 'sv'; }
  delete root.dataset.wordless;
  return import('./start-editor.ts');
});
