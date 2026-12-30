// "Put it down" (#1001): the button after Base in Properties, the right-click menu and the Ctrl/⌘+K box. The chosen
// furniture and garden things go to the floor, deck, table top or ground under them (core/ops/drop-down.ts), as one
// step of undo, and what each came to stand on is said.
import { dropPlan, type Drop } from '../core/ops/drop-down.ts';
import { itemFindings } from '../core/inspect/items.ts';
import type { AddCommand } from './command-list.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';

/** The uids that can be put down, of what is selected; a locked thing stays out. */
export function droppable(ed: Editor, sels: readonly Selection[] = ed.selected): string[] {
  return sels.flatMap((s) => (s.kind === 'item' && s.uid && !ed.states.isLocked(s.path) && ((s.path[0] === 'floors' && s.path[2] === 'furniture') || (s.path[0] === 'site' && s.path[1] === 'outdoor')) ? [s.uid] : []));
}
/** Those of them that float or have sunk in: the right-click menu names it only then. What hangs on a wall or from the
 *  ceiling does not float; the house check's own rule tells. */
export function hanging(ed: Editor): string[] {
  const { doc, house } = ed;
  if (!doc || !house || !ed.selected.length || ed.selected.length > 50) return [];
  const raw = doc.raw(), floating = new Map<number, Set<string>>();
  const floats = (floor: number, id: string) => {
    if (!floating.has(floor)) floating.set(floor, new Set(itemFindings({ ...house, floors: house.floors.filter((f) => f.id === String(raw.floors[floor]?.id)) }).filter((f) => f.detector === 'floating').flatMap((f) => f.uids ?? [])));
    return floating.get(floor)!.has(id);
  };
  return droppable(ed).filter((id) => {
    try {
      const path = doc.findItem(id)!.path, { by } = dropPlan(raw, path, house);
      return Math.abs(by) > 0.01 && (by > 0 || path[0] === 'site' || floats(Number(path[1]), id));
    } catch { return false; }
  });
}
export const dropCommands = (uids: readonly string[]): EditCommand[] => uids.map((id) => ({ op: 'item.drop-down', id }));

const where = (d: Drop): string => {
  switch (d.on) {
    case 'item': case 'block': return d.name ? t('It stands on {name} now.', { name: d.name }) : t('It stands on what is under it now.');
    case 'deck': return t('It stands on the deck now.');
    case 'balcony': return t('It stands on the balcony now.');
    case 'ground': return t('It stands on the ground now.');
    default: return t('It stands on the floor now.');
  }
};

export function dropPieces(ed: Editor, uids: readonly string[]): void {
  const done: Drop[] = [];
  // tried on a copy first: with nothing to do there is no step of undo
  const run = (doc: Parameters<typeof applyCommands>[0]) => { done.length = 0; for (const c of applyCommands(doc, dropCommands(uids))) done.push(c as unknown as Drop); };
  if (!uids.length || !ed.doc) return;
  try { run(ed.doc.clone()); } catch { /* the edit below says why */ }
  if (done.length && done.every((d) => !d.by)) { ed.toast(uids.length > 1 ? t('They already stand on what is under them.') : t('It already stands on what is under it.')); return; }
  if (ed.edit(run)) ed.toast(uids.length > 1 ? t('They stand on what is under them now.') : where(done[0]!));
}

export function dropButton(ed: Editor, s: Selection): HTMLButtonElement | null {
  const uids = droppable(ed, [s]);
  if (!uids.length) return null;
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.act = 'drop-down';
  b.textContent = t('Put it down');
  b.title = t('Set the height so that it stands on the floor, deck, table or ground under it');
  b.onclick = () => dropPieces(ed, uids);
  return b;
}

export function dropPieceCommands(ed: Editor, add: AddCommand): void {
  const uids = droppable(ed);
  add('drop-down', t('House'), t('Put it down on what is under it'), () => dropPieces(ed, uids), { reason: uids.length ? '' : t('Select furniture or a garden thing first') });
}
