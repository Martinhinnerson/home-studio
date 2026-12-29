// "Dashboard designer…" (#946): the designer shows the house that is on the screen, unsaved changes too, also one opened from
// a file that the server has never seen. It is built here as Live builds it, and given to the local server's memory.
import type { Editor } from './editor.ts';
import { houseName } from './home-logic.ts';
import { t } from './i18n.ts';
import { PairBuilder, withLibrary } from './render-build.ts';
import { rendered } from './render-shown.ts';

export async function openDesigner(ed: Editor): Promise<void> {
  const shown = rendered(ed);
  // in the click itself, or the browser holds the new tab back
  const tab = window.open('', '_blank');
  if (!tab) return ed.toast(t('The browser did not open a new tab.'));
  if (!shown) { tab.location.replace('/designer'); return; }
  tab.document.title = t('Dashboard designer…');
  tab.document.body.textContent = t('Building the house…');
  const builder = new PairBuilder();
  try {
    const pair = await builder.build(shown.house(), withLibrary(ed.source?.readFile ?? (async (p) => { throw new Error(`no file ${p}`); })));
    const form = new FormData();
    form.set('glb', new Blob([pair.glb as BlobPart]));
    form.set('twin', new Blob([JSON.stringify(pair.twin)]));
    const r = await fetch('/designer/open', { method: 'POST', body: form });
    if (!r.ok) throw new Error(await r.text());
    const { house } = await r.json() as { house: string }, name = shown.alternative ?? (houseName(ed.doc?.toString() ?? '') || ed.source?.name || '');
    if (!tab.closed) tab.location.replace(`/designer?${new URLSearchParams({ house, name })}`);
  } catch (e) {
    tab.close();
    ed.toast(t('The house could not be shown in the dashboard designer: {n}', { n: (e as Error).message }));
  } finally { builder.dispose(); }
}
