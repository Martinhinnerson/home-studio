// "Open recent" in the File menu (#398) and the project cards of the start screen (#305): the list, reopening with
// the browser's permission, pins, taking entries off the list, and what happens when a file or folder is gone.

import { icon } from './icons.ts';
import { h } from './panel.ts';
import { openRecentFile, openRecentFolder, type Source } from './files.ts';
import { pictureUrl } from './home-logic.ts';
import { lang, t, tn } from './i18n.ts';
import { canRecent, clearRecent, listRecent, PIN_MAX, putBack, removeRecent, setPinned, type RecentEntry } from './recent.ts';

type Opened = { text: string; source: Source };
export interface RecentHost {
  confirmDiscard(): boolean | Promise<boolean>;
  open(r: Opened, replaces?: string): void;
  versions(r: Opened): void;
  toast(message: string): void;
}

/** Cards before "Show all". */
const SHOWN = 6;
const w = globalThis as any;
export const when = (time: number, style: 'short' | 'medium' = 'short') => new Date(time).toLocaleString(lang === 'sv' ? 'sv' : [], { dateStyle: style, timeStyle: 'short' });
const label = (e: RecentEntry) => h('span', { class: 'recent-text' }, h('span', { class: 'menu-label' }, e.name),
  h('small', {}, [e.folder, when(e.opened)].filter(Boolean).join(' · ')));
const button = (text: string, act: () => void, attrs: Record<string, string> = {}) => {
  const b = h('button', { type: 'button', ...attrs }, text);
  b.onclick = act;
  return b;
};

export function mountRecent(host: RecentHost, menu: HTMLElement, start: HTMLElement) {
  let expanded = false, all = false;
  // beside the list, not in it: an empty list stays empty while the undo is still offered
  const notice = h('div', { class: 'recent-notice', role: 'status' });
  start.after(notice);

  async function read(): Promise<RecentEntry[]> {
    try { return await listRecent(); } catch { return []; }   // no local storage: no list
  }

  function removed(entries: RecentEntry[], message: string): void {
    const undo = button(t('Undo'), () => {
      notice.replaceChildren();
      void putBack(entries).then(fillStart).catch(console.warn);
    });
    notice.replaceChildren(h('span', {}, message), undo);
    if (start.closest('.hidden')) host.toast(message);
    else undo.focus();
  }
  async function forget(e: RecentEntry): Promise<void> {
    await removeRecent(e.id);
    await fillStart();
    removed([e], t('Removed {name} from the list. No file was deleted.', { name: e.name }));
  }
  /** Pinned projects stay: taking one away is its own button. */
  async function clear(): Promise<void> {
    const list = await read(), others = list.filter((e) => !e.pinned);
    if (others.length === list.length) await clearRecent();
    else for (const e of others) await removeRecent(e.id);
    await fillStart();
    if (others.length) removed(others, t('Cleared the list. No file was deleted.'));
  }

  /** It could not be opened: say why, and offer what helps. */
  function missing(e: RecentEntry, why: string, denied = false): void {
    const dialog = h('dialog', { class: 'recent-missing', 'aria-label': e.kind === 'folder' ? t('Could not open the folder') : t('Could not open the file') }) as HTMLDialogElement;
    const act = (f: () => unknown) => () => { dialog.close(); void f(); };
    const fix = denied ? button(t('Allow access'), act(() => reopen(e)), { class: 'primary' })
      : button(e.kind === 'folder' ? t('Choose the folder again…') : t('Choose the file again…'), act(() => choose(e)), { class: 'primary' });
    dialog.append(h('h3', {}, e.name), h('p', {}, why),
      h('div', { class: 'recent-acts' }, button(t('Keep it'), act(() => {}), { autofocus: '' }), button(t('Remove from list'), act(() => forget(e))), fix));
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }

  function failed(e: RecentEntry, error: unknown): void {
    const name = (error as Error).name;
    if (name === 'NotFoundError') return missing(e, t('It has been moved, renamed or deleted.'));
    if (name === 'NotAllowedError' || name === 'SecurityError') return missing(e, t('The browser was not given access to it.'), true);
    if (name !== 'AbortError') host.toast((error as Error).message);
  }

  /** The house of an entry, asking for permission while the click still counts as the person's. */
  async function load(e: RecentEntry): Promise<Opened | null> {
    const access = { mode: e.kind === 'folder' ? 'readwrite' : 'read' } as const;
    const handle = e.handle as any;
    if (handle.queryPermission && await handle.queryPermission(access) !== 'granted' && await handle.requestPermission(access) !== 'granted') {
      missing(e, t('The browser was not given access to it.'), true);
      return null;
    }
    return e.kind === 'folder' ? openRecentFolder(e.handle as FileSystemDirectoryHandle, e.file) : openRecentFile(e.handle as FileSystemFileHandle);
  }

  async function reopen(e: RecentEntry): Promise<void> {
    try {
      const r = await load(e);
      if (r && await host.confirmDiscard()) host.open(r);
    } catch (error) { failed(e, error); }
  }

  /** The folder or file was moved: pick it again, keeping the entry's pin and picture. */
  async function choose(e: RecentEntry): Promise<void> {
    try {
      let r: Opened;
      if (e.kind === 'folder') {
        const dir = await w.showDirectoryPicker({ mode: 'readwrite' });
        r = await openRecentFolder(dir, e.file).catch((error: Error) => { if (error.name !== 'NotFoundError') throw error; return openRecentFolder(dir); });
      } else r = await openRecentFile((await w.showOpenFilePicker({ multiple: false }))[0]);
      if (await host.confirmDiscard()) host.open(r, e.id);
    } catch (error) {
      if ((error as Error).name !== 'AbortError') host.toast((error as Error).message);
    }
  }

  async function versions(e: RecentEntry): Promise<void> {
    try {
      const r = await load(e);
      if (r) host.versions(r);
    } catch (error) { failed(e, error); }
  }

  const item = (e: RecentEntry, role?: string) => {
    const b = h('button', { type: 'button', class: 'recent-item', ...(role ? { role } : {}) }, icon(e.kind === 'folder' ? 'file' : 'open'), label(e));
    b.onclick = () => void reopen(e);
    return b;
  };

  /** Gone, as far as the browser says without asking the person. */
  async function gone(e: RecentEntry): Promise<boolean> {
    const handle = e.handle as any;
    try {
      if (handle.queryPermission && await handle.queryPermission({ mode: 'read' }) !== 'granted') return false;
      if (e.kind === 'folder') await handle.keys().next();
      else await handle.getFile();
      return false;
    } catch (error) { return (error as Error).name === 'NotFoundError'; }
  }

  function card(e: RecentEntry, pinned: number): HTMLElement {
    const open = h('button', { type: 'button', class: 'recent-item' },
      h('span', { class: 'card-picture', 'aria-hidden': 'true' }, e.picture ? h('img', { alt: '', src: pictureUrl(e.picture) }) : icon('house')),
      h('span', { class: 'recent-text' }, h('span', { class: 'menu-label' }, e.name),
        h('small', {}, e.kind === 'folder' ? t('Folder {name}', { name: e.folder }) : t('File {name}', { name: e.file })),
        h('small', {}, t('Opened {time}', { time: when(e.opened) }))));
    open.onclick = () => void reopen(e);
    const pinName = e.pinned ? t('Unpin {name}', { name: e.name }) : t('Pin {name}', { name: e.name });
    const pin = h('button', { type: 'button', class: 'card-pin', 'aria-pressed': String(!!e.pinned), title: pinName, 'aria-label': pinName }, icon('pin'));
    pin.onclick = async () => {
      if (!e.pinned && pinned >= PIN_MAX) return host.toast(t('At most {n} projects can be pinned. Unpin one first.', { n: PIN_MAX }));
      try {
        await setPinned(e, !e.pinned);
        await fillStart();
        start.querySelector<HTMLElement>(`[data-id="${e.id}"] .card-pin`)?.focus();
      } catch (error) { host.toast((error as Error).message); }
    };
    const removeName = t('Remove {name} from the list', { name: e.name });
    const remove = h('button', { type: 'button', class: 'card-remove', title: removeName, 'aria-label': removeName }, icon('close'));
    remove.onclick = () => void forget(e).catch(console.warn);
    const extra = h('div', { class: 'card-extra' });
    const li = h('li', { class: 'project-card', 'data-id': e.id }, open, h('div', { class: 'card-acts' }, pin, remove), extra);
    if (e.kind === 'folder') extra.append(button(t('Earlier versions…'), () => void versions(e), { class: 'card-versions' }));
    void gone(e).then((is) => {
      if (!is) return;
      li.classList.add('gone');
      extra.replaceChildren(h('p', {}, t('It has been moved, renamed or deleted.')),
        button(e.kind === 'folder' ? t('Choose the folder again…') : t('Choose the file again…'), () => void choose(e)));
    });
    return li;
  }

  /** The File menu's part: one item that unfolds the list. Nothing at all while the list is empty. */
  async function fillMenu(): Promise<void> {
    const list = await read();
    expanded = false;
    menu.replaceChildren();
    if (!list.length) return;
    const items = h('div', { class: 'recent-list', role: 'group', 'aria-label': t('Open recent') });
    const toggle = h('button', { type: 'button', role: 'menuitem', id: 'menu-recent-toggle', 'aria-expanded': 'false' },
      icon('open'), h('span', { class: 'menu-label' }, t('Open recent')), icon('down'));
    const unfold = (open: boolean) => {
      expanded = open;
      toggle.setAttribute('aria-expanded', String(open));
      const none = button(t('Clear list'), () => void clear(), { role: 'menuitem', class: 'recent-clear' });
      items.replaceChildren(...(open ? [...list.map((e) => item(e, 'menuitem')), none] : []));
    };
    // unfolding is not a choice: the menu stays open
    toggle.onclick = (event) => { event.stopPropagation(); unfold(!expanded); };
    toggle.onkeydown = (event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); unfold(event.key === 'ArrowRight'); }
    };
    menu.append(toggle, items);
  }

  async function fillStart(): Promise<void> {
    const list = await read();
    start.replaceChildren();
    notice.replaceChildren();
    if (!list.length) return;
    // pinned first, each part newest first
    const sorted = [...list].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
    const pinned = list.filter((e) => e.pinned).length;
    const shown = all ? sorted : sorted.slice(0, Math.max(SHOWN, pinned));
    start.append(h('div', { class: 'recent-head' }, h('h4', { id: 'start-recent-head' }, t('Your projects')), button(t('Clear list'), () => void clear(), { class: 'recent-clear' })),
      h('ul', { class: 'project-cards', 'aria-labelledby': 'start-recent-head' }, ...shown.map((e) => card(e, pinned))));
    if (shown.length < sorted.length) {
      start.append(button(tn(sorted.length, 'Show {n} project', 'Show all {n} projects'), () => {
        all = true;
        void fillStart().then(() => start.querySelectorAll<HTMLElement>('.recent-item')[shown.length]?.focus());
      }, { class: 'start-more' }));
    }
  }

  if (canRecent) void fillStart();
  return { fillMenu: () => canRecent ? fillMenu() : Promise.resolve(), fillStart: () => canRecent ? fillStart() : Promise.resolve() };
}
