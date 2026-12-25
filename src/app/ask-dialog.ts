// The editor's own small question dialogs (#549): a name to type, or a yes/no, in place of the browser's prompt() and
// confirm() (which block the page, can't be styled or translated and are switched off in some embeds). A modal
// <dialog>; Escape or Cancel answers null (or false). Keys typed in it stay out of the editor's shortcuts.

import { t } from './i18n.ts';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}

let n = 0;
function open<T>(o: { title: string; text?: string; ok: string; danger?: boolean; field?: { label: string; value: string; options?: readonly string[] } }, answer: (input: HTMLInputElement | null) => T, none: T): Promise<T> {
  return new Promise((resolve) => {
    const id = `ask-${++n}`;
    const input = o.field ? el('input', { type: 'text', id: `${id}-input`, 'data-ask-input': '' }) as HTMLInputElement : null;
    if (input) input.value = o.field!.value;
    const list = input && o.field!.options?.length ? el('datalist', { id: `${id}-list` }, ...o.field!.options.map((v) => el('option', { value: v }))) : null;
    if (list) input!.setAttribute('list', list.id);
    const cancel = el('button', { type: 'button', 'data-ask': 'cancel' }, t('Cancel'));
    const go = el('button', { type: 'submit', class: o.danger ? 'primary danger' : 'primary', 'data-ask': 'ok' }, o.ok);
    const form = el('form', {}, el('h3', { id: `${id}-title` }, o.title),
      ...(o.text ? [el('p', {}, o.text)] : []),
      ...(input ? [el('label', { for: input.id }, o.field!.label), input, ...(list ? [list] : [])] : []),
      el('div', { class: 'actions' }, cancel, go));
    const dialog = el('dialog', { class: 'sheet-dialog ask-dialog', 'aria-labelledby': `${id}-title`, 'data-ask-dialog': '' }, form);
    let result = none;
    form.onsubmit = (e) => {
      e.preventDefault();
      if (input && !input.value.trim()) { input.focus(); return; }
      result = answer(input);
      dialog.close();
    };
    cancel.onclick = () => dialog.close();
    dialog.onkeydown = (e) => e.stopPropagation();
    dialog.onkeyup = (e) => e.stopPropagation();
    dialog.onclose = () => { dialog.remove(); resolve(result); };
    document.body.append(dialog);
    dialog.showModal();
    if (input) { input.focus(); input.select(); } else go.focus();
  });
}

/** Ask for a name (or other text; `options` are offered as you type): the trimmed answer, or null when cancelled. */
export function askText(title: string, label: string, value = '', ok = t('OK'), options?: readonly string[]): Promise<string | null> {
  return open({ title, ok, field: { label, value, options } }, (i) => i!.value.trim(), null);
}

/** Ask yes or no: true when `ok` is pressed. `danger` marks a delete. */
export function askConfirm(title: string, text: string, ok: string, danger = false): Promise<boolean> {
  return open({ title, text, ok, danger }, () => true, false);
}
