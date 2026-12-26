// Copying a property's value from one field and putting it in another (#335). Ctrl/⌘+C in a field with no part
// of its text selected takes the value, Ctrl/⌘+V puts it in the focused field; the field's label has a menu
// with the same two (right click, long press, or the Menu key / Shift+F10 in the field). A pasted value goes
// through the field's own change handler, so it is checked, written and undone as if it were typed. A field
// says what it takes with data-copy (controls.ts, materials-library.ts, tool-roof.ts); colour inputs need
// nothing. Text selected in part is the browser's to copy and paste, and so are names and entity ids.
import { displayUnits, fieldLength } from '../core/display-units.ts';
import { confirmedRefusal } from '../core/certainty.ts';
import { placeMenu } from './context-entries.ts';
import { fieldError, inlineError, itemValue } from './controls.ts';
import type { Editor } from './editor.ts';
import { materialEntries, materialItems } from './materials-library.ts';
import { LIBRARY } from '../geom/materials.ts';
import { builtInName } from './material-names.ts';
import { plainRefusal } from './refusals.ts';
import { clipText, findMaterial, fit, readColour, readText, written, type Accepts, type Kind, type MaterialName, type Read, type Typed } from './typed-value.ts';
import { t } from './i18n.ts';

const SCOPE = '#panel-body, #new-material';
const FIELD = 'input[data-copy], input[type=color]';
const LABEL = '.f > label, .f > span, .row > label, #new-material label';
const HOLD_MS = 500, HOLD_PX = 8;

/** The value this page copied last, with the text it put on the system clipboard. */
let clip: { typed: Typed; text: string } | null = null;
let unwritten = false;    // the system clipboard refused it: the page's own copy is the one
let away = false;         // the window was left since: something else may have been copied

const copyField = (el: unknown): HTMLInputElement | null =>
  el instanceof HTMLInputElement && el.matches(FIELD) && el.closest(SCOPE) && !el.disabled && !el.readOnly ? el : null;

function accepts(input: HTMLInputElement): Accepts {
  return { kind: input.type === 'color' ? 'colour' : input.dataset.copy as Kind, unit: input.dataset.copyUnit };
}

/** "none", "all" or "part" of the field's text is selected. */
function selected(input: HTMLInputElement): 'none' | 'all' | 'part' {
  const a = input.selectionStart, b = input.selectionEnd;
  if (a === null || b === null || a === b) return 'none';
  return a === 0 && b === input.value.length ? 'all' : 'part';
}

export function mountFieldCopy(ed: Editor): void {
  const materials = (): MaterialName[] => [...materialEntries(ed.raw?.materials ?? {}),
    ...Object.keys(LIBRARY).map((id) => ({ id, name: builtInName(id)! })),
    ...Object.entries(LIBRARY).map(([id, e]) => ({ id, name: e[0] }))];       // the English name is understood too

  /** The value the field shows, set or inherited; null when it has none to give. */
  function valueOf(input: HTMLInputElement): Typed | null {
    const to = accepts(input);
    if (input.type === 'color') return input.dataset.copyNone === undefined ? { kind: 'colour', value: input.value } : null;
    const shown = input.value || (input.dataset.state === 'mixed' ? '' : input.placeholder);
    const untouched = shown === input.dataset.copyShown;
    if (to.kind === 'material') {
      const v = untouched ? input.dataset.copyValue ?? '' : itemValue(materialItems(ed.raw?.materials ?? {}), shown.trim());
      const colour = readColour(v);
      if (colour) return { kind: 'colour', value: colour };
      const id = findMaterial(v, materials());
      return id ? { kind: 'material', value: id } : null;
    }
    const exact = Number(input.dataset.copyValue);
    if (untouched && input.dataset.copyValue && Number.isFinite(exact)) {
      return to.kind === 'number' ? { kind: 'number', value: exact, unit: to.unit ?? '' } : { kind: to.kind as 'length' | 'angle', value: exact };
    }
    if (!shown.trim()) return null;
    const read = readText(shown, to, materials());
    return read.ok ? read.typed : null;
  }

  function copy(input: HTMLInputElement, data?: DataTransfer): void {
    const typed = valueOf(input);
    if (!typed) return ed.toast(t('This field has no value to copy'));
    const text = clipText(typed);
    clip = { typed, text };
    away = unwritten = false;
    if (data) data.setData('text/plain', text);
    else {
      try { navigator.clipboard.writeText(text).catch(() => { unwritten = true; }); } catch { unwritten = true; }
    }
    ed.toast(t('Copied {value}', { value: text }));
  }

  const read = (text: string, to: Accepts): Read => (clip && text === clip.text ? fit(clip.typed, to) : readText(text, to, materials()));

  function errorFor(input: HTMLInputElement): (message: string) => void {
    let set = fieldError.get(input);
    if (!set) {
      const own = inlineError(input);
      (input.closest('.vals') ?? input.parentElement!).append(own.el);
      fieldError.set(input, (set = own.set));
    }
    return set;
  }

  /** Put the value in the field as typing it would; a refusal leaves the field's text as it was. */
  function put(input: HTMLInputElement, result: Read): void {
    if (!result.ok) {
      errorFor(input)(result.message);
      input.removeAttribute('aria-invalid');            // the value shown is still the file's
      return;
    }
    const v = result.typed;
    const before = input.value, roof = input.dataset.copyPlain !== undefined, id = input.id, name = input.getAttribute('aria-label');
    let text = String(v.value);
    // with the unit written the number is exact in every unit, and a large one is not taken for centimetres
    if (v.kind === 'length' && !roof && (displayUnits() !== 'm' || Math.abs(v.value) > 50)) text = `${v.value} m`;
    if (input.getAttribute('aria-expanded') === 'true') input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    errorFor(input)('');
    ed.refusal = '';
    input.value = text;
    if (input.type === 'color') input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change'));
    const invalid = input.getAttribute('aria-invalid') === 'true';
    if (ed.refusal) {                                   // the panel may have been drawn again meanwhile
      const now = input.isConnected ? input
        : (id ? document.getElementById(id) : name ? document.querySelector(`#panel-body input[aria-label="${CSS.escape(name)}"]`) : null) as HTMLInputElement | null;
      if (!now) return;
      if (now === input) now.value = before;
      errorFor(now)(confirmedRefusal(ed.refusal) || plainRefusal(ed.refusal));
      now.removeAttribute('aria-invalid');
    } else if (invalid) {
      input.value = before;
      input.removeAttribute('aria-invalid');
    } else if (v.kind === 'length' && !roof && input.isConnected) input.value = fieldLength(v.value);
  }

  // --- the keyboard's copy and paste -----------------------------------------------------------------
  function onCopy(e: ClipboardEvent): void {
    const input = copyField(document.activeElement);
    if (!input || selected(input) === 'part' || !e.clipboardData || !valueOf(input)) { clip = null; return; }
    e.preventDefault();
    copy(input, e.clipboardData);
  }
  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', () => { clip = null; });
  document.addEventListener('paste', (e) => {
    const input = copyField(document.activeElement);
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (!input || !text.trim() || selected(input) === 'part') return;
    const to = accepts(input), mine = !!clip && text === clip.text;
    if (!mine) {
      // at a caret, only text that says what it is replaces the value; the rest is typing
      if (input.value && selected(input) === 'none' && input.type !== 'color' && !written(text, materials())) return;
      // a part of a material's name is what one searches with
      if (to.kind === 'material' && !read(text, to).ok && materialItems(ed.raw?.materials ?? {}).some((i) => `${i.label} ${i.value}`.toLowerCase().includes(text.trim().toLowerCase()))) return;
    }
    e.preventDefault();
    put(input, read(text, to));
  });
  window.addEventListener('focus', () => { away = true; });

  // --- the label's menu ------------------------------------------------------------------------------
  const menu = document.createElement('div');
  menu.id = 'copy-menu';
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', t('Copy and paste values'));
  menu.hidden = true;
  let back: HTMLElement | null = null, turn = 0;

  function close(focus = menu.contains(document.activeElement)): void {
    turn++;
    if (menu.hidden) return;
    menu.hidden = true;
    menu.replaceChildren();
    if (focus) back?.focus({ preventScroll: true });
  }

  const fieldsOf = (label: Element): HTMLInputElement[] => {
    const row = label.matches('#new-material label') ? label : label.parentElement!;
    return [...row.querySelectorAll<HTMLInputElement>(FIELD)].filter((i) => copyField(i));
  };

  /** What the system clipboard holds, without asking for permission; null when that would take a question. */
  async function peek(): Promise<string | null> {
    try {
      const status = await navigator.permissions.query({ name: 'clipboard-read' as PermissionName });
      return status.state === 'granted' ? await navigator.clipboard.readText() : null;
    } catch { return null; }
  }

  async function paste(input: HTMLInputElement): Promise<void> {
    let text = '';
    if (!unwritten) { try { text = await navigator.clipboard.readText(); } catch { /* refused: the page's own copy */ } }
    const to = accepts(input);
    const result: Read = text.trim() ? read(text, to) : clip ? fit(clip.typed, to) : { ok: false, message: t('Nothing has been copied') };
    // the panel may have been drawn again while the clipboard was asked for
    const now = input.isConnected ? input : input.id ? document.getElementById(input.id) as HTMLInputElement | null : null;
    if (now) put(now, result);
  }

  async function open(fields: HTMLInputElement[], x: number, y: number, returnTo: HTMLElement | null): Promise<void> {
    close(false);
    const at = turn, held = unwritten ? null : await peek();
    if (at !== turn || !fields.every((f) => f.isConnected)) return;
    // what Paste would give, as far as it is known now: null when it takes asking the browser
    const known = (to: Accepts): Read | null => held?.trim() ? read(held, to)
      : clip && !away ? fit(clip.typed, to)
      : !clip && held === '' ? { ok: false, message: t('Nothing has been copied') } : null;
    back = returnTo;
    for (const input of fields) {
      const part = input.type === 'color' && fields.length > 1 ? 'colour' : fields.length > 1 ? input.closest('.unit')?.querySelector('i')?.textContent ?? '' : '';
      const item = (label: string, why: string, run: () => void) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.tabIndex = -1;
        b.setAttribute('role', 'menuitem');
        const text = document.createElement('span');
        text.className = 'menu-label';
        text.textContent = label;
        b.append(text);
        if (why) {
          b.setAttribute('aria-disabled', 'true');
          const small = document.createElement('small');
          small.textContent = why;
          b.append(small);
        }
        b.onclick = () => { if (why) return; close(true); run(); };
        menu.append(b);
        return b;
      };
      const value = valueOf(input), can = known(accepts(input));
      const colour = part === 'colour', suffix = part && !colour ? ` · ${part}` : '';
      const copyItem = item((colour ? t('Copy colour') : t('Copy value')) + suffix, value ? '' : t('This field has no value to copy'), () => copy(input));
      copyItem.dataset.copyAction = 'copy';
      const pasteItem = item((colour ? t('Paste colour') : t('Paste value')) + suffix, can && !can.ok ? can.message : '', () => void paste(input));
      pasteItem.dataset.copyAction = 'paste';
    }
    (fields[0]!.closest('dialog') ?? document.body).append(menu);      // a modal dialog is above the page
    menu.hidden = false;
    menu.style.left = menu.style.top = '0px';
    const p = placeMenu(x, y, menu.offsetWidth, menu.offsetHeight, document.documentElement.clientWidth, window.innerHeight);
    menu.style.left = `${p.left}px`;
    menu.style.top = `${p.top}px`;
    menu.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  }

  // right click, or a touch browser's own long press
  let held: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
  let swallow = false;                 // the click that ends a long press would focus the field
  const release = () => { if (held) clearTimeout(held.timer); held = null; };
  const labelAt = (target: EventTarget | null) => {
    const label = target instanceof Element ? target.closest(LABEL) : null;
    return label?.closest(SCOPE) && fieldsOf(label).length ? label : null;
  };
  document.addEventListener('contextmenu', (e) => {
    const label = labelAt(e.target);
    if (!label || (e.target as Element).matches('input, select, textarea')) return;
    e.preventDefault();
    release();
    if (menu.hidden) void open(fieldsOf(label), e.clientX, e.clientY, null);
  });
  document.addEventListener('pointerdown', (e) => {
    swallow = false;
    if (!menu.hidden && !menu.contains(e.target as Node)) close(false);
    release();
    const label = e.pointerType === 'mouse' || (e.target as Element).matches?.('input, select, button') ? null : labelAt(e.target);
    if (!label) return;
    const x = e.clientX, y = e.clientY;
    held = { id: e.pointerId, x, y, timer: setTimeout(() => { held = null; swallow = true; if (menu.hidden) void open(fieldsOf(label), x, y, null); }, HOLD_MS) };
  }, true);
  document.addEventListener('pointermove', (e) => { if (held && e.pointerId === held.id && Math.hypot(e.clientX - held.x, e.clientY - held.y) > HOLD_PX) release(); }, true);
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  document.addEventListener('click', (e) => { if (swallow && !menu.contains(e.target as Node)) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);

  // the Menu key and Shift+F10 in a field
  document.addEventListener('keydown', (e) => {
    if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) || e.ctrlKey || e.metaKey || e.altKey) return;
    const input = copyField(e.target);
    if (!input) return;
    e.preventDefault();
    e.stopPropagation();
    const r = input.getBoundingClientRect();
    void open([input], r.left, r.bottom + 2, input);
  }, true);

  menu.addEventListener('contextmenu', (e) => e.preventDefault());
  menu.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey) return close(true);
    e.stopPropagation();
    const all = [...menu.querySelectorAll<HTMLButtonElement>('button')], i = all.indexOf(document.activeElement as HTMLButtonElement);
    const go = (k: number) => { e.preventDefault(); all[(k + all.length) % all.length]?.focus(); };
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(true); }
    else if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
  });
  menu.addEventListener('keyup', (e) => e.stopPropagation());
  for (const type of ['wheel', 'scroll']) document.addEventListener(type, (e) => { if (!menu.hidden && !menu.contains(e.target as Node)) close(false); release(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => close(false));
  ed.on((what) => { if (what === 'doc') close(false); });
}
