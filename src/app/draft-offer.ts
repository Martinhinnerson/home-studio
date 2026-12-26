// After a house is opened: a draft that started from exactly this file is offered back (#398). Ignoring it keeps
// it in the File menu's drafts; nothing is restored or deleted on its own.

import { h } from './panel.ts';
import { draftFor } from './draft-match.ts';
import type { Editor } from './editor.ts';
import { autosave, type Autosave, type Source } from './files.ts';
import { lang, t } from './i18n.ts';
import { showStorageProblem } from './storage-problem.ts';

export function mountDraftOffer(ed: Editor, host: HTMLElement, restore: (a: Autosave) => void) {
  let card: HTMLElement | null = null, offered: Autosave | null = null;
  const hide = () => { card?.remove(); card = null; offered = null; };
  // saving writes a new file: a draft of the old one must not be laid over it
  ed.on((what) => { if (what === 'status' && offered && ed.base !== offered.base) hide(); });

  async function take(draft: Autosave, session: number): Promise<void> {
    try {
      const now = (await autosave.list()).find((a) => a.id === draft.id);   // another tab may have changed it
      if (ed.session !== session) return hide();
      if (!now || ed.base !== now.base) { hide(); return ed.toast(t('That draft is no longer there.')); }
      hide();
      restore(now);
    } catch (e) { showStorageProblem(e); }
  }

  async function offer(text: string, source: Source): Promise<void> {
    const session = ed.session;
    let draft: Autosave | null;
    try { draft = draftFor(await autosave.list(), { text, name: source.name, project: source.project, kept: source.kept?.id }); } catch { return; }
    if (!draft || ed.session !== session) return;
    const found = draft;
    hide();
    offered = found;
    const yes = h('button', { type: 'button', class: 'primary' }, t('Restore'));
    const no = h('button', { type: 'button' }, t('Ignore'));
    const time = new Date(found.time).toLocaleString(lang === 'sv' ? 'sv' : [], { dateStyle: 'medium', timeStyle: 'short' });
    card = h('div', { id: 'draft-offer', role: 'region', 'aria-labelledby': 'draft-offer-title' },
      h('div', {}, h('strong', { id: 'draft-offer-title' }, t('Unsaved changes found')),
      h('p', { role: 'status' }, found.kept ? t('Changes from {time} were never saved. If you ignore them, they stay under Unsaved drafts.', { time })
        : t('A draft from {time} was never saved to this file. If you ignore it, it stays under Unsaved drafts.', { time })),
        h('span', { class: 'draft-when', 'aria-hidden': 'true' }, time)),                        // a phone shows this in place of the sentence (#610)
      h('div', { class: 'draft-acts' }, yes, no));
    yes.onclick = () => void take(found, session);
    no.onclick = hide;
    card.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); hide(); } };
    host.prepend(card);
  }

  return { offer, hide };
}
