// What the person sees of houses kept in the browser (#714): Save and its answers, Download a copy, the list on the
// start page and in the File menu, and removing one.
import { askCareful, askOffer } from './ask-dialog.ts';
import { baseHash } from './draft-match.ts';
import type { Editor } from './editor.ts';
import { autosave, download, downloadBytes } from './files.ts';
import { houseName, pictureUrl } from './home-logic.ts';
import { t, tn } from './i18n.ts';
import { icon } from './icons.ts';
import { adoptFiles, canSaveFile, copyName, filesOf, keepHouse, openKept } from './kept.ts';
import { kept, KeptConflict, type KeptHouse } from './kept-db.ts';
import { h } from './panel.ts';
import { askExport, exportNote } from './export-ui.ts';
import { exportArchive } from './project-export.ts';
import { when } from './recent-ui.ts';
import { refuseShownText } from './shown-mark.ts';

const button = (text: string, act: () => void, attrs: Record<string, string> = {}) => {
  const b = h('button', { type: 'button', ...attrs }, text);
  b.onclick = act;
  return b;
};

function dialog(label: string, ...children: (Node | string)[]): HTMLDialogElement {
  const d = h('dialog', { class: 'sheet-dialog ask-dialog kept-dialog', 'aria-label': label }, ...children) as HTMLDialogElement;
  d.onkeydown = (e) => e.stopPropagation();
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
  return d;
}

/** A copy of the house as a file named after it; with pictures or models, a project archive that holds them. */
export async function downloadCopy(ed: Editor): Promise<void> {
  const source = ed.source, doc = ed.fileDoc;
  if (!source || !doc) return ed.toast(t('Open a house first.'));
  try {
    const text = doc.toString(), stem = copyName(houseName(text) || source.name.replace(/\.ya?ml$/i, ''));
    let note = '', whole = true;
    const has = source.project ? null : await filesOf(source, text);
    if (has && !has.files && !has.missing.length) download(`${stem}.yaml`, text);
    else {
      // who it is for is asked where it matters; comments alone stay in a copy, as they do in a copy of the text
      const plain = await exportArchive(source, text);
      const r = plain.left.said.some((k) => k !== 'comments') ? await askExport(source, text, houseName(text)) : plain.left.said.length ? await exportArchive(source, text, { who: 'me' }) : plain;
      if (!r) return;
      downloadBytes(`${stem}.hstudio`, r.bytes);
      note = exportNote(r);
      whole = !r.left.kinds.length;
    }
    if (whole) void markCopied(ed, text);
    ed.toast(t('Download requested. Check your downloads before closing.') + (note ? ` ${note}` : ''));
  } catch (e) { ed.toast(t('Could not export: {n}', { n: (e as Error).message })); }
}

/** A downloaded copy of exactly what is kept counts when the house is later removed. */
export async function markCopied(ed: Editor, text: string): Promise<void> {
  if (ed.source?.kept) await kept.copied(ed.source.kept.id, text).catch(console.warn);
}

const TOLD = 'home-studio:kept-told';
/** Where it is and what can take it away: said once. */
export const keptLimits = () => t('Clearing this browser’s data removes houses kept here, and some browsers do so after a long time without use. Download a copy of anything you want to keep.');
function tellOnce(ed: Editor): void {
  try {
    if (localStorage.getItem(TOLD)) return;
    localStorage.setItem(TOLD, '1');
  } catch { /* no flag: said again next time */ }
  const d = dialog(t('Saved in this browser'), h('h3', {}, t('Saved in this browser')), h('p', {}, canSaveFile ? t('Home Studio keeps your house here. Open it again from the start page.') : t('This browser cannot write files, so Home Studio keeps your house here. Open it again from the start page.')), h('p', {}, keptLimits()),
    h('div', { class: 'actions' }, button(t('Download a copy'), () => { d.close(); void downloadCopy(ed); }), button(t('OK'), () => d.close(), { class: 'primary', autofocus: '' })));
}

let persisted = false;
function persist(): void {
  if (persisted) return;
  persisted = true;
  void navigator.storage?.persist?.().catch(() => false);
}

export interface SaveHost {
  open(r: { text: string; source: import('./files.ts').Source }): void;
  combine(other: string, base: string): void;
}

let lacking = '';
/** `auto`: by itself (auto-save.ts): says nothing of a save, and what went wrong is the caller's to say. */
export async function saveKept(ed: Editor, host: SaveHost, auto = false): Promise<void> {
  const source = ed.source, doc = ed.doc;
  if (!source || !doc) return;
  try {
    let missing: string[] = [];
    persist();
    const outcome = await ed.save(false, async (s, text) => {
      refuseShownText(text);
      missing = await keepHouse(s, text);
      return { kind: 'kept' as const };
    });
    if (outcome === 'busy') return ed.toast(t('Save already in progress. Try again when it finishes.'));
    if (outcome !== 'kept') return;
    const lacks = missing.join('\n'), known = lacking === lacks;
    lacking = lacks;
    if (auto && (known || !lacks)) return;
    const said = ed.dirty ? t('Saved {name} in this browser. Newer edits are not saved yet', { name: source.label }) : t('Saved {name} in this browser', { name: source.label });
    ed.toast(missing.length ? `${said}. ${tn(missing.length, '{n} file the house uses could not be read and is not in it.', '{n} files the house uses could not be read and are not in it.')}` : said);
    tellOnce(ed);
  } catch (e) {
    if (auto) throw e;
    if (source !== ed.source || doc !== ed.doc) return;
    if (e instanceof KeptConflict) return conflict(ed, host, e.other);
    const full = (e as Error).name === 'QuotaExceededError';
    void askOffer(t('The house is not saved'), [full ? t('This browser’s storage is full.') : t('This browser did not let Home Studio store the house.'),
      t('Download a copy to keep your work.')], t('Download a copy'), String(e)).then((yes) => { if (yes) void downloadCopy(ed); });
  }
}

function conflict(ed: Editor, host: SaveHost, other: KeptHouse): void {
  ed.leaveDesigns();                  // what follows compares and combines the house
  const source = ed.source!, doc = ed.doc;
  const d = dialog(t('Saved in another tab'), h('h3', {}, other.name), h('p', {}, t('This house was saved in another tab since you opened or saved it here.')),
    h('p', {}, t('Opening the other one discards your changes here. Overwrite replaces it with yours.')));
  const action = (label: string, run: () => unknown, attrs: Record<string, string> = {}) => button(label, () => { d.close(); if (source === ed.source && doc === ed.doc) void run(); }, attrs);
  // the main choice loses nothing: combining where there is something to combine, else keeping both
  const combines = ed.dirty && ed.baseText !== undefined, main = { class: 'primary', autofocus: '' };
  d.append(h('div', { class: 'actions' },
    action(t('Cancel'), () => {}),
    action(t('Save as a separate house'), () => { delete source.kept; return saveKept(ed, host); }, combines ? {} : main),
    action(t('Open the other one'), () => openKept(other.id).then((r) => { if (r) host.open(r); })),
    ...(combines ? [action(t('Combine…'), async () => {
      await adoptFiles(source, other);
      host.combine(other.text, ed.baseText!);
    }, main)] : []),
    action(t('Overwrite'), () => { source.kept = { id: other.id, seen: baseHash(other.text) }; return saveKept(ed, host); })));
  d.querySelector<HTMLElement>('.primary')?.focus();
}

/** Cards before "Show all". */
const SHOWN = 6;

export function mountKept(host: { confirmDiscard(): Promise<boolean>; open(r: { text: string; source: import('./files.ts').Source }): void; toast(message: string): void; busy(): boolean },
  menu: HTMLElement, start: HTMLElement) {
  let all = false;
  const read = async (): Promise<KeptHouse[]> => { try { return await kept.list(); } catch { return []; } };   // blocked storage is said with the drafts

  async function openOne(house: KeptHouse): Promise<void> {
    if (!await host.confirmDiscard()) return;
    const r = await openKept(house.id);
    if (r) return host.open(r);
    host.toast(t('{name} is no longer kept in this browser.', { name: house.name }));
    await fillStart();
  }

  async function remove(house: KeptHouse): Promise<void> {
    try {
      const now = await kept.get(house.id);
      if (!now) return void await fillStart();
      const drafts = (await autosave.list().catch(() => [])).filter((a) => a.kept === house.id);
      const text = [now.downloaded ? t('You downloaded a copy of it on {time}. The copy stays where you put it.', { time: when(now.downloaded) })
        : t('No copy has been downloaded since it was saved. This can’t be undone.'),
      drafts.length ? t('Changes to it that you never saved are removed too.') : ''].filter(Boolean).join(' ');
      if (!await askCareful(t('Remove {name} from this browser?', { name: now.name }), [text], t('Remove'))) return;
      await kept.remove(house.id);
      for (const a of drafts) await autosave.clear(a.id);
      location.reload();                 // the drafts and the lists are read again
    } catch (e) { host.toast(String(e)); }
  }

  function card(house: KeptHouse): HTMLElement {
    const open = button('', () => void openOne(house), { class: 'recent-item' });
    open.append(h('span', { class: 'card-picture', 'aria-hidden': 'true' }, house.picture ? h('img', { alt: '', src: pictureUrl(house.picture) }) : icon('house')),
      h('span', { class: 'recent-text' }, h('span', { class: 'menu-label' }, house.name), h('small', {}, t('Saved {time}', { time: when(house.saved) }))));
    const name = t('Remove {name} from this browser', { name: house.name });
    const gone = h('button', { type: 'button', class: 'card-remove', title: name, 'aria-label': name }, icon('close'));
    gone.onclick = () => void remove(house);
    return h('li', { class: 'project-card', 'data-kept': house.id }, open, h('div', { class: 'card-acts' }, gone));
  }

  async function fillStart(): Promise<void> {
    const list = await read();
    if (host.busy()) return;
    start.replaceChildren();
    if (!list.length) return;
    const shown = all ? list : list.slice(0, SHOWN);
    start.append(h('h4', { id: 'start-kept-head' }, t('Kept in this browser')), h('p', { class: 'kept-limits' }, keptLimits()),
      h('ul', { class: 'project-cards', 'aria-labelledby': 'start-kept-head' }, ...shown.map(card)));
    if (shown.length < list.length) start.append(button(tn(list.length, 'Show {n} house', 'Show all {n} houses'), () => { all = true; void fillStart(); }, { class: 'start-more' }));
  }

  async function fillMenu(): Promise<void> {
    const list = await read();
    menu.replaceChildren();
    if (!list.length) return;
    menu.append(h('div', { class: 'head sub-head' }, t('Kept in this browser')), ...list.slice(0, 8).map((house) => {
      const b = h('button', { type: 'button', role: 'menuitem', 'data-kept': house.id }, icon('house'), h('span', { class: 'menu-label' }, house.name), h('small', {}, when(house.saved)));
      b.onclick = () => void openOne(house);
      return b;
    }));
  }

  void fillStart();
  addEventListener('focus', () => { if (!host.busy()) void fillStart(); });      // another tab may have saved
  return { fillMenu, fillStart };
}
