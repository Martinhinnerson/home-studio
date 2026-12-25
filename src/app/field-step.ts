// Stepping a focused number field with the arrow keys and the mouse wheel (#334): Shift takes ten steps, Alt a
// tenth of one. A held key or a burst of the wheel is one gesture and one step of undo; Escape during it puts
// back the value from before it. Fields opt in with data-step (controls.ts, option-bar.ts) and commit on
// `change` as when typed, so limits and confirmed measurements are refused as usual.
import { displayUnits, fieldLength, type DisplayUnits } from '../core/display-units.ts';
import { focusKey } from './controls.ts';
import type { EditGroup, Editor } from './editor.ts';
import { lengthInput } from './length-input.ts';

/** 'length': metres shown in the chosen units. 'm': metres shown as metres whatever the units. */
export type StepKind = 'length' | 'm' | '°' | 'count';
export interface Mods { big?: boolean; fine?: boolean }

const INCH = 0.0254, FOOT = 0.3048;
/** One step of a length in metres, per display unit: 1 cm, 10 mm, 1/2 inch, 0.05 ft. */
const LENGTH_STEP: Record<DisplayUnits, number> = { m: 0.01, cm: 0.01, mm: 0.01, 'ft-in': INCH / 2, ft: FOOT / 20 };

export function stepSize(kind: StepKind, units: DisplayUnits, mods: Mods = {}): number {
  const base = kind === 'length' ? LENGTH_STEP[units] : kind === 'm' ? LENGTH_STEP.m : 1;
  if (mods.big) return base * 10;
  if (!mods.fine) return base;
  if (kind === 'count') return 1;                      // there is no tenth of a thing
  return kind === 'length' && units === 'ft-in' ? INCH / 16 : base / 10;      // 1/16" is what the field shows
}

const round = (v: number) => Math.round(v * 1e6) / 1e6 || 0;
const plain = (v: number) => String(round(v));
/** Two decimals unless the value has more, as the inspector writes metres. */
const metres = (v: number) => (Math.abs(v * 100 - Math.round(v * 100)) < 1e-6 ? (round(v)).toFixed(2) : plain(v));

function read(text: string, kind: StepKind): number | null {
  if (!text.trim()) return null;
  if (kind === 'length') {
    const r = lengthInput(text, { signed: true, ambiguousAbove: 1000 });
    return r.ok ? r.metres : null;
  }
  const s = text.trim().replace(/\s*°$/, '').replace(',', '.').replace('−', '-');
  const n = Number(s);
  return s && Number.isFinite(n) ? n : null;
}

/** The field's text one step away. An empty field starts from the default it shows; null: nothing to step from
 *  (mixed values, an empty field without a default, text that is not a number). At a limit the text is unchanged. */
export function nextText(o: { text: string; placeholder?: string; kind: StepKind; dir: 1 | -1; mods?: Mods; min?: number; max?: number }): string | null {
  const units = displayUnits();
  const from = read(o.text.trim() ? o.text : o.placeholder ?? '', o.kind);
  if (from === null) return null;
  let to = round(from + o.dir * stepSize(o.kind, units, o.mods));
  // a value already outside the limits is not pushed further out
  if (o.dir < 0 && o.min !== undefined && to < o.min) to = Math.min(from, o.min);
  if (o.dir > 0 && o.max !== undefined && to > o.max) to = Math.max(from, o.max);
  if (to === from) return o.text || null;
  if (o.kind === 'length') return units === 'm' ? metres(to) : fieldLength(to);
  return o.kind === 'm' ? metres(to) : plain(to);
}

const WHEEL_IDLE = 500, NOTCH = 40;

interface Gesture { key: string; via: 'key' | 'wheel'; start: string; group: EditGroup }

/** Watch the fields under `roots` (the inspector, the option bar). */
export function mountFieldStepping(ed: Editor, roots: HTMLElement[]): void {
  let gesture: Gesture | null = null;
  let dropped = '';                                    // the arrow of a gesture Escape ended, while still held
  // Bursts of the wheel are told apart by when the events were made, not by a timer: that runs out between two quick
  // turns while a slow redraw holds the page.
  let travelled = 0, scrolledAt = -Infinity, wheeledAt = -Infinity;

  const end = () => { gesture = null; travelled = 0; };
  const stepping = (t: EventTarget | null): HTMLInputElement | null =>
    t instanceof HTMLInputElement && t.dataset.step && !t.readOnly && !t.disabled && roots.some((r) => r.contains(t)) ? t : null;
  const show = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const number = (s: string | undefined) => (s === undefined ? undefined : Number(s));

  /** False: the field has nothing to step from, so the event is not ours. */
  function step(input: HTMLInputElement, via: Gesture['via'], dir: 1 | -1, mods: Mods): boolean {
    const next = nextText({
      text: input.value, placeholder: input.placeholder, kind: input.dataset.step as StepKind, dir, mods,
      min: number(input.dataset.min), max: number(input.dataset.max),
    });
    if (next === null) return false;
    if (next === input.value) return true;
    const key = focusKey(input) ?? '';
    if (gesture?.key !== key || gesture.via !== via) { end(); gesture = { key, via, start: input.value, group: {} }; }
    ed.inGroup(gesture.group, () => show(input, next));
    return true;
  }

  // on the window, before the editor's own keys and the option bar's Enter and Escape
  window.addEventListener('keydown', (e) => {
    const input = stepping(e.target);
    if (gesture?.via === 'wheel' && e.timeStamp - wheeledAt >= WHEEL_IDLE) end();
    if (e.key === 'Escape') {
      if (!gesture || !input || focusKey(input) !== gesture.key) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const { start, group, via } = gesture;
      if (via === 'key') dropped = 'held';
      end();
      if (!ed.cancelGroup(group) && group.start === undefined) show(input, start);   // nothing in the house: the field alone
      return;
    }
    if (e.key === 'Shift' || e.key === 'Alt') return;
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || !input || e.ctrlKey || e.metaKey) return end();
    if (e.repeat && dropped) return void e.preventDefault();      // still held after Escape
    dropped = '';
    if (!step(input, 'key', e.key === 'ArrowUp' ? 1 : -1, { big: e.shiftKey, fine: e.altKey })) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  window.addEventListener('keyup', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    dropped = '';
    if (gesture?.via === 'key') end();
  }, true);
  window.addEventListener('pointerdown', end, true);
  window.addEventListener('blur', () => { dropped = ''; end(); });       // the key's release may never arrive

  // A wheel burst that began as scrolling stays scrolling, also when the field comes under the pointer.
  window.addEventListener('wheel', (e) => {
    if (!stepping(e.target) || e.target !== document.activeElement) scrolledAt = e.timeStamp;
  }, { capture: true, passive: true });
  for (const root of roots) root.addEventListener('wheel', (e) => {
    const input = stepping(e.target);                  // the target is what the pointer is over
    if (!input || input !== document.activeElement || e.ctrlKey || e.metaKey) return;
    if (e.timeStamp - scrolledAt < WHEEL_IDLE) { scrolledAt = e.timeStamp; return; }
    const delta = (e.deltaY || e.deltaX) * (e.deltaMode ? NOTCH : 1);      // Shift turns the wheel sideways
    if (!delta || nextText({ text: input.value, placeholder: input.placeholder, kind: input.dataset.step as StepKind, dir: 1 }) === null) return;
    e.preventDefault();
    if (e.timeStamp - wheeledAt >= WHEEL_IDLE) end();
    wheeledAt = e.timeStamp;
    // a notch of a mouse wheel is one step; a trackpad's small moves add up to one
    travelled = Math.sign(travelled) === Math.sign(delta) ? travelled + delta : delta;
    if (Math.abs(travelled) >= NOTCH) {
      travelled = 0;
      step(input, 'wheel', delta < 0 ? 1 : -1, { big: e.shiftKey, fine: e.altKey });
    }
  }, { passive: false });
}
