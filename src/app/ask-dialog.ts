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
const watchers = new Set<(answered: Promise<boolean>) => void>();
/** Watch the questions that open from now on (the command box asks whether the person said no, #592). */
export function trackAsks(): { stop(): void; asked(): boolean; allYes(): Promise<boolean> } {
  const seen: Promise<boolean>[] = [];
  const watch = (p: Promise<boolean>) => { seen.push(p); };
  watchers.add(watch);
  return { stop: () => { watchers.delete(watch); }, asked: () => seen.length > 0, allYes: async () => (await Promise.all(seen)).every(Boolean) };
}
function open<T>(o: { title: string; text?: string | readonly string[]; ok: string | null; danger?: boolean; careful?: boolean; field?: { label: string; value: string; options?: readonly string[] }; extra?: readonly Node[]; detail?: string }, answer: (input: HTMLInputElement | null) => T, none: T): Promise<T> {
  return new Promise((resolve) => {
    const id = `ask-${++n}`;
    const input = o.field ? el('input', { type: 'text', id: `${id}-input`, 'data-ask-input': '' }) as HTMLInputElement : null;
    if (input) input.value = o.field!.value;
    const list = input && o.field!.options?.length ? el('datalist', { id: `${id}-list` }, ...o.field!.options.map((v) => el('option', { value: v }))) : null;
    if (list) input!.setAttribute('list', list.id);
    // careful: Cancel is the default (focused, so Enter answers it) and the other choice is not marked as the main one
    const cancel = el('button', { type: 'button', 'data-ask': 'cancel', ...(o.careful ? { class: 'primary' } : {}) }, o.ok === null ? t('Close') : t('Cancel'));     // nothing to cancel when it only says why
    const go = o.ok === null ? null : el('button', { type: 'submit', ...(o.careful ? {} : { class: o.danger ? 'primary danger' : 'primary' }), 'data-ask': 'ok' }, o.ok);
    const text = o.text === undefined ? [] : typeof o.text === 'string' ? [o.text] : o.text;
    const form = el('form', {}, el('h3', { id: `${id}-title` }, o.title),
      ...text.filter(Boolean).map((p) => el('p', {}, p)), ...(o.extra ?? []),
      ...(o.detail ? [el('p', { class: 'detail' }, o.detail)] : []),
      ...(input ? [el('label', { for: input.id }, o.field!.label), input, ...(list ? [list] : [])] : []),
      el('div', { class: 'actions' }, cancel, ...(go ? [go] : [])));
    const dialog = el('dialog', { class: 'sheet-dialog ask-dialog', 'aria-labelledby': `${id}-title`, 'data-ask-dialog': '' }, form);
    let result = none;
    for (const w of watchers) w(new Promise<boolean>((r) => dialog.addEventListener('close', () => r(result !== none), { once: true })));
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!go) return;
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
    if (input) { input.focus(); input.select(); } else (o.careful || !go ? cancel : go).focus();
  });
}

/** Ask for a name (or other text; `options` are offered as you type): the trimmed answer, or null when cancelled. */
export function askText(title: string, label: string, value = '', ok = t('OK'), options?: readonly string[], extra?: readonly Node[]): Promise<string | null> {
  return open({ title, ok, field: { label, value, options }, extra }, (i) => i!.value.trim(), null);
}

/** Ask yes or no: true when `ok` is pressed. `danger` marks a delete. */
export function askConfirm(title: string, text: string, ok: string, danger = false): Promise<boolean> {
  return open({ title, text, ok, danger }, () => true, false);
}

/** Ask yes or no with one message, as confirm() did (#592): its first paragraph is the title, the rest the text. */
export function askYes(message: string, ok = t('OK'), danger = false): Promise<boolean> {
  const [title = '', ...rest] = message.split('\n\n');
  return askConfirm(title, rest.join('\n\n'), ok, danger);
}

/** Offer a safe way on after something failed (#714): `ok` is the main choice and has the focus. `detail`: a
 *  technical line in small print. True when `ok` is pressed. */
export function askOffer(title: string, text: readonly string[], ok: string, detail?: string): Promise<boolean> {
  return open({ title, text, ok, detail }, () => true, false);
}

/** Ask before a step that is risky to take (#647): Cancel is the default and `ok` the second, non-default choice;
 *  `ok` null offers Cancel alone, so the dialog only says why. `text`: its paragraphs; `detail`: a technical line in
 *  small print under them (#703). True when `ok` is pressed. */
export function askCareful(title: string, text: readonly string[], ok: string | null, detail?: string): Promise<boolean> {
  return open({ title, text, ok, careful: true, detail }, () => true, false);
}

/** Ask which of `choices` (#693): the chosen value, or null when cancelled. The first is chosen to begin with; a
 *  choice's `note` is said under it. */
export function askChoice(title: string, text: string | readonly string[], choices: readonly { value: string; label: string; note?: string }[], ok: string): Promise<string | null> {
  const name = `ask-choice-${++n}`;
  const radios = choices.map((c, i) => {
    const r = el('input', { type: 'radio', name, value: c.value, 'data-ask-choice': c.value }) as HTMLInputElement;
    r.checked = i === 0;
    return el('label', { class: 'ask-choice' }, r, ' ', c.label, ...(c.note ? [el('small', { class: 'muted' }, c.note)] : []));
  });
  const list = el('fieldset', { class: 'ask-choices' }, ...radios);
  return open({ title, text, ok, extra: [list] }, () => list.querySelector<HTMLInputElement>('input:checked')?.value ?? null, null);
}

/** A list with a tick box each (#774): the ticked values, or null when cancelled. A row with `off` set cannot be
 *  ticked; its `note` says why, or what the row is. */
export function askTicks(title: string, text: readonly string[], rows: readonly { value: string; label: string; note?: string; ticked: boolean; off?: boolean }[], ok: string): Promise<string[] | null> {
  const boxes = rows.map((r) => {
    const b = el('input', { type: 'checkbox', value: r.value, 'data-ask-tick': r.value }) as HTMLInputElement;
    b.checked = r.ticked && !r.off;
    b.disabled = !!r.off;
    return el('label', { class: 'ask-choice' }, b, ' ', r.label, ...(r.note ? [el('small', { class: 'muted' }, r.note)] : []));
  });
  const list = el('fieldset', { class: 'ask-choices' }, ...boxes);
  const set = (on: boolean) => {
    for (const b of list.querySelectorAll<HTMLInputElement>('input:enabled')) b.checked = on;
    list.dispatchEvent(new Event('change'));
  };
  const all = el('button', { type: 'button', 'data-ask': 'all' }, t('All')), none = el('button', { type: 'button', 'data-ask': 'none' }, t('None|ticks'));
  all.onclick = () => set(true);
  none.onclick = () => set(false);
  const answered = open({ title, text, ok, extra: [el('div', { class: 'ask-ticks-all' }, all, none), list] }, () => [...list.querySelectorAll<HTMLInputElement>('input:checked')].map((b) => b.value), null);
  const go = document.querySelector<HTMLButtonElement>('dialog[data-ask-dialog] [data-ask=ok]')!;
  const tell = () => { go.disabled = !list.querySelector('input:checked'); };
  list.addEventListener('change', tell);
  tell();
  return answered;
}
