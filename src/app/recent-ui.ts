// "Open recent" in the File menu and on the start screen (#398): the list, reopening with the browser's
// permission, and what happens when a file is gone.

import { icon } from './icons.ts';
import { h } from './panel.ts';
import { openRecentFile, openRecentFolder, type Source } from './files.ts';
import { t } from './i18n.ts';
import { canRecent, clearRecent, listRecent, removeRecent, type RecentEntry } from './recent.ts';

export interface RecentHost {
  confirmDiscard(): boolean;
  open(r: { text: string; source: Source }): void;
  toast(message: string): void;
}

const when = (time: number) => new Date(time).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
const label = (e: RecentEntry) => h('span', { class: 'recent-text' }, h('span', { class: 'menu-label' }, e.name),
  h('small', {}, [e.folder, when(e.opened)].filter(Boolean).join(' · ')));

export function mountRecent(host: RecentHost, menu: HTMLElement, start: HTMLElement) {
  let expanded = false;

  const forget = async (id: string) => { await removeRecent(id); await fillStart(); };
  const clear = async () => { await clearRecent(); await fillStart(); };

  /** It could not be opened: say why, and offer to take it off the list. */
  function missing(e: RecentEntry, why: string): void {
    const remove = h('button', { type: 'button' }, t('Remove from list'));
    const keep = h('button', { type: 'button', autofocus: '' }, t('Keep it'));
    const dialog = h('dialog', { class: 'recent-missing', 'aria-label': t('Could not open the file') },
      h('h3', {}, e.name), h('p', {}, why), h('div', { class: 'recent-acts' }, keep, remove)) as HTMLDialogElement;
    keep.onclick = () => dialog.close();
    remove.onclick = () => { dialog.close(); void forget(e.id); };
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }

  async function reopen(e: RecentEntry): Promise<void> {
    try {
      // ask first, while the click still counts as the person's
      const access = { mode: e.kind === 'folder' ? 'readwrite' : 'read' } as const;
      const handle = e.handle as any;
      if (handle.queryPermission && await handle.queryPermission(access) !== 'granted' && await handle.requestPermission(access) !== 'granted') {
        return missing(e, t('The browser was not given access to it.'));
      }
      if (!host.confirmDiscard()) return;
      host.open(e.kind === 'folder' ? await openRecentFolder(e.handle as FileSystemDirectoryHandle, e.file) : await openRecentFile(e.handle as FileSystemFileHandle));
    } catch (error) {
      const name = (error as Error).name;
      if (name === 'NotFoundError') return missing(e, t('It has been moved, renamed or deleted.'));
      if (name === 'NotAllowedError' || name === 'SecurityError') return missing(e, t('The browser was not given access to it.'));
      host.toast((error as Error).message);
    }
  }

  const item = (e: RecentEntry, role?: string) => {
    const button = h('button', { type: 'button', class: 'recent-item', ...(role ? { role } : {}) }, icon(e.kind === 'folder' ? 'file' : 'open'), label(e));
    button.onclick = () => void reopen(e);
    return button;
  };

  async function read(): Promise<RecentEntry[]> {
    try { return await listRecent(); } catch { return []; }   // no local storage: no list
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
      const none = h('button', { type: 'button', role: 'menuitem', class: 'recent-clear' }, t('Clear list'));
      none.onclick = () => void clear();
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
    if (!list.length) return;
    const none = h('button', { type: 'button', class: 'recent-clear' }, t('Clear list'));
    none.onclick = () => void clear();
    start.append(h('div', { class: 'recent-head' }, h('h4', { id: 'start-recent-head' }, t('Open recent')), none),
      h('div', { class: 'recent-list', role: 'group', 'aria-labelledby': 'start-recent-head' }, ...list.map((e) => item(e))));
  }

  if (canRecent) void fillStart();
  return { fillMenu: () => canRecent ? fillMenu() : Promise.resolve(), fillStart: () => canRecent ? fillStart() : Promise.resolve() };
}
