// The undo history list (#583): the arrow beside Undo, or a right click or long press on Undo or Redo, shows this
// session's steps; choosing one goes there by ordinary undo or redo, in one move.
import type { Editor } from './editor.ts';
import { ago, historyRows, summary, type Row } from './history-list.ts';
import { t } from './i18n.ts';

const HOLD_MS = 500;

export interface HistoryList {
  open(from: HTMLElement): void;
  close(): void;
}

/** `settle`: put the pointer and the tool to rest before the house changes under them. */
export function mountHistoryList(ed: Editor, settle: () => void): HistoryList {
  const undo = document.getElementById('undo') as HTMLButtonElement;
  const redo = document.getElementById('redo') as HTMLButtonElement;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
  };

  const arrow = el('button', { id: 'undo-list-button', type: 'button', class: 'ghost icon-btn', 'aria-haspopup': 'dialog', 'aria-expanded': 'false',
    'aria-controls': 'undo-list', 'aria-label': t('Undo history'), title: t('Undo history: go back to any step') });
  arrow.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-down"/></svg>';
  undo.after(arrow);

  const pop = el('div', { id: 'undo-list', class: 'menu', role: 'dialog', 'aria-labelledby': 'undo-list-title' });
  pop.hidden = true;
  const note = el('p', { class: 'hl-note' }, t('Steps of this session. Saved copies of the house are under Earlier versions in the File menu.'));
  const list = el('ol');
  const foot = el('p', { class: 'hl-summary', 'aria-hidden': 'true' });
  pop.append(el('strong', { id: 'undo-list-title' }, t('Undo history')), note, list, foot);
  document.body.append(pop);

  let back: HTMLElement = arrow;
  let rows: Row[] = [];
  let session = 0;

  const items = () => [...list.querySelectorAll('button')];
  const focusRow = (b: HTMLButtonElement | undefined) => {
    if (!b) return;
    for (const o of items()) o.tabIndex = o === b ? 0 : -1;
    b.focus();
  };

  function render(): void {
    const held = (document.activeElement as HTMLElement | null)?.dataset.pos;
    const inside = pop.contains(document.activeElement);
    rows = historyRows(ed.history, ed.doc!.toString(), ed.savedSource);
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

  function place(from: HTMLElement): void {
    const r = from.getBoundingClientRect();
    pop.style.top = `${Math.round(r.bottom + 4)}px`;
    pop.style.left = `${Math.round(Math.max(8, Math.min(r.left - 40, window.innerWidth - pop.offsetWidth - 8)))}px`;
    pop.style.maxHeight = `${Math.round(Math.max(160, window.innerHeight - r.bottom - 12))}px`;
  }

  function open(from: HTMLElement): void {
    if (!ed.doc || (!ed.history.canUndo && !ed.history.canRedo)) return;
    back = from;
    session = ed.session;
    pop.hidden = false;
    arrow.setAttribute('aria-expanded', 'true');
    render();
    place(arrow.offsetWidth ? arrow : from);      // on a narrow touch screen there is no arrow
    const current = items().find((b) => b.getAttribute('aria-current'));
    focusRow(current);
    current?.scrollIntoView({ block: 'nearest' });
  }

  /** What takes the focus when Undo or Redo has nothing left to do: the arrow, or the other of the two. */
  const standIn = () => (arrow.offsetWidth ? arrow : back === undo ? redo : undo);

  function close(focus = pop.contains(document.activeElement)): void {
    if (pop.hidden) return;
    pop.hidden = true;
    arrow.setAttribute('aria-expanded', 'false');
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
    settle();
    if (pos < cur) ed.undo(cur - pos); else ed.redo(pos - cur);
    if ((back as HTMLButtonElement).disabled) standIn().focus();
  }

  arrow.onclick = () => (pop.hidden ? open(arrow) : close(true));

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
    const all = items(), i = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1
      : e.key === 'PageDown' ? i + 8 : e.key === 'PageUp' ? i - 8 : null;
    if (to !== null) { e.preventDefault(); focusRow(all[Math.max(0, Math.min(all.length - 1, to))]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.key === 'Tab') close(true);       // and on to what follows the button it came from
  });
  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && ![pop, arrow, undo, redo].some((o) => o.contains(e.target as Node))) close(false);
  }, true);
  window.addEventListener('resize', () => close());

  const enable = () => { arrow.disabled = !ed.history.canUndo && !ed.history.canRedo; };
  ed.on((what) => {
    enable();
    if (pop.hidden) return;
    if (ed.session !== session || !ed.doc || arrow.disabled) close();
    else if (what === 'doc' || what === 'status') render();
  });
  enable();
  return { open, close: () => close() };
}
