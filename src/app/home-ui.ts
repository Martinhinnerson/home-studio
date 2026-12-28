// The house's home on screen (docs/saving-and-sync.md; #802, #803, #818): the words beside its name (a line under the
// bar on a phone), and for a house that has lost its home a card and the question Save asks. Words: home-words.ts.
import { archiveHome } from './archive-home.ts';
import { h } from './panel.ts';
import type { Editor } from './editor.ts';
import { openExample, startAt, startedFrom, type HomeAt, type Lost, type Source } from './files.ts';
import { allowed, openAt, otherHouse, type Opened } from './home-find.ts';
import { homeLine, homeMore, homeOf, homeState, lostWords, placeWords, type HomeFacts } from './home-words.ts';
import { forgetFeatures, inHomeAssistant } from './hosted.ts';
import { heldFiles, restoreHeld } from './house-files.ts';
import { lang, t } from './i18n.ts';
import { canSaveFile } from './kept.ts';
import { downloadCopy } from './kept-ui.ts';
import { servedDraft } from './server-house.ts';
import { sourceLabel } from './lesson-steps.ts';

export interface HomeHost {
  save(as?: boolean): Promise<void>;
  /** The open house is at its file again. `picked`: the person chose the folder or file. `asks`: Save comes next. */
  connected(source: Source, o: { picked: boolean; changed: boolean; asks: boolean }): void;
  /** The card was put away: what else is there to say about the house. */
  dismissed(): void;
  /** Why Save automatically has stopped, if it has. */
  stopped(): HomeFacts['stopped'];
}

const w = globalThis as any;
const button = (text: string, act: () => void, attrs: Record<string, string> = {}) => {
  const b = h('button', { type: 'button', ...attrs }, h('span', {}, text));
  b.onclick = act;
  return b;
};
const gone = (e: unknown) => ['NotFoundError', 'TypeMismatchError'].includes((e as Error).name);

export function mountHome(ed: Editor, name: HTMLElement, line: HTMLElement, work: HTMLElement, host: HomeHost) {
  const ha = inHomeAssistant();
  let card: HTMLElement | null = null, cardOf = '', put = -1, drawn = '', working = false;
  const facts = (): HomeFacts => ({ source: ed.source!, dirty: ed.dirty, ha, stopped: host.stopped() });
  const lostNow = () => !!ed.doc && !!ed.source && homeState(facts()) === 'lost';
  const parcel = archiveHome(ed, { save: () => host.save(), dismissed: () => { hide(); host.dismissed(); } });      // #819
  const clock = () => (ed.savedAt ? new Date(ed.savedAt).toLocaleTimeString(lang === 'sv' ? 'sv' : [], { timeStyle: 'short' }) : '');

  /** Called with every change of the editor: draws only what is new. */
  function status(): void {
    const title = ed.doc ? String(ed.raw?.house ?? t('House')) : '';
    const f = ed.doc && ed.source ? facts() : null, state = f ? homeState(f) : 'none';
    const said = f ? homeLine(f, clock()) : '', more = f ? homeMore(f) : '';
    // an example, a template or an archive: which one it is
    const from = f && state === 'none' && !ha ? sourceLabel(ed.source!.label) : '';
    const tip = [said, more, from].filter(Boolean).join('\n'), copy = !!f && !canSaveFile && !ha && (state === 'browser' || !!f.source.kept);
    const now = JSON.stringify([title, state, said, tip, copy]);
    if (now !== drawn) {
      drawn = now;
      const words = () => [h('span', { class: `dot home-${state}`, 'aria-hidden': 'true' }), h('span', { class: 'home-words' }, said)];
      const get = () => (copy ? [button(t('Download a copy'), () => void downloadCopy(ed), { class: 'home-copy' })] : []);
      name.replaceChildren(...(title ? [h('span', { title }, title)] : []), ...(f ? [h('small', { class: 'source', title: tip, 'data-home': state }, ...words()), ...get()] : []));
      line.replaceChildren(...(f ? [...words(), ...get()] : []));
      line.title = tip;
      line.hidden = !f;
    }
    offer(state === 'lost');
  }

  function hide(): void { card?.remove(); card = null; cardOf = ''; }
  function offer(lost: boolean): void {
    const from = lost ? null : parcel.key();
    if (from) {
      if (cardOf === from) return;
      hide();
      cardOf = from;
      return work.prepend(card = parcel.card());
    }
    if (!lost || put === ed.session) return hide();
    const source = ed.source!, words = lostWords(homeOf(source, ha)!, source.lost), key = JSON.stringify([words, ed.session, ed.dirty]);
    if (cardOf === key) return;
    const focused = !!card?.contains(document.activeElement);
    hide();
    cardOf = key;
    card = h('div', { id: 'home-offer', role: 'region', 'aria-labelledby': 'home-offer-title' },
      h('div', {}, h('strong', { id: 'home-offer-title' }, words.title),
        h('p', { role: 'status' }, [words.text, ...(ed.dirty ? [t('Your changes are kept as a draft in this browser.')] : [])].join(' '))),
      h('div', { class: 'draft-acts' }, button(words.act, () => void reconnect(false), { class: 'primary', title: words.act }),
        elsewhere(), button(t('Not now'), () => { put = ed.session; hide(); host.dismissed(); })));
    work.prepend(card);
    if (focused) card.querySelector<HTMLElement>('.primary')!.focus();
  }
  const elsewhere = (first: () => void = () => {}) => button(canSaveFile ? t('Save somewhere else…') : t('Keep it in this browser'), () => {
    first();
    if (!canSaveFile && ed.source) { ed.source.home = undefined; ed.source.lost = undefined; }
    void host.save(canSaveFile);
  });

  /** The folder or file, chosen by the person. Null when they changed their mind. */
  async function pick(source: Source): Promise<Opened | null> {
    const folder = !!source.home?.folder, start = startAt(source);
    try {
      const handle = folder ? await w.showDirectoryPicker({ mode: 'readwrite', ...start }) : (await w.showOpenFilePicker({ multiple: false, ...start }))[0];
      const at: HomeAt = { kind: folder ? 'folder' : 'file', handle, file: source.name };
      if (!await allowed(at, true)) { ed.toast(t('The browser was not given access to it.')); return null; }
      return await openAt(at).catch((e) => {
        if (!gone(e)) throw e;
        ed.toast(t('There is no {file} in {folder}.', { file: source.name, folder: handle.name }));
        return null;
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
      throw e;
    }
  }

  /** Back to its own file, with the edits made meanwhile. Nothing is written, and the draft stays. */
  async function reconnect(asks: boolean): Promise<void> {
    const source = ed.source, session = ed.session;
    if (working || !source || !lostNow()) return;
    const { lost } = source, picks = lostWords(source.home!, lost).pick;
    working = true;
    try {
      let r: Opened | null;
      if (lost?.served) {
        forgetFeatures();
        const back = await servedDraft({ served: lost.served, base: ed.base, baseText: ed.baseText }, openExample);
        if (!back) return ed.toast(t('The local server still does not have {place}.', { place: placeWords(source.home!) }));
        r = { text: ed.baseText ?? '', source: back };
      } else if (picks) r = await pick(source);
      else if (await allowed(lost!.at!, true)) r = await openAt(lost!.at!);
      else { lose('refused', true); return; }
      if (!r || ed.session !== session || ed.source !== source) return;
      if (otherHouse({ projectId: source.project?.id }, r.source)) return ed.toast(t('That is another house. Choose the folder of {name}.', { name: source.project!.name }));
      const same = startedFrom(r.source.handle!, ed.base, ed.baseText);
      await restoreHeld(r.source, heldFiles(source));      // pictures added while it was not connected
      if (ed.session !== session || ed.source !== source) return;
      ed.connect(r.source);
      host.connected(r.source, { picked: picks, changed: !same, asks });
      if (!asks && same) ed.toast(ed.dirty ? t('Connected to {place}. Press Save to save there.', { place: placeWords(r.source.home!) }) : t('Connected to {place}.', { place: placeWords(r.source.home!) }));
    } catch (e) {
      if (ed.source !== source) return;
      if (gone(e)) lose('gone'); else ed.toast((e as Error).message);
    } finally { working = false; }
    if (asks && !lostNow()) await host.save();
  }

  /** It cannot be written where it lives: said so, with its file remembered. False: it has no such file. */
  function lose(why: Lost['why'], again = false, at = ed.source?.lost?.at): boolean {
    const { source } = ed;
    if (!source || !at) return false;
    source.home ??= homeOf(source);
    if (put === ed.session) put = -1;
    const lost: Lost = { why, at, ...(again ? { again } : {}) };
    if (source.lost) source.lost = lost;
    else ed.source = { ...source, handle: null, lost };
    status();
    return true;
  }

  /** Save on a house that has lost its home asks; it never picks another place by itself. */
  function ask(): void {
    if (parcel.asks()) return parcel.ask();
    const source = ed.source!, words = lostWords(source.home!, source.lost);
    const d = h('dialog', { class: 'sheet-dialog ask-dialog kept-dialog home-ask', 'aria-labelledby': 'home-ask-title' }) as HTMLDialogElement;
    const close = () => d.close();
    d.append(h('h3', { id: 'home-ask-title' }, t('Not saved: the house is not connected to its file')), h('p', {}, `${words.title}. ${words.text}`),
      ...(ed.dirty ? [h('p', {}, t('Your changes are kept as a draft in this browser.'))] : []),
      h('div', { class: 'actions' }, button(t('Cancel'), close), button(t('Download a copy'), () => { close(); void downloadCopy(ed); }), elsewhere(close),
        button(words.act, () => { close(); void reconnect(true); }, { class: 'primary', autofocus: '', title: words.act })));
    d.onkeydown = (e) => e.stopPropagation();
    d.onclose = () => d.remove();
    document.body.append(d);
    d.showModal();
  }

  return { status, ask, lose, asks: () => lostNow() || parcel.asks() };
}
