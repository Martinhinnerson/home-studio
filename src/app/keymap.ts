// Keys the user may change (#349): what a press is, which presses are not for the taking, who already has a
// combination and what is kept in the browser. No DOM; the table is shortcuts.ts, the recorder
// shortcut-editor.ts. test/app-keymap.test.ts.
import { msg } from './i18n.ts';

export interface Combo {
  /** KeyboardEvent.key, lower case for a letter; absent when the combination is matched by place only */
  key?: string;
  /** KeyboardEvent.code: the key is matched by its place on the keyboard */
  code?: string;
  /** undefined: either */
  shift?: boolean;
  /** Ctrl or Cmd */
  mod?: boolean;
  alt?: boolean;
  /** the place a recorded `key` was typed at, to meet a combination that goes by place */
  at?: string;
}
/** The user's own choices by shortcut id; null: no key. An id that is not here has its default. */
export type Overrides = Record<string, Combo | null>;
export type Defaults = Record<string, Combo[]>;

export interface Press { key: string; code: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; getModifierState?: (k: string) => boolean }

export const STORE = 'home-studio:keys';
/** The one shortcut that is held, and so goes by place with no Ctrl or Alt (xray-ui.ts). */
export const HELD = 'xray';

const letter = (k: string | undefined): boolean => !!k && /^\p{L}$/u.test(k);
/** Keys whose Shift press is taken by place, as Shift + comma types ; or < by layout. */
const BY_PLACE = new Set(['Comma', 'Period']);

/** AltGr types a character: it is not Ctrl + Alt. */
function mods(e: Press): { mod: boolean; alt: boolean } {
  if (e.getModifierState?.('AltGraph')) return { mod: false, alt: false };
  return { mod: e.ctrlKey || e.metaKey, alt: e.altKey };
}

/** The key's name: the character typed, except with Alt, which on a Mac types another one. */
function keyOf(e: Press): string {
  if (mods(e).alt) {
    const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code);
    if (m) return (m[1] ?? m[2]!).toLowerCase();
  }
  if (e.key === ' ') return 'space';
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

export const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph']);

/** The combination a press stands for; null for a modifier on its own. */
export function comboFrom(e: Press): Combo | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const { mod, alt } = mods(e);
  const extra = { ...(mod ? { mod } : {}), ...(alt ? { alt } : {}) };
  if (e.shiftKey && BY_PLACE.has(e.code)) return { code: e.code, shift: true, ...extra };
  const key = keyOf(e);
  // a symbol or digit is what was typed, whatever Shift the layout needs for it
  const either = key.length === 1 && !letter(key) && !mod && !alt;
  return { key, ...(either ? {} : { shift: e.shiftKey }), ...extra, ...(e.code ? { at: e.code } : {}) };
}

export function matches(c: Combo, e: Press): boolean {
  const { mod, alt } = mods(e);
  if (!!c.mod !== mod || !!c.alt !== alt) return false;
  if (c.shift !== undefined && c.shift !== e.shiftKey) return false;
  return c.code ? c.code === e.code : c.key === keyOf(e);
}

/** Would one press run both? A letter without a word on Shift means without it (Shift + the letter is another's). */
export function same(a: Combo, b: Combo): boolean {
  if (!!a.mod !== !!b.mod || !!a.alt !== !!b.alt) return false;
  const placed = a.code ? a : b.code ? b : null, other = placed === a ? b : a;
  if (placed && placed.code === (other.code ?? other.at) && (placed.shift === undefined || placed.shift === (other.shift ?? false))) return true;
  if (a.key === undefined || a.key !== b.key) return false;
  if (a.shift !== undefined && b.shift !== undefined) return a.shift === b.shift;
  return !letter(a.key) || !(a.shift ?? b.shift);
}

/** The combinations that run `id` now: the user's own, else the defaults that nobody has taken. */
export function effective(defaults: Defaults, own: Overrides, id: string): Combo[] {
  if (Object.hasOwn(own, id)) return own[id] ? [own[id]!] : [];
  const taken = Object.values(own).filter((c): c is Combo => !!c);
  return (defaults[id] ?? []).filter((d) => !taken.some((c) => same(c, d)));
}

/** The other shortcuts that `combo` runs now. */
export function owners(defaults: Defaults, own: Overrides, combo: Combo, id: string): string[] {
  return Object.keys(defaults).filter((other) => other !== id && effective(defaults, own, other).some((c) => same(c, combo)));
}

/** Give `id` the combination (null: none). Whoever else had it is left without; a second key of theirs just goes. */
export function assign(defaults: Defaults, own: Overrides, id: string, combo: Combo | null): Overrides {
  const out: Overrides = { ...own };
  if (combo) {
    for (const other of owners(defaults, own, combo, id)) {
      const main = effective(defaults, own, other)[0]!;
      if (Object.hasOwn(own, other) || same(main, combo)) out[other] = null;
    }
  }
  const usual = defaults[id]?.[0];
  if (combo && usual && same(combo, usual) && !combo.mod && !combo.alt) delete out[id]; else out[id] = combo;
  return out;
}

/** Whose key a reset of `id` would take back: their own choice sits on one of its defaults. */
export function takers(defaults: Defaults, own: Overrides, id: string): string[] {
  return Object.entries(own).filter(([other, c]) => other !== id && c && (defaults[id] ?? []).some((d) => same(c, d))).map(([other]) => other);
}

export function reset(defaults: Defaults, own: Overrides, id: string): Overrides {
  const out: Overrides = { ...own };
  for (const other of takers(defaults, own, id)) out[other] = null;
  delete out[id];
  return out;
}

// --- what cannot be taken ----------------------------------------------------------------------------------

const NAMED = /^(F2|F4|F8|F9|F1[3-9]|F2[0-4]|Insert|End)$/;
const BROWSER = msg('The browser or the system uses this.');
const EDITING = msg('Copy, paste, undo and select all need this.');
const EDITOR = msg('The editor already uses this for files or search.');
const CAMERA = msg('The camera uses this: it pans and orbits.');

/** Why a combination is refused, or null. */
export function reserved(c: Combo): string | null {
  const k = c.key ?? '', place = c.code ?? c.at ?? '';
  if (k === 'Escape') return msg('Escape cancels and deselects.');
  if (k === 'Enter') return msg('Enter finishes drawing and presses buttons.');
  if (k === 'Tab') return msg('Tab moves between controls.');
  if (k === 'space') return msg('Space pans and presses buttons.');
  if (/^Arrow/.test(k)) return msg('The arrows nudge the selection and pan.');
  if (k === 'Delete' || k === 'Backspace') return msg('Delete and Backspace remove things.');
  if (k === 'PageUp' || k === 'PageDown' || k === 'Home') return msg('This changes floor or fits the house.');
  if (k === 'ContextMenu' || k === 'F10') return msg('This opens menus.');
  if (/^F([13567]|1[12])$/.test(k)) return BROWSER;
  if (!c.code && k.length !== 1 && !NAMED.test(k)) return msg('This key cannot be used.');
  if (c.mod) {
    const x = k.length === 1 ? k : '';
    if (!c.alt && ((!c.shift && 'cvxza'.includes(x) && x) || (x === 'y') || (c.shift && x === 'z'))) return EDITING;
    if (!c.alt && ((!c.shift && 'sokd'.includes(x) && x) || (c.shift && x === 's'))) return EDITOR;
    const taken = c.shift ? 'wtnqrijcpbmoa' : 'wtnqlrfghmpjeub';
    if ((x && taken.includes(x)) || /^[0-9+\-=]$/.test(x) || /^(Digit\d|Minus|Equal|Comma)$/.test(place)) return BROWSER;
    return null;
  }
  if (c.alt) return k === 'd' || k === 'f' || k === 'e' || k === 'F4' ? BROWSER : null;
  if ('wasdqe'.includes(k) && k.length === 1) return CAMERA;
  if (k === 'r') return msg('R turns the selection, {back} back.');
  return null;
}

/** Where a plain key already means something else and wins: said when it is recorded, never refused. */
export function claimed(c: Combo): string | null {
  if (c.mod || c.alt) return null;
  const k = c.key ?? '';
  if (k === 'x') return msg('With a door or section line selected, X flips it; in Paint, X swaps the two colours; while drawing or dragging, X locks an axis. Then it does that instead.');
  if (k === 'y') return msg('While drawing or dragging, Y locks an axis, and on the Areas tool it picks Rectangle. Then it does that instead.');
  if (k === 'j' || k === 'z') return msg('On the drawing tools for paths, fences and areas, J and Z pick the draw mode. Then it does that instead.');
  if (/^[0-9.,+\-<@]$/.test(k) || /^Digit\d$/.test(c.at ?? '')) return msg('While typing a length, or with type chips on screen, this key goes there instead.');
  return null;
}

/** Why `id` cannot have the combination, or null. */
export function refusal(id: string, c: Combo): string | null {
  const why = reserved(c);
  if (why || id !== HELD) return why;
  if (c.mod || c.alt) return msg('X-ray is held down: use a single key.');
  return claimed(c) ? msg('X-ray takes its key before the tools do, so it cannot use this one.') : null;
}

/** The recorded combination as `id` keeps it: the held one goes by its place, without Shift. */
export function forId(id: string, c: Combo): Combo {
  const place = c.code ?? c.at;
  return id === HELD && place ? { code: place, ...(c.key ? { key: c.key } : {}), shift: false } : c;
}

// --- one spelling (#575) -----------------------------------------------------------------------------------

/** Caps as one shortcut is written: ⇧⌘Z on a Mac (Apple's order), Ctrl+Shift+Z elsewhere. */
export function joinKeys(caps: string[], mac: boolean): string {
  if (!mac) return caps.join('+');
  const rank = (k: string) => ['⌥', '⇧', '⌘'].indexOf(k);
  const mods = caps.filter((k) => rank(k) >= 0).sort((a, b) => rank(a) - rank(b));
  return [...mods, ...caps.filter((k) => rank(k) < 0)].join('');
}

/** "Mod+Shift+S", as the shortcut table writes it, for the platform. "Mod" is Ctrl, on a Mac Cmd. */
export function writeKeysFor(spec: string, mac: boolean): string {
  const names: Record<string, string> = mac ? { Mod: '⌘', Alt: '⌥', Shift: '⇧' } : { Mod: 'Ctrl' };
  return joinKeys(spec.split(/\+(?=.)/).map((k) => names[k] ?? k), mac);
}

// --- words and storage -------------------------------------------------------------------------------------

const NAMES: Record<string, string> = { space: 'Space', Comma: ',', Period: '.', '-': '−', Escape: 'Esc', Delete: 'Del', PageUp: 'PgUp', PageDown: 'PgDn', Control: 'Ctrl', Meta: 'Meta' };
export const keyName = (k: string): string => NAMES[k] ?? (letter(k) ? k.toUpperCase() : k);

/** The keys to show for a combination, one per cap. */
export function parts(c: Combo, mac: boolean): string[] {
  const k = c.key ?? c.code ?? '';
  return [...(c.mod ? [mac ? '⌘' : 'Ctrl'] : []), ...(c.alt ? [mac ? '⌥' : 'Alt'] : []), ...(c.shift ? [mac ? '⇧' : 'Shift'] : []), keyName(k)];
}

/** What was stored: unknown ids, broken or refused combinations and doubles are left out. */
export function readKeys(defaults: Defaults, raw: string | null): Overrides {
  let own: Overrides = {};
  try {
    const stored = (JSON.parse(raw ?? 'null') as { keys?: unknown } | null)?.keys;
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    for (const [id, v] of Object.entries(stored as Record<string, unknown>)) {
      if (!Object.hasOwn(defaults, id)) continue;
      if (v === null) { own[id] = null; continue; }
      if (!v || typeof v !== 'object') continue;
      const c: Combo = {};
      for (const f of ['key', 'code', 'at'] as const) { const x = (v as any)[f]; if (typeof x === 'string' && x && x.length <= 32) c[f] = x; }
      for (const f of ['shift', 'mod', 'alt'] as const) { const x = (v as any)[f]; if (typeof x === 'boolean') c[f] = x; }
      if ((c.key === undefined && c.code === undefined) || refusal(id, c)) continue;
      if (Object.values(own).some((o) => o && same(o, c))) continue;
      own[id] = c;
    }
  } catch { own = {}; /* not ours, or broken */ }
  return own;
}

export const writeKeys = (own: Overrides): string => JSON.stringify({ keys: own });
