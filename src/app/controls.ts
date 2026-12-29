// Shared property controls (#207): a text or number field with a unit, a "Mixed" state for several or no
// values, inline errors that are announced, a material swatch, a searchable menu (an ARIA combobox) and
// keeping the keyboard focus across a re-render. Inspectors (panel-*.ts) and the option bar use these.
// Fields return their nodes side by side (no wrapper), so the panel's row layout styles them as before.
// An invalid value is never committed: it stays in the field with the message beside it.

import { displayUnits, fieldLength, fieldUnit, showLength } from '../core/display-units.ts';
import { plainRefusal } from './refusals.ts';
import { confirmedRefusal } from '../core/certainty.ts';
import { t } from './i18n.ts';
import { lengthInput } from './length-input.ts';
import type { StepKind } from './field-step.ts';

/** Several values that differ (multiple selection). */
export const MIXED: unique symbol = Symbol('mixed');
export type FieldValue = string | number | null | undefined | typeof MIXED;

/** What a field shows: a mixed or absent value is an empty field with a placeholder. */
export function fieldState(value: FieldValue, placeholder = ''): { text: string; placeholder: string; state: 'set' | 'absent' | 'mixed' } {
  if (value === MIXED) return { text: '', placeholder: t('Mixed'), state: 'mixed' };
  if (value === undefined || value === null || value === '') return { text: '', placeholder, state: 'absent' };
  return { text: String(value), placeholder, state: 'set' };
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };
/** `ambiguousAbove`: a unitless length over this many metres is refused as a likely cm or mm (default 50). */
export interface NumberRule { unit?: string; min?: number; max?: number; required?: boolean; ambiguousAbove?: number }

/** The least a size of the house may be, by its key (or a place in a `size` list); undefined for what may be below
 *  zero (a height above the ground, a place) or is no size (#544). */
export function leastSize(key: string | number | undefined, of?: string | number): number | undefined {
  if (of === 'size' && typeof key === 'number') return 0.001;
  if (['width', 'height', 'thickness', 'door.height'].includes(String(key))) return 0.001;
  return ['sill', 'head', 'wall', 'outer_wall', 'door_height', 'door_width', 'window_width', 'cut', 'slab', 'knee'].includes(String(key)) ? 0 : undefined;
}

/** Why a commit was refused. `revert` also puts the old value back in the field. */
export type Refusal = string | { message: string; revert: true };

/** What a field's commit returns after `ed.edit`: nothing when it went through, else why not. A change to a
 *  confirmed measurement (#362) also puts the old value back. */
export function editRefusal(ed: { refusal: string }, ok: boolean): Refusal | undefined {
  if (ok) return;
  const confirmed = confirmedRefusal(ed.refusal);
  return confirmed ? { message: confirmed, revert: true } : ed.refusal || t('The change was not applied');
}

/** A typed number. Metres take units ("90 cm") and a decimal comma; degrees a trailing °. Empty is null. */
export function readNumber(text: string, o: NumberRule = {}): Parsed<number | null> {
  const s0 = text.trim();
  if (!s0) return o.required ? { ok: false, message: t('Enter a number') } : { ok: true, value: null };
  let n: number;
  if (o.unit === 'm') {
    const r = lengthInput(s0, { signed: true, ambiguousAbove: o.ambiguousAbove });
    if (!r.ok) return { ok: false, message: r.message };
    n = r.metres;
  } else {
    const s = (o.unit === '°' ? s0.replace(/\s*°$/, '') : s0).replace(',', '.').replace('−', '-');
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return { ok: false, message: t('"{text}" is not a number', { text: s0 }) };
    n = Number(s);
  }
  const converted = o.unit === 'm' && displayUnits() !== 'm';       // #474: the limit in the units shown
  const u = converted ? '' : o.unit ? (o.unit === '°' ? '°' : ` ${o.unit}`) : '', limit = (v: number) => (converted ? showLength(v) : v);
  if (o.min !== undefined && n < o.min) return { ok: false, message: t('At least {min}{u}', { min: limit(o.min), u }) };
  if (o.max !== undefined && n > o.max) return { ok: false, message: t('At most {max}{u}', { max: limit(o.max), u }) };
  return { ok: true, value: n };
}

let errorCount = 0;

/** How to say something beside a field's input, for what puts a value there from outside (field-copy.ts). */
export const fieldError = new WeakMap<HTMLInputElement, (message: string) => void>();

/** The inline message for `input`: set('') clears it. role=alert, so a new message is read out. */
export function inlineError(input: HTMLElement): { el: HTMLElement; set(message: string): void } {
  const el = document.createElement('span');
  el.className = 'ctl-error';
  el.id = `ctl-error-${++errorCount}`;
  el.setAttribute('role', 'alert');
  return {
    el,
    set(message) {
      message &&= plainRefusal(message);
      if (el.textContent !== message) el.textContent = message;
      if (message) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', el.id); }
      else { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); }
    },
  };
}

export interface FieldOptions<T> {
  id?: string; name?: string; label: string; value: FieldValue; placeholder?: string; unit?: string;
  inputMode?: string; size?: number;
  parse: (text: string) => Parsed<T>;
  /** Step it with the arrow keys and the wheel (field-step.ts); min and max are its limits there. */
  step?: StepKind; min?: number; max?: number;
  /** Apply a valid value. A returned refusal shows beside the field. */
  commit: (value: T, text: string) => Refusal | void;
}
export interface Field {
  input: HTMLInputElement; nodes: HTMLElement[]; error(message: string): void;
  /** Show a value set from elsewhere; it counts as committed, so picking the earlier one again commits. */
  set(value: string): void;
}

/** A length in metres as a field shows it in the chosen units (#474); anything else, and metres mode, as it is. */
export function lengthText(v: FieldValue, unit?: string): FieldValue {
  if (unit !== 'm' || displayUnits() === 'm' || (typeof v !== 'string' && typeof v !== 'number') || v === '' || !Number.isFinite(Number(v))) return v;
  return fieldLength(Number(v));
}

/** A text field that commits on change (Enter, Tab, leaving it); Escape puts the file's value back. */
export function textField<T>(o: FieldOptions<T>): Field {
  const input = document.createElement('input');
  input.type = 'text';
  if (o.id) input.id = o.id;
  if (o.name) input.name = o.name;
  input.setAttribute('aria-label', o.label);
  if (o.inputMode) input.inputMode = o.inputMode;
  if (o.size) input.size = o.size;
  if (o.step) {
    input.dataset.step = o.step;
    if (o.min !== undefined) input.dataset.min = String(o.min);
    if (o.max !== undefined) input.dataset.max = String(o.max);
  }
  const shown = (v: FieldValue) => lengthText(v, o.unit);
  const s = fieldState(shown(o.value), shown(o.placeholder) as string | undefined);
  input.value = s.text;
  input.placeholder = s.placeholder;
  input.dataset.state = s.state;
  const error = inlineError(input);
  fieldError.set(input, error.set);
  let committed = s.text;
  input.addEventListener('input', () => { if (input.value === committed || o.parse(input.value).ok) error.set(''); });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || input.value === committed) return;
    e.preventDefault();
    e.stopPropagation();
    input.value = committed;
    error.set('');
  });
  input.onchange = () => {
    if (input.value === committed) return error.set('');
    const r = o.parse(input.value);
    if (!r.ok) return error.set(r.message);
    error.set('');
    const before = committed;
    committed = input.value;              // the commit may re-render and remove this field
    const refused = o.commit(r.value, o.unit === 'm' && displayUnits() !== 'm' && typeof r.value === 'number' ? String(r.value) : input.value);
    if (typeof refused === 'string') { committed = before; error.set(refused); }
    else if (refused) {
      committed = input.value = before;
      error.set(refused.message);
      input.removeAttribute('aria-invalid');            // the value shown is the file's again
    }
  };
  const unit = o.unit ? document.createElement('span') : null;
  if (unit) { unit.className = 'unit'; unit.textContent = o.unit === 'm' ? fieldUnit() : o.unit!; }
  const set = (v: string) => { committed = input.value = shown(v) as string; input.dataset.state = v ? 'set' : 'absent'; error.set(''); };
  return { input, nodes: [input, ...(unit ? [unit] : []), error.el], error: error.set, set };
}

/** A number with a unit ("m", "°", ""). Empty commits null, unless `required`. */
export function numberField(o: Omit<FieldOptions<number | null>, 'parse'> & NumberRule): Field {
  const step: StepKind = o.unit === 'm' ? 'length' : o.unit === '°' ? '°' : 'count';
  const field = textField({ inputMode: 'decimal', step, ...o, parse: (t) => readNumber(t, o) }), input = field.input;
  // what can be copied from it and pasted into it (#335): the value as the file has it, set or inherited
  input.dataset.copy = o.unit === 'm' ? 'length' : o.unit === '°' ? 'angle' : 'number';
  if (o.unit && o.unit !== 'm' && o.unit !== '°') input.dataset.copyUnit = o.unit;
  input.dataset.copyShown = input.value || input.placeholder;
  const exact = String(input.value ? o.value : o.placeholder ?? '').trim();
  if (exact && Number.isFinite(Number(exact))) input.dataset.copyValue = exact;
  return field;
}

/** A colour chip for a material. Mixed is striped, none is dashed. */
export function swatch(color: string | typeof MIXED | undefined): HTMLElement {
  const el = document.createElement('span');
  el.className = 'swatch';
  el.setAttribute('aria-hidden', 'true');
  if (color === MIXED) el.classList.add('mixed');
  else if (!color || color === 'transparent') el.classList.add('none');
  else el.style.background = color;
  return el;
}

export interface MenuItem { value: string; label: string; color?: string; keywords?: string; /** its names in the other languages, as good to type as the label */ aka?: string[]; /** shown faintly after the label */ hint?: string }

/** Whether `hay` has the typed word: anywhere in it, but one or two letters only at the start of a word ("ek" is oak,
 *  not "fasadbeklädnad"). Both in lower case. */
export function hasWord(hay: string, word: string): boolean {
  if (word.length > 2) return hay.includes(word);
  for (let i = hay.indexOf(word); i >= 0; i = hay.indexOf(word, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(hay[i - 1]!)) return true;
  return false;
}

/** Items holding every word typed: the one with exactly that value first, then those whose label is, starts with or has the text. */
export function filterItems<I extends MenuItem>(items: I[], query: string): I[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const words = q.split(/\s+/);
  const hit = items.filter((i) => { const t = `${i.label} ${i.value} ${i.aka?.join(' ') ?? ''} ${i.keywords ?? ''}`.toLowerCase(); return words.every((w) => hasWord(t, w)); });
  const rank = (l: string) => (l === q ? 1 : l.startsWith(q) ? 2 : l.includes(q) ? 3 : 4);
  const first = (i: I) => (i.value.toLowerCase() === q ? 0 : Math.min(...[i.label, ...(i.aka ?? [])].map((l) => rank(l.toLowerCase()))));
  return hit.sort((a, b) => first(a) - first(b));
}

export interface SearchMenuOptions {
  id: string; label: string; value: string | typeof MIXED; size?: number; placeholder?: string;
  /** A function is asked again each time the list opens. */
  items: MenuItem[] | (() => MenuItem[]);
  /** Refuse typed text that is not an item (a message), or accept it (''). Default: items only. */
  check?: (text: string) => string;
  /** Show an item by its label, not its value. Its value can still be typed; `commit` always gets the value. */
  named?: boolean;
  commit: (value: string) => Refusal | void;
  /** True while more words to search by are on their way: `again` when they are here (lang/pack.ts swedishComing). */
  coming?: (who: object, again: () => void) => boolean;
}

/** What a named field shows for a value: the item's label, with the value after it when the label alone could mean
 *  another item. A value that is no item (a colour) shows as it is. */
export function itemText(items: MenuItem[], value: string): string {
  const item = items.find((i) => i.value === value);
  if (!item) return value;
  const l = item.label.toLowerCase();
  const shared = items.some((i) => i !== item && (i.label.toLowerCase() === l || i.value.toLowerCase() === l));
  return shared ? `${item.label} (${value})` : item.label;
}

/** The value behind a text in a named field: an item's value, or its shown text in any case; else the text. */
export function itemValue(items: MenuItem[], text: string): string {
  if (items.some((i) => i.value === text)) return text;
  const q = text.toLowerCase();
  return items.find((i) => itemText(items, i.value).toLowerCase() === q)?.value ?? text;
}

/** A field with a list that filters as you type: arrows move, Enter picks, Escape closes (ARIA combobox). */
export function searchMenu(o: SearchMenuOptions): Field {
  const list = document.createElement('ul');
  list.className = 'ctl-list';
  list.id = `${o.id}-list`;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', o.label);
  list.hidden = true;
  const items = () => (typeof o.items === 'function' ? o.items() : o.items);
  const known = (t: string) => items().some((i) => i.value === t);
  const textOf = (v: string) => (o.named ? itemText(items(), v) : v);
  const valueOf = (text: string) => (o.named ? itemValue(items(), text.trim()) : text.trim());
  const field = textField<string>({
    id: o.id, label: o.label, value: typeof o.value === 'string' ? textOf(o.value) : o.value, size: o.size, placeholder: o.placeholder,
    parse: (typed) => {
      const v = valueOf(typed);
      const message = known(v) ? '' : o.check ? o.check(v) : t('No such choice: "{v}"', { v });
      return message ? { ok: false, message } : { ok: true, value: v };
    },
    commit: (v) => {
      const typed = input.value, refused = o.commit(v);
      // a typed key becomes the name, unless the commit itself set the field
      if (o.named && !refused && input.value === typed) field.set(textOf(v));
      return refused;
    },
  });
  const input = field.input;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');
  input.autocomplete = 'off';
  let shown: MenuItem[] = [], active = -1;

  const mark = () => {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
    const li = list.children[active] as HTMLElement | undefined;
    if (li) { input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
  };
  // The list is a popover: the top layer, so no scrolling or floating bar round the field clips it. It opens
  // below the field, or above it when there is more room there.
  list.popover = 'manual';
  const place = (e?: Event) => {
    if (e?.target === list) return;
    const r = input.getBoundingClientRect(), below = innerHeight - r.bottom - 8, above = r.top - 8;
    const up = below < Math.min(190, list.scrollHeight + 2) && above > below;
    list.style.maxHeight = `${Math.min(190, up ? above : below)}px`;
    list.style.minWidth = `${r.width}px`;
    list.style.left = `${Math.max(4, Math.min(r.right - list.offsetWidth, innerWidth - list.offsetWidth - 4))}px`;
    list.style.top = `${up ? r.top - 2 - list.offsetHeight : r.bottom + 2}px`;
  };
  const close = () => {
    removeEventListener('scroll', place, true);
    removeEventListener('resize', place);
    if (list.matches(':popover-open')) list.hidePopover();
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const pick = (value: string) => {
    close();
    input.value = textOf(value);
    input.onchange!(new Event('change'));
  };
  const open = (query: string) => {
    // what the arrows have reached stays; a list opened by typing is searched again
    const waits = !!query.trim() && !!o.coming?.(list, () => { if (!list.hidden && active <= 0 && input.value === query) open(query); });
    shown = filterItems(items(), query);
    const current = valueOf(input.value);
    list.replaceChildren(...shown.map((item, i) => {
      const li = document.createElement('li');
      li.id = `${o.id}-opt-${i}`;
      li.setAttribute('role', 'option');
      li.dataset.value = item.value;
      if (item.color !== undefined) li.append(swatch(item.color));
      li.append(item.label);
      if (item.hint) {
        const hint = document.createElement('small');
        hint.textContent = item.hint;
        li.append(hint);
      }
      if (item.value === current) li.classList.add('current');
      li.onclick = () => pick(item.value);
      return li;
    }));
    if (!shown.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.setAttribute('role', 'presentation');
      li.textContent = waits ? t('Searching…') : t('No matches');
      list.append(li);
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (!list.matches(':popover-open')) list.showPopover();
    place();
    addEventListener('scroll', place, true);
    addEventListener('resize', place);
    active = query ? (shown.length ? 0 : -1) : shown.findIndex((i) => i.value === current);
    mark();
  };

  list.onpointerdown = (e) => e.preventDefault();          // the field keeps the focus
  // the text is selected, so typing replaces it and filters the whole list (#356)
  input.addEventListener('click', () => { if (list.hidden) { input.select(); open(''); } });
  input.addEventListener('input', () => open(input.value));
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      if (list.hidden) return open('');
      if (!shown.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      active = active < 0 ? (step > 0 ? 0 : shown.length - 1) : (active + step + shown.length) % shown.length;
      mark();
    } else if (e.key === 'Enter' && !list.hidden && active >= 0) {
      e.preventDefault();
      e.stopPropagation();
      pick(shown[active]!.value);
    } else if (e.key === 'Enter' && !list.hidden && !shown.length) {
      close();                                             // the message is under the list, maybe below the panel's edge (#717)
      requestAnimationFrame(() => field.nodes.at(-1)!.scrollIntoView({ block: 'nearest' }));
    } else if (e.key === 'Escape' && !list.hidden) {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  }, { capture: true });

  const wrap = document.createElement('span');
  wrap.className = 'ctl-menu';
  wrap.append(input, list);
  return { input, nodes: [wrap, ...field.nodes.slice(1)], error: field.error, set: (v) => field.set(textOf(v)) };
}

// --- keyboard focus across a re-render -----------------------------------------------------------------

/** A selector that finds "the same" control after its container is rebuilt, or null. */
export function focusKey(el: Element): string | null {
  const q = (v: string) => `"${v.replace(/["\\]/g, '\\$&')}"`;
  if (el.id) return `[id=${q(el.id)}]`;
  const tag = el.tagName.toLowerCase();
  for (const a of ['name', 'aria-label']) { const v = el.getAttribute(a); if (v) return `${tag}[${a}=${q(v)}]`; }
  const value = el.getAttribute('data-value'), group = el.parentElement?.id;
  if (value !== null && group) return `[id=${q(group)}] > [data-value=${q(value)}]`;
  return null;
}

const FOCUSABLE = 'input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), summary, a[href]';
const headingTo = new WeakMap<Element, { key: string; step: number }>();

/** Watch where the focus is heading in `root`: a commit can rebuild it while Tab or a click is under way. */
export function watchFocus(root: HTMLElement): void {
  root.addEventListener('keydown', (e) => {
    const key = e.key === 'Tab' && e.target instanceof Element ? focusKey(e.target) : null;
    if (key) headingTo.set(root, { key, step: e.shiftKey ? -1 : 1 });
  });
  root.addEventListener('pointerdown', (e) => {
    const target = e.target instanceof Element ? e.target.closest('input, select, textarea') : null;
    const key = target ? focusKey(target) : null;
    if (key) headingTo.set(root, { key, step: 0 });
  });
  root.addEventListener('focusin', () => headingTo.delete(root));
}

/** Call before rebuilding `root`, and the returned function after: the focused control keeps the focus. */
export function keepFocus(root: HTMLElement): () => void {
  const active = document.activeElement;
  const key = active && root.contains(active) ? focusKey(active) : null;
  const caret = key && active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] as const : null;
  return () => {
    if (key) {
      const next = root.querySelector<HTMLElement>(key);
      if (!next) return;
      next.focus({ preventScroll: true });
      if (caret && caret[0] !== null && next instanceof HTMLInputElement) next.setSelectionRange(caret[0], caret[1]);
      return;
    }
    const to = headingTo.get(root);
    if (!to) return;
    headingTo.delete(root);
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => e.offsetParent !== null);
      const at = all.findIndex((e) => e.matches(to.key));
      if (at >= 0) all[at + to.step]?.focus();
    });
  };
}
