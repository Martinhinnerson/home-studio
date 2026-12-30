// "Make it a drawn area" (#861): the button in a placed paving's, hedge's, fence's, pond's or flowerbed's
// Properties, the right-click menu and the Ctrl/⌘+K box. One item.to-feature command, so one step of undo; what is
// drawn another way is said (core/ops/item-to-feature.ts).
import { canBeDrawn, type DrawnNote } from '../core/ops/item-to-feature.ts';
import type { AddCommand } from './command-list.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';

const NOTES: Record<DrawnNote, () => string> = {
  bumps: () => t('The leafy bumps on top of the hedge are not drawn.'),
  posts: () => t('The fence is drawn with posts and boards.'),
  hollow: () => t('The water lies a little below the ground, and its stones are drawn as one edge.'),
  flowers: () => t('The flowers stand in other places in the bed.'),
  slope: () => t('It now follows the slope of the ground.'),
  laid: () => t('The plain colour is drawn laid in a paving pattern.'),
  'ha-none': () => t('The mark that it has no Home Assistant entity is gone.'),
  exterior: () => t('It is now also shown in the views inside the house.'),
  grows: () => t('It no longer grows from its planting date in a simulated season.'),
  marks: () => t('Its height above the ground is no longer protected as measured.'),
};

/** The uid of the one selected thing that can be made a drawn area. */
export function drawableUid(ed: Editor): string | undefined {
  const s = ed.selection;
  if (ed.selected.length !== 1 || s?.kind !== 'item' || !s.uid || s.path[0] !== 'site' || s.path[1] !== 'outdoor') return undefined;
  return canBeDrawn(ed.doc?.get(s.path) as { type?: unknown; model?: unknown } | undefined) ? s.uid : undefined;
}

export function makeDrawnArea(ed: Editor, uid: string): void {
  let notes: DrawnNote[] = [];
  const done = ed.edit((doc) => {
    const [change] = applyCommands(doc, [{ op: 'item.to-feature', id: uid } as EditCommand]);
    notes = (change?.codes as DrawnNote[] | undefined) ?? [];
  });
  if (!done) return;
  ed.select(ed.selectionFrom({ uid }));
  ed.toast([t('It is a drawn area now. Undo takes it back.'), ...notes.map((n) => NOTES[n]())].join(' '));
}

export function drawnAreaCommands(ed: Editor, add: AddCommand): void {
  const uid = drawableUid(ed);
  add('make-drawn', t('House'), t('Make it a drawn area'), () => makeDrawnArea(ed, uid!), { reason: uid ? '' : t('Select a placed paving, hedge, fence, pond or flowerbed first') });
}
