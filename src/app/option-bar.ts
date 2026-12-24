// The shared option bar builder (#197, part of #92; docs/site-tools.md). A tool's options(el) fills the
// floating context bar (#tool-options) with the same few kinds of control, built here so every editor looks
// and behaves alike:
//
//   const bar = optionBar(el);
//   const types = bar.chips({ id: 'site-types', label: 'Area type', options: [{ value: 'lawn', label: 'Lawn' }, ...],
//                             value: this.type, native: { id: 'site-type', label: 'type' }, scroll: true,
//                             onPick: (v) => { ... } });
//   const modes = bar.chips({ id: 'site-mode', label: 'Draw', options, value, onPick });   // no native: buttons only
//   const width = bar.number({ id: 'site-width', label: 'width', unit: 'm', step: 0.01, min: 0.01, value: '', onInput });
//   const steps = bar.select({ id: 'site-steps', label: 'steps', options: [['', 'none'], ['n', 'north']], onChange });
//   const gate  = bar.toggle({ id: 'site-gate', label: 'gate', onChange });
//   bar.hint('Click points ...');
//
// - chips(): a single-select row, role=group, one button per option with aria-pressed and class "on".
//   With `native`, a real <select> (same id, same options) stays in the DOM out of sight for keyboard users,
//   scripts and tests; picking a chip sets it and fires its change event, and changing it moves the chips.
//   Without `native` the buttons are the control. onPick(value) runs for either route. `.set(v)` moves the
//   pressed chip without calling onPick; `.value` reads it. `scroll: true` is for long rows (see below).
// - number(), select(), toggle(): a labelled <input type=number>, <select> or checkbox. number() refuses an
//   unreadable or out of range value with a message beside it (controls.ts); onInput then keeps the old one. Each returns
//   { el, input|select, hidden } style handles: `.el` is the label, so a tool shows or hides a field with
//   `ctl.el.hidden = ...`.
// - button(): a push button for an action (Redraw, Simplify); `.el` is the button.
// - hint(text): the line under the bar (#hint), unless a drawing guide or note is using it.
// - Keys (#199): with a chip group on screen, a digit picks the nth chip of the first chip group (1-3 need
//   Shift, as 1-3 are the views; 4-9 are plain), and a letter given as a ChipOption `key` picks that chip
//   (plain, lower case). pressBarKey(e) does it; shortcuts.ts calls it before the shortcut table.
//   activeChipGroups() lists the chip groups in the bar on screen now, first first.
// The tool's name is not built here: main.ts puts it in #ctx-tool before options() runs.
//
// Enter and Escape in a number or text field give the keyboard back (#465): barFieldKeys, once, in main.ts.
//
// 375 px: the bar wraps onto more rows (never hides options past its edge); a chips row marked `scroll`
// (class "scroll") stays on one line and scrolls sideways with its right edge fading out. Chip labels never
// wrap. The CSS is the "option bar" block in style.css; this file only sets classes, so a new control needs
// no new CSS. Keep this API small: add a control kind only when two tools need it.

import { displayUnits, fieldUnit } from '../core/display-units.ts';
import { focusKey, inlineError, lengthText, readNumber } from './controls.ts';
import { t } from './i18n.ts';

export interface ChipOption { value: string; label: string; title?: string; id?: string; key?: string }
export interface Chips { el: HTMLElement; native?: HTMLSelectElement; value: string; set(v: string): void }
export interface ChipGroup { id: string; el: HTMLElement; buttons: HTMLButtonElement[]; keys: Map<string, HTMLButtonElement> }

/** The chip groups of the bar built last (a tool's options; the bar is emptied when the tool changes). */
let groups: ChipGroup[] = [];

/** The chip groups on screen now, first first. */
export function activeChipGroups(): ChipGroup[] {
  return groups.filter((g) => g.el.isConnected);
}

/** The digits 1-3 are the views (shortcuts.ts), so chips 1-3 take Shift. */
const VIEW_DIGITS = new Set([1, 2, 3]);

/** Run a key for the option bar (#199): true if it picked a chip. Ctrl, Cmd and Alt are never the bar's. */
export function pressBarKey(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const shown = activeChipGroups();
  if (!shown.length) return false;
  const digit = /^Digit([1-9])$/.exec(e.code);
  if (digit) {
    const n = Number(digit[1]);
    if (VIEW_DIGITS.has(n) !== e.shiftKey) return false;
    const chip = shown[0]!.buttons[n - 1];
    if (!chip) return false;
    chip.click();
    return true;
  }
  if (e.shiftKey) return false;
  const k = e.key.toLowerCase();
  for (const g of shown) {
    const chip = g.keys.get(k);
    if (chip) { chip.click(); return true; }
  }
  return false;
}
export interface Field<T extends HTMLElement> { el: HTMLLabelElement; input: T }

/** A number in the bar. A length is metres to the tool, whatever units the field shows (#474): use get and set, not
 *  input.value. */
export interface LengthField extends Field<HTMLInputElement> { get(): string; set(metres: string): void }
export interface OptionBar {
  chips(o: { id: string; label: string; options: ChipOption[]; value: string; onPick: (v: string) => void;
    native?: { id: string; label: string }; scroll?: boolean }): Chips;
  number(o: { id: string; label: string; unit?: string; step?: number; min?: number; max?: number; required?: boolean; width?: string; value?: string;
    onInput: (v: string) => void }): LengthField;
  select(o: { id: string; label: string; options: [string, string][]; value?: string; onChange: (v: string) => void }): Field<HTMLSelectElement>;
  toggle(o: { id: string; label: string; checked?: boolean; onChange: (on: boolean) => void }): Field<HTMLInputElement>;
  /** A push button (an action, not a choice; #196): `.el` is the button, set `.hidden`, `.disabled` or `aria-pressed` on it. */
  button(o: { id: string; label: string; title?: string; onClick: () => void }): { el: HTMLButtonElement };
  hint(text: string): void;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}

/** Keys in the bar's number and text fields (#465), however a tool built them: Enter commits the value and
 *  Escape puts back the one the field had, and both hand the keyboard back, so V, 3, Delete work again. Tab
 *  walks on as usual. Call once on the element the bars are built in. */
export function barFieldKeys(el: HTMLElement): void {
  const before = new WeakMap<EventTarget, string>();
  const field = (t: EventTarget | null): HTMLInputElement | HTMLSelectElement | null =>
    t instanceof HTMLSelectElement || (t instanceof HTMLInputElement && (t.type === 'number' || t.type === 'text')) ? t : null;
  // what Escape restores: the value on entering the field, or as last committed
  for (const type of ['focusin', 'change']) el.addEventListener(type, (e) => { const f = field(e.target); if (f) before.set(f, f.value); });
  el.addEventListener('keydown', (e) => {
    const f = field(e.target);
    if (!f || e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape') || (e.key === 'Enter' && f instanceof HTMLSelectElement)) return;
    // a field with its own meaning for the key (the wall offset distance) has already acted
    if (!e.defaultPrevented) {
      e.preventDefault();
      if (e.key === 'Escape') {
        const value = before.get(f);
        if (value !== undefined && f instanceof HTMLInputElement) {
          f.value = value;
          f.dispatchEvent(new Event('input', { bubbles: true }));     // a live field takes the old value back
        }
      }
    }
    f.blur();        // a changed field fires `change` here, which commits it
  });
}

/** Start an option bar in `el` (which is emptied). */
export function optionBar(el: HTMLElement): OptionBar {
  // A rebuilt bar keeps the keyboard focus on the same control (#207); it is filled after this call returns.
  const active = document.activeElement;
  const focused = active && el.contains(active) ? focusKey(active) : null;
  if (focused) queueMicrotask(() => { if (document.activeElement === document.body) el.querySelector<HTMLElement>(focused)?.focus({ preventScroll: true }); });
  el.replaceChildren();
  groups = [];
  const labelled = (id: string, label: string, control: HTMLElement, unit?: string): HTMLLabelElement =>
    make('label', { id: `${id}-l` }, `${label} `, control, ...(unit ? [` ${unit}`] : []));

  return {
    chips({ id, label, options, value, onPick, native, scroll }) {
      const group = make('span', { id, className: 'seg chips' + (scroll ? ' scroll' : '') });
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', label);
      const buttons = options.map((o) => {
        const b = make('button', { type: 'button', textContent: o.label });
        b.dataset.value = o.value;
        if (o.title) b.title = o.title;
        if (o.id) b.id = o.id;
        return b;
      });
      group.append(...buttons);
      const keys = new Map<string, HTMLButtonElement>();
      options.forEach((o, i) => {
        if (!o.key) return;
        keys.set(o.key, buttons[i]!);
        buttons[i]!.title = [o.title, o.key.toUpperCase()].filter(Boolean).join(' · ');
      });
      groups.push({ id, el: group, buttons, keys });
      let select: HTMLSelectElement | undefined;
      const api: Chips = {
        el: group, native: undefined, value,
        set(v) {
          api.value = v;
          for (const b of buttons) { const on = b.dataset.value === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
          if (select) select.value = v;
        },
      };
      const pick = (v: string) => { api.set(v); onPick(v); };
      if (native) {
        select = make('select', { id: native.id });
        for (const o of options) select.append(make('option', { value: o.value, textContent: o.value }));
        select.onchange = () => pick(select!.value);
        api.native = select;
        el.append(group, make('label', { className: 'opt-native' }, `${native.label} `, select));
      } else el.append(group);
      buttons.forEach((b) => { b.onclick = () => { if (api.value !== b.dataset.value) { if (select) { select.value = b.dataset.value!; select.dispatchEvent(new Event('change', { bubbles: true })); } else pick(b.dataset.value!); } }; });
      api.set(value);
      return api;
    },
    number({ id, label, unit, step, min, max, required, width = '5em', value = '', onInput }) {
      // Metres mode keeps the browser's number field. In other units (#474) the field takes any length as text; the tool
      // still gets and gives metres.
      const converted = unit === 'm' && displayUnits() !== 'm';
      const shown = (metres: string) => (converted ? String(lengthText(metres, 'm') ?? '') : metres);
      const input = make('input', { type: converted ? 'text' : 'number', id, value: shown(value) });
      if (converted) { input.inputMode = displayUnits() === 'ft-in' ? 'text' : 'decimal'; if (displayUnits() === 'ft-in') width = `max(${width}, 7em)`; }
      else {
        if (step !== undefined) input.step = String(step);
        if (min !== undefined) input.min = String(min);
        if (max !== undefined) input.max = String(max);
      }
      const unitText = unit === 'm' ? fieldUnit() || undefined : unit;
      input.style.width = width;
      input.dataset.step = unit === 'm' ? 'length' : unit === '°' ? '°' : 'count';
      if (min !== undefined) input.dataset.min = String(min);
      if (max !== undefined) input.dataset.max = String(max);
      input.setAttribute('aria-label', unitText ? `${label} (${unitText})` : label);
      const error = inlineError(input);
      const read = () => readNumber(input.value, { min, max, required, ...(converted ? { unit: 'm' } : {}) });
      // What is wrong with the field, or ''. A number input gives '' for text it cannot read.
      const wrong = () => {
        if (input.validity.badInput) return t('Enter a number');
        const r = read();
        return r.ok ? '' : r.message + (unit && !converted ? ` ${unit}` : '');
      };
      const get = () => { if (!converted) return input.value; const r = read(); return r.ok && r.value !== null ? String(r.value) : ''; };
      // Only a valid value reaches the tool. The message waits until the typing is done.
      input.oninput = () => { if (!wrong()) { error.set(''); onInput(get()); } };
      // a tall bar on a phone scrolls (#198): bring the message into it
      input.onchange = input.onblur = () => { const message = wrong(); error.set(message); if (message) error.el.scrollIntoView({ block: 'nearest' }); };
      const lab = labelled(id, label, input, unitText);
      lab.append(error.el);
      el.append(lab);
      return { el: lab, input, get, set: (metres: string) => { input.value = shown(metres); } };
    },
    select({ id, label, options, value = '', onChange }) {
      const input = make('select', { id });
      for (const [v, t] of options) input.append(make('option', { value: v, textContent: t }));
      input.value = value;
      input.onchange = () => onChange(input.value);
      const lab = labelled(id, label, input);
      el.append(lab);
      return { el: lab, input };
    },
    toggle({ id, label, checked = false, onChange }) {
      const input = make('input', { type: 'checkbox', id, checked });
      input.onchange = () => onChange(input.checked);
      const lab = make('label', { id: `${id}-l` }, input, ` ${label}`);
      el.append(lab);
      return { el: lab, input };
    },
    button({ id, label, title, onClick }) {
      const b = make('button', { type: 'button', id, textContent: label, className: 'opt-btn' });
      if (title) b.title = title;
      b.onclick = onClick;
      el.append(b);
      return { el: b };
    },
    hint(text) {
      const h = document.getElementById('hint');
      if (h && !h.className) { h.textContent = text; h.title = text; }
    },
  };
}
