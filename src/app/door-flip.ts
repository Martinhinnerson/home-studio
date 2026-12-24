// Flip a door (#93): its hinge to the other end of the gap, or its swing to the other side of the wall.
// One opening.set through the command layer, so one undo step; used by the Properties buttons and the X
// and Shift+X keys in every tool (the Doors & windows tool has the same keys for its own selection).
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';

export type Flip = 'hinge' | 'swing';

/** The selected door, or null when the selection is not a door on a wall. */
export function selectedDoor(ed: Editor): { wall: string; index: number } | null {
  const s = ed.selection;
  if (!ed.doc || s?.kind !== 'opening' || !s.wall || s.index === undefined) return null;
  const o = ed.doc.get([...ed.doc.pathOf(s.wall), 'openings', s.index]) as { type?: string } | undefined;
  return o?.type === 'door' ? { wall: s.wall, index: s.index } : null;
}

/** What flipDoor() does, for the menu to preview too (#340); null when no door is selected. */
export function flipCommands(ed: Editor, what: Flip): EditCommand[] | null {
  const door = selectedDoor(ed);
  return door && [{ op: 'opening.set', opening: `${door.wall}.openings[${door.index}]`, flip: [what] }];
}

/** Flip the selected door's hinge or swing; false when no door is selected or the edit was refused. */
export function flipDoor(ed: Editor, what: Flip): boolean {
  const door = selectedDoor(ed), cmds = flipCommands(ed, what);
  if (!door || !cmds) return false;
  if (!ed.edit((d) => { applyCommands(d, cmds); })) return false;
  ed.select(ed.openingSel(door.wall, door.index));
  return true;
}
