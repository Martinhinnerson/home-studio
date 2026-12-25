// "Make a component from this…" (#547, #549): one action for the inspector's button, the canvas menu (#332) and the
// command search (#217). It asks for a name in the editor's own dialog, then runs component.add and component.use as
// one edit, so one undo step takes it back.

import { applyCommands } from './commands.ts';
import type { Editor } from './editor.ts';
import { askText } from './ask-dialog.ts';
import { componentId, makeableKind, makeComponentCommands } from './component-logic.ts';
import { t } from './i18n.ts';

/** Whether the selection can become a component: all furniture, devices and garden things, all lamps or all stairs. */
export const canMakeComponent = (ed: Editor): boolean => !!ed.doc && makeableKind(ed.selected.map((s) => s.path)) !== null;

/** Ask for a name and make a component from the selection; false when there was nothing to make or it was cancelled. */
export async function makeComponentFromSelection(ed: Editor): Promise<boolean> {
  const sels = ed.selected, raw = ed.raw, doc = ed.doc, before = ed.doc?.toString();
  if (!canMakeComponent(ed)) { ed.toast(t('Select furniture, lamps, stairs or garden things first.')); return false; }
  const first = ed.doc!.get(sels[0]!.path) as Record<string, unknown> | undefined;
  const name = await askText(t('Make a component from this…'), t('Name of the new component'), String(first?.name ?? first?.type ?? first?.kind ?? ''), t('Make|component'));
  if (!name) return false;
  if (ed.doc !== doc || ed.doc?.toString() !== before) return false;     // the house changed while the dialog was open
  const id = componentId(name, Object.keys(raw?.components && typeof raw.components === 'object' ? raw.components : {}));
  const cmds = makeComponentCommands(raw, sels.map((x) => x.path), id);
  if (!cmds) { ed.toast(t('These have no keys in common to share.')); return false; }
  if (!ed.edit((d) => { applyCommands(d, cmds); })) return false;
  ed.toast(t('Component {id} made; {n} follow it.', { id, n: sels.length }));
  return true;
}
