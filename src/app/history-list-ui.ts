// History (#757): one place for going back, behind the button beside Undo and Redo, or a right click or long press on
// either. This session: its steps (#583); choosing one goes there by ordinary undo or redo, in one move. Since saving:
// how much is not saved, and Changes. Earlier versions: the newest saved ones (#424), and all of them in their dialog.
import type { Editor } from './editor.ts';
import { ago, historyRows, sinceSaving, summary, type Row } from './history-list.ts';
import { t } from './i18n.ts';
import { safeBox } from './safe-area.ts';
import { versionsFor } from './versions-store.ts';
import { versionTime, versionTitle } from './versions-words.ts';

const HOLD_MS = 500;
/** How many saved versions are listed here; the dialog has them all. */
const NEWEST = 3;

export interface HistoryList {
  open(from: HTMLElement): void;
  close(): void;
}
export interface HistoryHost {
  /** put the pointer and the tool to rest before the house changes under them */
  settle(): void;
  /** the dialog of all versions, at one of them */
  version(id: string): void;
}

export function mountHistoryList(ed: Editor, host: HistoryHost): HistoryList {
  const one = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const undo = one<HTMLButtonElement>('#undo'), redo = one<HTMLButtonElement>('#redo');
  const main = one<HTMLButtonElement>('#undo-list-button'), pop = one('#undo-list');
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  document.body.append(pop);
  const part = (name: string) => pop.querySelector<HTMLElement>(`:scope > .hl-${name}`)!;
  const session = part('session'), saving = part('saving'), versions = part('versions');
  const list = session.querySelector('ol')!, foot = session.querySelector<HTMLElement>('.hl-summary')!;
  const note = (of: HTMLElement, text: string) => { of.querySelector('.hl-note')!.textContent = text; };

  let back: HTMLElement = main;
  let rows: Row[] = [];
  let opened = 0, asked = 0;

  const items = () => [...list.querySelectorAll('button')];
  const focusRow = (b: HTMLButtonElement | undefined) => {
    if (!b) return;
    for (const o of items()) o.tabIndex = o === b ? 0 : -1;
    b.focus();
  };

  function render(): void {
    const held = (document.activeElement as HTMLElement | null)?.dataset.pos;
    const inside = list.contains(document.activeElement);
    rows = historyRows(ed.history, ed.doc!.toString(), ed.savedSource);
    const steps = ed.history.canUndo || ed.history.canRedo;
    list.hidden = foot.hidden = !steps;
    note(session, steps ? t('Choose a step to go back or forward to it.') : t('Nothing has been changed since the house was opened.'));
    saving.classList.toggle('none', !ed.history.canUndo);
    note(saving, sinceSaving(rows, ed.savedSource !== null, ed.dirty));
    const now = Date.now();
    list.replaceChildren(...rows.map((row) => {
      const what = summary(rows, row.pos);
      const b = el('button', { type: 'button', 'data-pos': String(row.pos), 'aria-description': what, class: row.place });
      b.tabIndex = -1;
      if (row.place === 'now') b.setAttribute('aria-current', 'step');
      b.append(el('span', { class: 'hl-label' }, row.label));
      // commas are for the reader that says the row as one name
      const extra = (cls: string, text: string) => b.append(el('span', { class: 'hl-sr' }, ', '), el('span', { class: cls }, text));
      if (row.at !== undefined) extra('hl-when', ago(row.at, now));
      if (row.place === 'now') extra('hl-tag', t('Now'));
      if (row.saved) extra('hl-tag hl-saved', t('Saved'));
      if (row.place === 'undone') extra('hl-sr', t('undone'));
      const show = () => { foot.textContent = what; };
      b.onfocus = show;
      b.onpointerenter = show;
      b.onclick = () => go(row.pos);
      const li = el('li');
      li.append(b);
      return li;
    }));
    const current = items().find((b) => b.getAttribute('aria-current')) ?? items()[0];
    const kept = items().find((b) => b.dataset.pos === held);
    foot.textContent = summary(rows, Number(current!.dataset.pos));
    for (const b of items()) b.tabIndex = b === (kept ?? current) ? 0 : -1;
    if (inside) focusRow(kept ?? current);
  }

  /** The newest saved versions, or in words why there are none. Reads only, and only while this is open. */
  async function fillVersions(): Promise<void> {
    const mine = ++asked, ul = versions.querySelector('ul')!, source = ed.source;
    ul.replaceChildren();
    note(versions, t('Reading…'));
    let text = '', found: HTMLElement[] = [], none = false;
    try {
      const has = source && await versionsFor(source);
      if (has && 'why' in has) { text = has.why; none = true; }
      else if (has) {
        const entries = await has.store.list();
        text = entries.length ? t('Saved copies of the whole house. Opening one leaves the house as it is.') : t('No versions yet.');
        found = entries.slice(0, NEWEST).map((entry) => {
          const b = el('button', { type: 'button', 'data-version': entry.id });
          b.append(el('span', { class: 'hl-label' }, versionTitle(entry)), el('span', { class: 'hl-sr' }, ', '), el('span', { class: 'hl-when' }, versionTime(entry.at)));
          b.onclick = () => host.version(entry.id);
          const li = el('li');
          li.append(b);
          return li;
        });
      }
    } catch (e) { text = t('Could not read the versions: {n}', { n: (e as Error).message }); }
    if (mine !== asked) return;
    note(versions, text);
    versions.classList.toggle('none', none);
    ul.replaceChildren(...found);
  }

  function place(from: HTMLElement): void {
    const r = from.getBoundingClientRect(), safe = safeBox();
    pop.style.top = `${Math.round(r.bottom + 4)}px`;
    pop.style.left = `${Math.round(Math.max(safe.left + 8, Math.min(r.left - 40, safe.right - pop.offsetWidth - 8)))}px`;
    pop.style.maxHeight = `${Math.round(Math.max(160, safe.bottom - r.bottom - 12))}px`;
  }

  function open(from: HTMLElement): void {
    if (!ed.doc) return;
    back = from;
    opened = ed.session;
    pop.hidden = false;
    pop.scrollTop = 0;
    main.setAttribute('aria-expanded', 'true');
    render();
    void fillVersions();
    place(main.offsetWidth ? main : from);      // a phone has no History button in the bar
    const current = items().find((b) => b.getAttribute('aria-current'));
    if (list.hidden) pop.focus();                // nothing has been changed: Tab goes on to the versions
    else {
      focusRow(current);
      current?.scrollIntoView({ block: 'nearest' });
    }
  }

  /** What takes the focus when Undo or Redo has nothing left to do: History, or the other of the two. */
  const standIn = () => (main.offsetWidth ? main : back === undo ? redo : undo);

  function close(focus = pop.contains(document.activeElement)): void {
    if (pop.hidden) return;
    pop.hidden = true;
    asked++;
    main.setAttribute('aria-expanded', 'false');
    if (focus) {
      // the button it came from may have nothing left to do
      const to = (back as HTMLButtonElement).disabled ? standIn() : back;
      to.focus();
    }
  }

  function go(pos: number): void {
    const cur = rows.find((r) => r.place === 'now')!.pos;
    close(true);
    if (pos === cur) return;
    host.settle();
    if (pos < cur) ed.undo(cur - pos); else ed.redo(pos - cur);
    if ((back as HTMLButtonElement).disabled) standIn().focus();
  }

  main.onclick = () => (pop.hidden ? open(main) : close(true));
  // the two dialogs: this gives way first, so that closing them returns the focus to where it was opened from
  pop.addEventListener('click', (e) => { if ((e.target as Element).closest('.hl-saving button, .hl-versions button')) close(true); }, true);

  // a right click, the Menu key or a long press on Undo and Redo
  for (const button of [undo, redo]) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let held = false;
    const stop = () => { if (timer) clearTimeout(timer); timer = null; };
    button.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (timer) held = true;           // a touch browser's own long press: its click must not undo
      stop();
      open(button);
    });
    button.addEventListener('pointerdown', (e) => {
      held = false;
      stop();
      if (e.button === 0) timer = setTimeout(() => { timer = null; held = true; open(button); }, HOLD_MS);
    });
    for (const end of ['pointerup', 'pointerleave', 'pointercancel']) button.addEventListener(end, stop);
    button.addEventListener('keydown', () => { held = false; });      // a hold let go elsewhere leaves no click behind
    button.addEventListener('click', (e) => { if (held) { held = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  }

  pop.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey) return;          // undo, redo and save work with the list open
    e.stopPropagation();                         // the arrows are the list's, not the camera's
    if (e.key === 'Escape') { e.preventDefault(); return close(true); }
    if (e.key === 'Tab') {                       // through the parts, and past the last one to what follows the button it came from
      const stops = [...pop.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.tabIndex >= 0 && b.offsetParent !== null);
      if (!stops.length || document.activeElement === stops.at(e.shiftKey ? 0 : -1) || (e.shiftKey && document.activeElement === pop)) close(true);
      return;
    }
    if (!list.contains(document.activeElement)) return;
    const all = items(), i = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1
      : e.key === 'PageDown' ? i + 8 : e.key === 'PageUp' ? i - 8 : null;
    if (to !== null) { e.preventDefault(); focusRow(all[Math.max(0, Math.min(all.length - 1, to))]); }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && ![pop, main, undo, redo].some((o) => o.contains(e.target as Node))) close(false);
  }, true);
  window.addEventListener('resize', () => close());

  const enable = () => { main.disabled = !ed.doc; };
  ed.on((what) => {
    enable();
    if (pop.hidden) return;
    if (ed.session !== opened || !ed.doc) close();
    else if (what === 'doc' || what === 'status') render();
  });
  enable();
  return { open, close: () => close() };
}
