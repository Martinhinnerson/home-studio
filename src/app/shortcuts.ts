// The editor's keyboard shortcuts: one table for the `?` sheet, the tooltips and the keydown handler
// in main.ts, so the three never drift apart. The rule: letters are tools, digits are views, the
// camera uses WASD, Q, E and the arrows, Ctrl is for the file and history.

import { askYes } from './ask-dialog.ts';
import { TOOL_KEYS } from './tool-ui.ts';
import { pressBarKey } from './option-bar.ts';
import { t } from './i18n.ts';
import { assign, claimed, effective, joinKeys, forId, HELD, matches, owners, parts, readKeys, refusal, reset, same, STORE, takers, writeKeys, writeKeysFor, type Combo, type Defaults, type Overrides } from './keymap.ts';
import { keyButton, stopRecording, type KeyStore } from './shortcut-editor.ts';
import { XRAY_CODES } from './xray.ts';

export type Group = 'Tools' | 'While drawing' | 'Drawing tools' | 'View' | 'Move the camera' | 'Selection' | 'File' | 'Help';

export interface Shortcut {
  /** What main.ts runs: 'tool:<name>', 'view:<mode>', or a name of its own ('fit', 'whole', …). */
  id: string;
  group: Group;
  label: string;
  /** How the sheet shows the keys: [X] is a key cap, the rest is text ("[Shift+F]", "hold [Alt]"). Written with
   *  "Mod" for Ctrl or Cmd; read back as this computer writes it (keymap.ts, writeKeysFor). */
  show: string;
  /** The key (KeyboardEvent.key, lower case) that runs it, when it is a single key. */
  key?: string;
  /** Or the key's place on the keyboard (KeyboardEvent.code), with Shift held. */
  code?: string;
  /** Shift must be held (true) or must not be (false); undefined: either. */
  shift?: boolean;
  /** No key of its own, but the user may give it one. */
  assignable?: true;
  /** What the sheet says after the keys: a gesture that goes with them and cannot be changed. */
  extra?: string;
}

export const SHORTCUTS: Shortcut[] = [
  { id: 'tool:select', group: 'Tools', label: t('Select, move and turn'), show: '[V]', key: 'v' },
  { id: 'tool:select', group: 'Tools', label: '', show: '', key: 'm' },      // the Move tool's old key (#360)
  { id: 'tool:walls', group: 'Tools', label: t('Walls'), show: '[L]', key: 'l', shift: false },
  { id: 'tool:openings', group: 'Tools', label: t('Doors & windows'), show: '[O]', key: 'o' },
  { id: 'tool:rooms', group: 'Tools', label: t('Rooms'), show: '[G]', key: 'g', shift: false },
  { id: 'tool:stairs', group: 'Tools', label: t('Stairs'), show: '[U]', key: 'u', shift: false },
  { id: 'furniture', group: 'Tools', label: t('Furniture (opens the library)'), show: '[I]', key: 'i', shift: false },
  { id: 'tool:devices', group: 'Tools', label: t('Devices'), show: '[B]', key: 'b' },
  { id: 'tool:roof', group: 'Tools', label: t('Roof'), show: '[K]', key: 'k' },
  { id: 'tool:paint', group: 'Tools', label: t('Paint · pick up a colour · one step wider'), show: '[P]', key: 'p', extra: t('[Shift]-click · [Alt]-click') },
  // #575: every letter is taken, so these have no key of their own; the sheet lets the user give them one
  { id: 'tool:dimension', group: 'Tools', label: t('Dimension'), show: '', assignable: true },
  { id: 'tool:underlay', group: 'Tools', label: t('Underlay image'), show: '', assignable: true },
  { id: 'tool:guides', group: 'Tools', label: t('Guides'), show: '', assignable: true },
  { id: 'tool:section', group: 'Tools', label: t('Section line'), show: '', assignable: true },
  { id: 'tool:hidden', group: 'Tools', label: t('In the walls'), show: '', assignable: true },
  { id: 'tool:railings', group: 'Tools', label: t('Railings'), show: '', assignable: true },   // #762
  { id: 'tool:measure', group: 'Tools', label: t('Measure (temporary)'), show: '[T]', key: 't', shift: false },

  { id: 'draw:finish', group: 'While drawing', label: t('Finish'), show: t('[Enter] · double-click') },
  { id: 'draw:back', group: 'While drawing', label: t('Undo the last point'), show: '[Backspace]' },
  { id: 'draw:cancel', group: 'While drawing', label: t('Cancel, then deselect'), show: '[Esc]' },
  { id: 'draw:axis', group: 'While drawing', label: t('Drawing, or dragging a point: straight lines · moving a thing: along an axis'), show: t('hold [Shift]') },
  { id: 'draw:nosnap', group: 'While drawing', label: t('Suspend all snapping: grid, walls, guides'), show: t('hold [Alt]') },
  { id: 'draw:copy', group: 'While drawing', label: t('Copy furniture instead of moving it'), show: t('hold [Mod]') },
  // #199: the option bar's keys (option-bar.ts). No `key`, so the table never runs them itself.
  { id: 'bar:chip', group: 'While drawing', label: t('Pick a type chip (first row of the bar)'), show: '[Shift+1]–[3] · [4]–[9]' },
  { id: 'bar:mode', group: 'While drawing', label: t('Draw mode: Points · Rectangle · Freehand'), show: '[J] · [Y] · [Z]' },

  { id: 'site', group: 'View', label: t('Whole plot: the house and garden'), show: '[1]', key: '1' },
  { id: 'view:plan', group: 'View', label: t('Plan'), show: '[2]', key: '2' },
  { id: 'view:floor', group: 'View', label: '3D', show: '[3]', key: '3' },
  { id: 'floor', group: 'View', label: t('Floor up · down'), show: '[PgUp] [PgDn]' },
  { id: 'whole', group: 'View', label: t('Whole walls (3D)'), show: '[H]', key: 'h', shift: false },
  { id: 'surroundings', group: 'View', label: t('Garden and floors below (3D)'), show: '[C]', key: 'c' },
  // #337: no `key`, so the table never runs it; xray-ui.ts takes the key by its place, down and up
  { id: 'xray', group: 'View', label: t('X-ray: see through walls and roofs (3D)'), show: t('hold [§] or [`]') },
  { id: 'fit', group: 'View', label: t('Fit the floor'), show: '[F]', key: 'f', shift: false },
  { id: 'fit-selection', group: 'View', label: t('Fit the selection'), show: '[Shift+F]', key: 'f', shift: true },
  { id: 'fit-house', group: 'View', label: t('Fit the whole house'), show: '[Home]' },

  // the camera's own history (#347); by the key's place, as Shift + comma types ; or < by layout
  { id: 'view-back', group: 'View', label: t('Camera back'), show: '[Shift+,]', code: 'Comma' },
  { id: 'view-forward', group: 'View', label: t('Camera forward'), show: '[Shift+.]', code: 'Period' },
  { id: 'look:back', group: 'View', label: t('Back to what you looked at'), show: '[,]', key: ',' },     // #316
  { id: 'look:forward', group: 'View', label: t('Forward again'), show: '[.]', key: '.' },
  { id: 'cam:pan', group: 'Move the camera', label: t('Pan (arrows: with nothing selected)'), show: t('[W] [A] [S] [D] · arrows') },
  { id: 'cam:fast', group: 'Move the camera', label: t('Pan faster'), show: t('hold [Shift]') },
  { id: 'cam:orbit', group: 'Move the camera', label: t('Orbit (3D)'), show: t('[Q] [E] · drag') },
  { id: 'cam:pane', group: 'Move the camera', label: t('Side by side: the view used last moves'), show: t('click · wheel · [Tab]') },
  { id: 'zoom-in', group: 'Move the camera', label: t('Zoom in'), show: '[+]', key: '+', extra: t('wheel') },
  { id: 'zoom-in', group: 'Move the camera', label: '', show: '', key: '=' },
  { id: 'zoom-out', group: 'Move the camera', label: t('Zoom out'), show: '[−]', key: '-', extra: t('wheel') },
  { id: 'cam:mouse', group: 'Move the camera', label: t('Pan with the mouse'), show: t('[Space]-drag · right-drag') },

  // several things at once (#209)
  { id: 'sel:add', group: 'Selection', label: t('Add or take out'), show: t('[Shift]-click') },
  { id: 'sel:surface', group: 'Selection', label: t('Select a floor or the ground (Select) · or a room’s name'), show: t('double-click') },
  { id: 'sel:box', group: 'Selection', label: t('Box (Select, plan): to the right inside · to the left touched'), show: t('[Shift]-drag') },
  { id: 'sel:next', group: 'Selection', label: t('Next object underneath (Select)'), show: t('[Alt]-click') },
  { id: 'sel:type', group: 'Selection', label: t('All of this type'), show: '[Shift+T]', key: 't', shift: true },
  { id: 'sel:room', group: 'Selection', label: t('Everything in this room'), show: '[Shift+G]', key: 'g', shift: true },
  { id: 'sel:hide', group: 'Selection', label: t('Hide the selection'), show: '[Shift+H]', key: 'h', shift: true },
  { id: 'sel:isolate', group: 'Selection', label: t('Show only the selection'), show: '[Shift+I]', key: 'i', shift: true },
  { id: 'sel:lock', group: 'Selection', label: t('Lock or unlock'), show: '[Shift+L]', key: 'l', shift: true },
  { id: 'sel:restore', group: 'Selection', label: t('Show and unlock everything'), show: '[Shift+U]', key: 'u', shift: true },
  // the canvas from the keyboard (#482, canvas-keys.ts); no `key`: the canvas takes them itself
  { id: 'canvas:step', group: 'Selection', label: t('On the drawing: next · previous thing'), show: '[Tab] · [Shift+Tab]' },
  { id: 'canvas:open', group: 'Selection', label: t('Its properties (after Tab) · back'), show: t('[Enter] · [Esc]') },
  { id: 'point:remove', group: 'Selection', label: t('Garden shapes: remove the point you clicked'), show: '[Del]' },
  { id: 'point:edit', group: 'Selection', label: t('Garden shapes: add or remove a point (or click a +)'), show: t('[Alt]-click') },
  { id: 'delete', group: 'Selection', label: t('Delete'), show: '[Del]' },
  { id: 'turn', group: 'Selection', label: t('Turn 90° · back'), show: '[R] · [Shift+R]' },
  { id: 'flip-door', group: 'Selection', label: t('Flip a door: hinge · swing'), show: '[X] · [Shift+X]' },
  { id: 'nudge', group: 'Selection', label: t('Nudge · ten steps · 1 cm'), show: t('arrows · [Shift] · [Alt]') },
  { id: 'copy', group: 'Selection', label: t('Copy · paste at the pointer'), show: '[Mod+C] · [Mod+V]' },
  { id: 'duplicate', group: 'Selection', label: t('Duplicate'), show: '[Mod+D]' },
  { id: 'clearance', group: 'Selection', label: t('Type a distance to a wall (Enter: after a click)'), show: t('[Enter] · [0]') },
  { id: 'deselect', group: 'Selection', label: t('Deselect'), show: '[Esc]' },

  { id: 'open', group: 'File', label: t('Open'), show: '[Mod+O]' },
  { id: 'save', group: 'File', label: t('Save · Save as'), show: '[Mod+S] · [Mod+Shift+S]' },
  { id: 'undo', group: 'File', label: t('Undo · Redo'), show: '[Mod+Z] · [Mod+Shift+Z]' },

  // #585: only in "Compare on the plan" (version-plan.ts)
  { id: 'diff:next', group: 'View', label: t('Next change (comparing versions)'), show: '[F8]', key: 'F8', shift: false },
  { id: 'diff:prev', group: 'View', label: t('Previous change (comparing versions)'), show: '[Shift+F8]', key: 'F8', shift: true },
  { id: 'find', group: 'Help', label: t('Search or run a command'), show: '[Mod+K]' },     // find.ts
  { id: 'help', group: 'Help', label: t('This sheet'), show: '[?]', key: '?' },
  { id: 'task', group: 'Help', label: t('Add a task (development)'), show: '[N]', key: 'n' },
];

const TOOL_NAMES: Record<string, string> = { walls: t('Walls'), openings: t('Doors & windows'), rooms: t('Rooms'), guides: t('Guides') };
const COLUMNS: Group[][] = [['Tools', 'While drawing'], ['View', 'Move the camera', 'Help'], ['Selection', 'File', 'Drawing tools']];

// --- the user's own keys (#349, keymap.ts), kept in this browser ----------------------------------------------

/** The combinations of each shortcut that can be changed, as the table has them. */
export const DEFAULT_KEYS: Defaults = {};
for (const s of SHORTCUTS) {
  const c: Combo | null = s.code ? { code: s.code, shift: true } : s.key ? { key: s.key, ...(s.shift === undefined ? {} : { shift: s.shift }) } : null;
  if (c || s.assignable) (DEFAULT_KEYS[s.id] ??= []).push(...(c ? [c] : []));
}
DEFAULT_KEYS[HELD] = [...XRAY_CODES].map((code) => ({ code }));

function load(): Overrides {
  try { return readKeys(DEFAULT_KEYS, globalThis.localStorage?.getItem(STORE) ?? null); } catch { return {}; }
}
let own = load();
const listeners = new Set<() => void>();
/** Called after a key has changed: what shows one writes it again. */
export function onKeysChanged(fn: () => void): void { listeners.add(fn); }

function keep(next: Overrides): void {
  own = next;
  try {
    if (Object.keys(own).length) globalThis.localStorage?.setItem(STORE, writeKeys(own));
    else globalThis.localStorage?.removeItem(STORE);
  } catch { /* for this page only */ }
  for (const fn of listeners) fn();
}

export const combosOf = (id: string): Combo[] => effective(DEFAULT_KEYS, own, id);
/** Does the shortcut run by something else than the table says? */
export function changed(id: string): boolean {
  if (!DEFAULT_KEYS[id]) return false;
  const usual = DEFAULT_KEYS[id]![0], now = combosOf(id)[0];
  return Object.hasOwn(own, id) || (!!usual && (!now || !same(now, usual)));
}

export const isMac = (): boolean => /Mac|iPhone|iPad|iPod/.test(globalThis.navigator?.platform ?? '');
/** "Mod+Shift+S" as this computer writes it; for the few keys shown outside the table. */
export const written = (spec: string): string => writeKeysFor(spec, isMac());
const comboText = (c: Combo): string => joinKeys(parts(c, isMac()), isMac());
const plain = (show: string): string => show.replace(/\[([^\]]+)\]/g, '$1');
const forPlatform = (show: string): string => show.replace(/\[([^\]]+)\]/g, (_, k: string) => `[${written(k)}]`);

// `show` and `extra` read as this computer writes them, and a changed shortcut shows its own keys
for (const s of SHORTCUTS) {
  const usual = s.show, extra = s.extra;
  if (extra) Object.defineProperty(s, 'extra', { enumerable: true, get: () => forPlatform(extra) });
  Object.defineProperty(s, 'show', {
    enumerable: true,
    get: () => {
      if (!s.label || !changed(s.id)) return forPlatform(usual);
      const c = combosOf(s.id)[0];
      return !c ? '' : s.id === HELD ? t('hold {key}', { key: `[${comboText(c)}]` }) : `[${comboText(c)}]`;
    },
  });
}

const entry = (id: string) => SHORTCUTS.find((x) => x.id === id);

const store: KeyStore = {
  name: (id) => entry(id)?.label ?? id,
  show: (id) => entry(id)?.show ?? '',
  caps: (show) => keyCaps(show),
  changed,
  mac: isMac,
  refusal,
  note: claimed,
  owners: (id, c) => owners(DEFAULT_KEYS, own, forId(id, c), id),
  takers: (id) => takers(DEFAULT_KEYS, own, id),
  set: (id, c) => keep(assign(DEFAULT_KEYS, own, id, c && forId(id, c))),
  reset: (id) => keep(reset(DEFAULT_KEYS, own, id)),
};

/** The shortcut a key press runs (no Ctrl, Cmd or Alt), if any. */
/** The hook main.ts runs before shortcutFor: the option bar's keys (#199). True if the key was used. */
export function barKeyPressed(e: KeyboardEvent): boolean {
  return pressBarKey(e);
}

export function shortcutFor(e: KeyboardEvent): Shortcut | undefined {
  let found: { id: string; rank: number } | undefined;
  for (const id of Object.keys(DEFAULT_KEYS)) {
    if (id === HELD) continue;                                   // held, not run: xray-ui.ts
    for (const c of combosOf(id)) {
      if (!matches(c, e)) continue;
      const rank = c.code ? 3 : c.shift === undefined ? 1 : 2;   // by place, then the exact Shift
      if (!found || rank > found.rank) found = { id, rank };
    }
  }
  return found && entry(found.id);
}

/** The keys as plain text, for a tooltip ("L", "Shift F"); empty when it has none. */
export function keyText(id: string): string {
  const s = entry(id);
  if (!s) return '';
  if (changed(id) && id !== HELD) { const c = combosOf(id)[0]; return c ? comboText(c) : ''; }
  return plain(s.show);
}

/** " (K)" for the end of a sentence about a tool; empty when it has no key. */
export function inBrackets(id: string): string {
  const k = keyText(id);
  return k ? ` (${k})` : '';
}

/** "Label (keys)", for a button's title. `n`: which half of a shared row ("Undo · Redo"). */
export function tip(label: string, id: string, n?: number): string {
  const k = n === undefined ? keyText(id) : keyText(id).split(' · ')[n] ?? '', extra = id === 'tool:paint' ? entry(id)?.extra : '';
  return k ? `${label} (${[k, extra && plain(extra)].filter(Boolean).join(' · ')})` : label;
}

export function keyCaps(show: string): HTMLElement {
  const span = document.createElement('span');
  span.className = 'keys';
  for (const part of show.split(/(\[[^\]]+\])/)) {
    if (!part) continue;
    if (part.startsWith('[')) {
      const k = document.createElement('kbd');
      k.textContent = part.slice(1, -1);
      span.append(k);
    } else span.append(part.trim() === '' ? ' ' : part);
  }
  return span;
}

let sheet: HTMLElement | null = null;
let opener: HTMLElement | null = null;

export function helpOpen(): boolean { return !!sheet; }

/** Show or hide the shortcut sheet: a modal that ? or Esc closes. */
export function toggleHelp(show = !sheet): void {
  if (!show) {
    stopRecording();
    sheet?.remove();
    sheet = null;
    opener?.focus();
    opener = null;
    return;
  }
  if (sheet) return;
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const root = document.createElement('div');
  root.id = 'help';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', t('Keyboard shortcuts'));
  const card = document.createElement('div');
  card.className = 'sheet';
  const head = document.createElement('div');
  head.className = 'help-head';
  const h = document.createElement('h2');
  h.textContent = t('Keyboard shortcuts');
  const button = (label: string, run: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.onclick = run;
    return b;
  };
  const close = button(t('Close'), () => toggleHelp(false));
  const lesson = button(t('Practice lesson'), () => { toggleHelp(false); window.dispatchEvent(new Event('home-studio:lesson')); });   // #402
  lesson.id = 'help-lesson';
  const resetAll = button(t('Reset all'), async () => {
    stopRecording();
    if (!await askYes(t('Put every shortcut back to its usual key?'), t('Reset all'), true)) return;
    keep({});
    draw();
    live.textContent = t('Every shortcut has its usual key again.');
    close.focus();
  });
  resetAll.id = 'help-reset-all';
  head.append(h, lesson, resetAll, close);
  const note = document.createElement('p');
  note.className = 'muted help-note';
  note.textContent = t('A key in a box can be changed: press it, then the new keys. Your keys are kept in this browser.');
  const live = document.createElement('div');
  live.id = 'help-live';
  live.className = 'sr-only';
  live.setAttribute('role', 'status');
  const cols = document.createElement('div');
  cols.className = 'cols';
  const draw = () => {
    resetAll.hidden = !Object.keys(own).length;
    cols.replaceChildren(...COLUMNS.map((groups) => {
      const col = document.createElement('div');
      for (const g of groups) {
        const h4 = document.createElement('h4');
        h4.textContent = t(g);
        col.append(h4);
        for (const s of SHORTCUTS.filter((x) => x.group === g && x.label)) {
          if (DEFAULT_KEYS[s.id]) col.append(keyButton(store, s.id, s.extra ?? '', live, draw));
          else col.append(row(s.label, s.show));
        }
        if (g === 'Drawing tools') col.append(...TOOL_KEYS.map((x) => row((TOOL_NAMES[x.tool] ?? x.tool) + ': ' + x.label, forPlatform(x.show))));
      }
      return col;
    }));
  };
  draw();
  card.append(head, note, cols, live);
  root.append(card);
  root.onclick = e => { if (e.target === root) toggleHelp(false); };
  document.body.append(root);
  sheet = root;
  // the focus stays in the sheet: Tab goes round its buttons
  root.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const all = [...card.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].filter((b) => !b.hidden);
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0 || (e.shiftKey ? at === 0 : at === all.length - 1)) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0]?.focus(); }
  });
  close.focus();
}

function row(label: string, show: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'k';
  const span = document.createElement('span');
  span.textContent = label;
  el.append(span, keyCaps(show));
  return el;
}
