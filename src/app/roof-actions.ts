// What the keys, the right-click menu, the command box and Properties do to a selected roof (#872): turn, move a
// step, duplicate, delete, and go to the roof level, where its handles are. The same wherever the file keeps the roof.
import { rawRoofs, roofAt, roofPart, roofRef } from '../core/roof-level.ts';
import type { House } from '../core/spec.ts';
import { arrowStep } from './arrow-step.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';

type Ed = Pick<Editor, 'house' | 'raw' | 'selected' | 'selection'>;
export interface SelectedRoof { i: number; ref: string; /** it follows curved walls: it has their place and size */ follows: boolean }

/** The one selected roof, not a dormer or roof window on it. */
export function selectedRoof(ed: Ed): SelectedRoof | null {
  const s = ed.selection, at = s?.kind === 'roof' && ed.selected.length === 1 ? roofAt(s.path) : null, roof = at && ed.house?.site.roofs[at.i];
  return roof && !roofPart(s!.path) ? { i: at.i, ref: roofRef(ed.house!, at.i), follows: !!roof.outline } : null;
}

export function turnRoofCommands(ed: Ed, deg: number): EditCommand[] {
  const r = selectedRoof(ed);
  return r && !r.follows ? [{ op: 'roof.turn', roof: r.ref, deg }] : [];
}
export function copyRoofCommands(ed: Ed): EditCommand[] {
  const r = selectedRoof(ed);
  return r && !r.follows ? [{ op: 'roof.copy', roof: r.ref }] : [];
}

/** Delete for a roof or a dormer (a roof window has its own); roofs that ran into the roof stand by themselves. */
export function roofDeletion(house: House, raw: unknown, s: Pick<Selection, 'path'>): EditCommand[] | null {
  const at = roofAt(s.path), roof = at && house.site.roofs[at.i];
  if (!at || !roof || at.w !== undefined || at.solar !== undefined) return null;
  const ref = roofRef(house, at.i);
  if (at.k !== undefined) return [{ op: 'dormer.delete', dormer: `${ref}.dormers[${at.k}]` }];
  const joined = rawRoofs(raw).flatMap((r, i) => (i !== at.i && r?.joins === roof.name || r?.continues === roof.name ? [{ op: 'roof.set', roof: roofRef(house, i), [r.joins === roof.name ? 'joins' : 'continues']: null } as EditCommand] : []));
  return [...joined, { op: 'roof.delete', roof: ref }];
}

/** One step of undo; the roof (or the copy) is selected after it. False: refused, and said why. */
function run(ed: Editor, cmds: EditCommand[]): boolean {
  let changes: Record<string, any>[] = [];
  if (!cmds.length || !ed.edit((d) => { changes = applyCommands(d, cmds); })) return false;
  const src = changes.at(-1)?.src;
  if (typeof src === 'string') ed.select(ed.selectionFrom({ src }));
  return true;
}
const followsWalls = (ed: Editor): boolean => {
  if (!selectedRoof(ed)?.follows) return false;
  ed.toast(t('This roof follows the walls under it. Choose a rectangle under Covers in Properties to move or size it.'));
  return true;
};
/** False: no roof is selected. */
export function turnRoof(ed: Editor, deg: number): boolean {
  if (!selectedRoof(ed)) return false;
  if (!followsWalls(ed)) run(ed, turnRoofCommands(ed, deg));
  return true;
}
export function duplicateRoof(ed: Editor): boolean {
  if (!selectedRoof(ed)) return false;
  if (!followsWalls(ed)) run(ed, copyRoofCommands(ed));
  return true;
}
/** An arrow key at the roof level, where the roof's own directions are the screen's. */
export function nudgeRoof(ed: Editor, e: KeyboardEvent): boolean {
  const r = ed.vp.roof ? selectedRoof(ed) : null, by = r && arrowStep(ed, e);
  if (!r || !by) return false;
  if (!followsWalls(ed)) run(ed, [{ op: 'roof.move', roof: r.ref, by }]);
  return true;
}
