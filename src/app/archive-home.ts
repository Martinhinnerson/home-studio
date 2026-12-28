// A house opened from an archive has no home yet (#819, docs/saving-and-sync.md): the card that asks where it will
// live, and the same question when Save is pressed. home-ui.ts shows them; the places themselves are the ones that were
// there already: a project folder (save-project-ui.ts) and this browser (kept-ui.ts).
import { filesId, livesNowhere } from './archive-origin.ts';
import type { Editor } from './editor.ts';
import { leftWords } from './export-ui.ts';
import { autosave, canPickDir, type Autosave, type Source } from './files.ts';
import { inHomeAssistant } from './hosted.ts';
import { canSaveFile, readerOf } from './kept.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

const button = (text: string, act: () => void, attrs: Record<string, string> = {}) => {
  const b = h('button', { type: 'button', ...attrs }, h('span', {}, text));
  b.onclick = act;
  return b;
};

/** The archive as the restored draft's source: what came in it was stored beside the draft. */
export async function archiveOfDraft(a: Autosave): Promise<Source | undefined> {
  if (!a.archive) return undefined;
  const beside = (await autosave.list(true)).find((x) => x.id === filesId(a.id));
  return { name: a.name, label: a.label || a.name, handle: null, archive: a.archive, ...await readerOf(beside?.files),
    ...(a.projectId ? { project: { id: a.projectId, name: a.label || a.name, house: a.house ?? a.name, ...(beside?.project ? { text: beside.project } : {}) } } : {}) };
}

/** What the archive says was left out of it. The place on the map has a sentence of its own: the house looks
 *  whole without it. */
function leftOut(source: Source): string[] {
  const { left } = source.archive!, rest = left.filter((k) => k !== 'position');
  return [...(left.includes('position') ? [t('Its place on the map was left out when the archive was made.')] : []),
    ...(rest.length ? [left.includes('position') ? t('Also left out: {what}.', { what: leftWords(rest) }) : t('Left out when the archive was made: {what}.', { what: leftWords(rest) })] : [])];
}

export function archiveHome(ed: Editor, host: { save(): Promise<void>; dismissed(): void }) {
  let put = -1;
  const homeless = () => !!ed.doc && !inHomeAssistant() && livesNowhere(ed.source);

  /** Nothing is lost by not choosing: the house stays open, and a draft of it is kept from now on. */
  const keepDraft = () => { if (homeless()) void ed.drafts.hold(ed.fileDoc!.toString(), ed.source!, ed.base, ed.baseText); };
  const folder = () => document.querySelector<HTMLElement>('#menu-save-project')!.click();
  async function browser(): Promise<void> {
    const source = ed.source!;
    source.archive!.here = true;
    await host.save();
    if (source.archive) delete source.archive.here;      // it could not be kept there: still to be chosen
  }
  const title = () => t('Opened from {name}. Choose where this house will live', { name: ed.source!.archive!.name });
  const places = (before: () => void) => [
    button(t('Keep in this browser'), () => { before(); void browser(); }, canPickDir ? {} : { class: 'primary' }),
    ...(canPickDir ? [button(t('Save as project folder…'), () => { before(); folder(); }, { class: 'primary' })] : [])];

  return {
    homeless,
    /** Does Save ask first? Where this browser is the only place there is, it goes there. */
    asks: () => homeless() && !ed.source!.archive!.here && (canPickDir || canSaveFile),
    /** What the card says now; null: no card. */
    key: () => (homeless() && put !== ed.session ? JSON.stringify([ed.session, ed.source!.archive]) : null),
    card(): HTMLElement {
      return h('div', { id: 'home-offer', class: 'from-archive', role: 'region', 'aria-labelledby': 'home-offer-title' },
        h('div', {}, h('strong', { id: 'home-offer-title' }, title()),
          h('p', { role: 'status' }, [t('The archive itself is never changed.'), ...leftOut(ed.source!)].join(' '))),
        h('div', { class: 'draft-acts' }, ...places(() => {}).reverse(),
          button(t('Not now'), () => { put = ed.session; keepDraft(); ed.toast(t('The house stays open, and a draft of it is kept in this browser.')); host.dismissed(); })));
    },
    ask(): void {
      const d = h('dialog', { class: 'sheet-dialog ask-dialog kept-dialog home-ask', 'aria-labelledby': 'home-ask-title' }) as HTMLDialogElement;
      const close = () => d.close();
      d.append(h('h3', { id: 'home-ask-title' }, title()),
        h('p', {}, t('It is not saved yet. Its pictures, models and other files go along to the place you choose. The archive itself is never changed.')),
        h('div', { class: 'actions' }, button(t('Cancel'), () => { close(); keepDraft(); }), ...places(close)));
      d.onkeydown = (e) => e.stopPropagation();
      d.oncancel = keepDraft;
      d.onclose = () => d.remove();
      document.body.append(d);
      d.showModal();
      d.querySelector<HTMLElement>('.primary')?.focus();
    },
  };
}
