// Hooks between the drawing tools (tools.ts, tool-*.ts) and the editor's chrome (main.ts). Shared by
// the tools worker and the menus worker: add to this file, don't change what is here.
//
// 1. Notes: a tool reports an error ("would strand an opening") or a hint ("type 3.5 < 90") with
//    toolNote(). The tools already show it beside the pointer themselves; main.ts may also show it in
//    #hint by subscribing: onToolNote((n) => n ? showHint(n.text, n.kind) : restoreHint()).
// 2. Keys: tool.key(e) runs before the shortcut table, so a tool may take these while it is active.
//    The `?` sheet can list TOOL_KEYS. No tool binds W, A, S, D or the arrow keys.
import { t } from './i18n.ts';

export type ToolNoteKind = 'error' | 'warning' | 'info';
export interface ToolNote { tool: string; kind: ToolNoteKind; text: string }

type Listener = (note: ToolNote | null) => void;
const listeners = new Set<Listener>();
let current: ToolNote | null = null;

/** Report (or with null clear) the active tool's note. */
export function toolNote(note: ToolNote | null): void {
  if (JSON.stringify(note) === JSON.stringify(current)) return;
  current = note;
  for (const fn of listeners) fn(note);
}

/** The latest note (null: none). */
export function currentToolNote(): ToolNote | null { return current; }

/** Subscribe; returns the unsubscribe function. */
export function onToolNote(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Keys the drawing tools take while active (for the shortcut sheet). */
export const TOOL_KEYS: { tool: string; show: string; label: string }[] = [
  { tool: 'walls', show: '[0-9] · [X] [Y]', label: t('Type a length (3.5, 3.5 < 90, x 2 y 1), Enter draws it') },
  { tool: 'walls', show: 'hold [Alt]', label: t('Drag an end or a wall without its joined walls') },
  { tool: 'walls', show: t('[Enter] · [Esc]'), label: t('End the chain · drop the pending segment') },
  { tool: 'openings', show: '[0-9]', label: t('Type an offset: 1.2 from the start, 0.8 e from the end, 2 c centre') },
  { tool: 'openings', show: '[X] · [Shift+X]', label: t('Flip the selected door\'s hinge · its swing') },
  { tool: 'paint', show: '[X]', label: t('Swap the two colours, also on what was just painted') },
  { tool: 'rooms', show: t('[Backspace] · [Enter]'), label: t('Remove the last corner · finish the outline') },
  { tool: 'rooms', show: '[Del]', label: t('Remove the room corner under the pointer') },
  { tool: 'guides', show: '[0-9]', label: t('Type the distance of the clicked edge or guide') },
  { tool: 'guides', show: t('[Mod]-drag'), label: t('Pull a new guide out of a guide') },
  { tool: 'guides', show: '[Del]', label: t('Remove the selected guide') },
];
