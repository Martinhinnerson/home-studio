// The editor's keyboard shortcuts: one table for the `?` sheet, the tooltips and the keydown handler
// in main.ts, so the three never drift apart. The rule: letters are tools, digits are views, the
// camera uses WASD, Q, E and the arrows, Ctrl is for the file and history.

import { TOOL_KEYS } from './tool-ui.ts';
import { pressBarKey } from './option-bar.ts';
import { t } from './i18n.ts';

export type Group = 'Tools' | 'While drawing' | 'Drawing tools' | 'View' | 'Move the camera' | 'Selection' | 'File' | 'Help';

export interface Shortcut {
  /** What main.ts runs: 'tool:<name>', 'view:<mode>', or a name of its own ('fit', 'whole', …). */
  id: string;
  group: Group;
  label: string;
  /** How the sheet shows the keys: [X] is a key cap, the rest is text ("[Shift] [F]", "hold [Alt]"). */
  show: string;
  /** The key (KeyboardEvent.key, lower case) that runs it, when it is a single key. */
  key?: string;
  /** Or the key's place on the keyboard (KeyboardEvent.code), with Shift held. */
  code?: string;
  /** Shift must be held (true) or must not be (false); undefined: either. */
  shift?: boolean;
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
  { id: 'tool:paint', group: 'Tools', label: t('Paint · pick a material · whole wall line'), show: t('[P] · [Shift]-click · [Alt]-click'), key: 'p' },
  { id: 'tool:measure', group: 'Tools', label: t('Measure (temporary)'), show: '[T]', key: 't', shift: false },

  { id: 'draw:finish', group: 'While drawing', label: t('Finish'), show: t('[Enter] · double-click') },
  { id: 'draw:back', group: 'While drawing', label: t('Undo the last point'), show: '[Backspace]' },
  { id: 'draw:cancel', group: 'While drawing', label: t('Cancel, then deselect'), show: '[Esc]' },
  { id: 'draw:axis', group: 'While drawing', label: t('Drawing or dragging: keep to an axis'), show: t('hold [Shift]') },
  { id: 'draw:nosnap', group: 'While drawing', label: t('Suspend all snapping: grid, walls, guides'), show: t('hold [Alt]') },
  { id: 'draw:copy', group: 'While drawing', label: t('Copy furniture instead of moving it'), show: t('hold [Ctrl] or [⌘]') },
  // #199: the option bar's keys (option-bar.ts). No `key`, so the table never runs them itself.
  { id: 'bar:chip', group: 'While drawing', label: t('Pick a type chip (first row of the bar)'), show: t('[Shift] [1]–[3] · [4]–[9]') },
  { id: 'bar:mode', group: 'While drawing', label: t('Draw mode: Points · Rectangle · Freehand'), show: '[J] · [Y] · [Z]' },

  { id: 'site', group: 'View', label: t('Site: the whole house and garden'), show: '[1]', key: '1' },
  { id: 'view:plan', group: 'View', label: t('Plan'), show: '[2]', key: '2' },
  { id: 'view:floor', group: 'View', label: '3D', show: '[3]', key: '3' },
  { id: 'floor', group: 'View', label: t('Floor up · down'), show: '[PgUp] [PgDn]' },
  { id: 'whole', group: 'View', label: t('Whole walls (3D)'), show: '[H]', key: 'h', shift: false },
  { id: 'surroundings', group: 'View', label: t('Surroundings (3D)'), show: '[C]', key: 'c' },
  // #337: no `key`, so the table never runs it; xray-ui.ts takes the key by its place, down and up
  { id: 'xray', group: 'View', label: t('X-ray: see through walls and roofs (3D)'), show: t('hold [§] or [`]') },
  { id: 'fit', group: 'View', label: t('Fit the floor'), show: '[F]', key: 'f', shift: false },
  { id: 'fit-selection', group: 'View', label: t('Fit the selection'), show: '[Shift] [F]', key: 'f', shift: true },
  { id: 'fit-house', group: 'View', label: t('Fit the whole house'), show: '[Home]' },

  // the camera's own history (#347); by the key's place, as Shift + comma types ; or < by layout
  { id: 'view-back', group: 'View', label: t('Camera back · forward'), show: t('[Shift] [,] · [Shift] [.]'), code: 'Comma' },
  { id: 'view-forward', group: 'View', label: '', show: '', code: 'Period' },
  { id: 'look:back', group: 'View', label: t('Back to what you looked at'), show: '[,]', key: ',' },     // #316
  { id: 'look:forward', group: 'View', label: t('Forward again'), show: '[.]', key: '.' },
  { id: 'cam:pan', group: 'Move the camera', label: t('Pan (arrows: with nothing selected)'), show: t('[W] [A] [S] [D] · arrows') },
  { id: 'cam:fast', group: 'Move the camera', label: t('Pan faster'), show: t('hold [Shift]') },
  { id: 'cam:orbit', group: 'Move the camera', label: t('Orbit (3D)'), show: t('[Q] [E] · drag') },
  { id: 'zoom-in', group: 'Move the camera', label: t('Zoom in · out'), show: t('[+] [−] · wheel'), key: '+' },
  { id: 'zoom-in', group: 'Move the camera', label: '', show: '', key: '=' },
  { id: 'zoom-out', group: 'Move the camera', label: '', show: '', key: '-' },
  { id: 'cam:mouse', group: 'Move the camera', label: t('Pan with the mouse'), show: t('[Space]-drag · right-drag') },

  // several things at once (#209)
  { id: 'sel:add', group: 'Selection', label: t('Add or take out'), show: t('[Shift]-click') },
  { id: 'sel:surface', group: 'Selection', label: t('Select a floor or the ground (Select) · or a room’s name'), show: t('double-click') },
  { id: 'sel:box', group: 'Selection', label: t('Box (Select, plan): to the right inside · to the left touched'), show: t('[Shift]-drag') },
  { id: 'sel:next', group: 'Selection', label: t('Next object underneath (Select)'), show: t('[Alt]-click') },
  { id: 'sel:type', group: 'Selection', label: t('All of this type · all in this room'), show: t('[Shift] [T] · [Shift] [G]'), key: 't', shift: true },
  { id: 'sel:room', group: 'Selection', label: '', show: '', key: 'g', shift: true },
  { id: 'sel:hide', group: 'Selection', label: t('Hide · show only the selection'), show: t('[Shift] [H] · [Shift] [I]'), key: 'h', shift: true },
  { id: 'sel:isolate', group: 'Selection', label: '', show: '', key: 'i', shift: true },
  { id: 'sel:lock', group: 'Selection', label: t('Lock or unlock'), show: '[Shift] [L]', key: 'l', shift: true },
  { id: 'sel:restore', group: 'Selection', label: t('Show and unlock everything'), show: '[Shift] [U]', key: 'u', shift: true },
  // the canvas from the keyboard (#482, canvas-keys.ts); no `key`: the canvas takes them itself
  { id: 'canvas:step', group: 'Selection', label: t('On the drawing: next · previous thing'), show: t('[Tab] · [Shift] [Tab]') },
  { id: 'canvas:open', group: 'Selection', label: t('Its properties (after Tab) · back'), show: t('[Enter] · [Esc]') },
  { id: 'delete', group: 'Selection', label: t('Delete'), show: '[Del]' },
  { id: 'turn', group: 'Selection', label: t('Turn 90° · back'), show: t('[R] · [Shift] [R]') },
  { id: 'flip-door', group: 'Selection', label: t('Flip a door: hinge · swing'), show: t('[X] · [Shift] [X]') },
  { id: 'nudge', group: 'Selection', label: t('Nudge · ten steps · 1 cm'), show: t('arrows · [Shift] · [Alt]') },
  { id: 'copy', group: 'Selection', label: t('Copy · paste at the pointer'), show: t('[Ctrl] [C] · [Ctrl] [V]') },
  { id: 'duplicate', group: 'Selection', label: t('Duplicate'), show: '[Ctrl] [D]' },
  { id: 'clearance', group: 'Selection', label: t('Type a distance to a wall (Enter: after a click)'), show: t('[Enter] · [0]') },
  { id: 'deselect', group: 'Selection', label: t('Deselect'), show: '[Esc]' },

  { id: 'open', group: 'File', label: t('Open'), show: '[Ctrl] [O]' },
  { id: 'save', group: 'File', label: t('Save · Save as'), show: t('[Ctrl] [S] · [Ctrl] [Shift] [S]') },
  { id: 'undo', group: 'File', label: t('Undo · Redo'), show: t('[Ctrl] [Z] · [Ctrl] [Shift] [Z]') },

  { id: 'find', group: 'Help', label: t('Find things and run commands'), show: t('[Ctrl] [K]') },     // find.ts
  { id: 'help', group: 'Help', label: t('This sheet'), show: '[?]', key: '?' },
  { id: 'task', group: 'Help', label: t('Add a task (development)'), show: '[N]', key: 'n' },
];

const TOOL_NAMES: Record<string, string> = { walls: t('Walls'), openings: t('Doors & windows'), rooms: t('Rooms'), guides: t('Guides') };
const COLUMNS: Group[][] = [['Tools', 'While drawing'], ['View', 'Move the camera', 'Help'], ['Selection', 'File', 'Drawing tools']];

/** The shortcut a key press runs (no Ctrl, Cmd or Alt), if any. */
/** The hook main.ts runs before shortcutFor: the option bar's keys (#199). True if the key was used. */
export function barKeyPressed(e: KeyboardEvent): boolean {
  return pressBarKey(e);
}

export function shortcutFor(e: KeyboardEvent): Shortcut | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  return SHORTCUTS.find(s => (s.code ? s.code === e.code && e.shiftKey : s.key === k && (s.shift === undefined || s.shift === e.shiftKey)));
}

/** The keys as plain text, for a tooltip ("L", "Shift F"). */
export function keyText(id: string): string {
  const s = SHORTCUTS.find(x => x.id === id);
  return s ? s.show.replace(/\[([^\]]+)\]/g, '$1') : '';
}

/** "Label (keys)", for a button's title. */
export function tip(label: string, id: string): string {
  const k = keyText(id);
  return k ? `${label} (${k})` : label;
}

function keys(show: string): HTMLElement {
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
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = t('Close');
  close.onclick = () => toggleHelp(false);
  const lesson = document.createElement('button');        // the practice lesson (lesson.ts, #402)
  lesson.type = 'button';
  lesson.id = 'help-lesson';
  lesson.textContent = t('Practice lesson');
  lesson.onclick = () => { toggleHelp(false); window.dispatchEvent(new Event('home-studio:lesson')); };
  head.append(h, lesson, close);
  const cols = document.createElement('div');
  cols.className = 'cols';
  for (const groups of COLUMNS) {
    const col = document.createElement('div');
    for (const g of groups) {
      const h4 = document.createElement('h4');
      h4.textContent = t(g);
      col.append(h4);
      const rows = SHORTCUTS.filter(x => x.group === g && x.label).map(x => ({ label: x.label, show: x.show }));
      if (g === 'Drawing tools') rows.push(...TOOL_KEYS.map(x => ({ label: (TOOL_NAMES[x.tool] ?? x.tool) + ': ' + x.label, show: x.show })));
      for (const s of rows) {
        const row = document.createElement('div');
        row.className = 'k';
        const label = document.createElement('span');
        label.textContent = s.label;
        row.append(label, keys(s.show));
        col.append(row);
      }
    }
    cols.append(col);
  }
  card.append(head, cols);
  root.append(card);
  root.onclick = e => { if (e.target === root) toggleHelp(false); };
  document.body.append(root);
  sheet = root;
  root.addEventListener('keydown', e => {
    if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === close ? lesson : close).focus(); }
  });
  close.focus();
}
