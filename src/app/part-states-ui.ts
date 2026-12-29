// Today's house and the planned one in the editor (#935): a planned part that replaces something is shown with what it
// replaces out of the house, or not shown with today's things back; never both. Which one is view state
// (object-states.ts), kept in this browser with what is hidden (house-parts-ui.ts). Also what a part's menu does with
// what it replaces. The two states are made in core/part-states.ts.
import { MemberIndex, memberPaths, replacedPaths, type HousePart } from '../core/house-parts.ts';
import { askConfirm } from './ask-dialog.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { run, selectedMembers, selectPaths } from './house-parts-ui.ts';
import { t, tn } from './i18n.ts';
import { refOf } from './selection-set.ts';

/** Is the part in the house as it is shown? */
export const partShown = (ed: Editor, id: string): boolean => !ed.states.off.includes(id);

/** Show these planned parts (without what they replace), or what is there today. */
export function showParts(ed: Editor, ids: readonly string[], on: boolean): boolean {
  if (!ids.filter((id) => ed.states.showPart(id, on)).length) return false;
  const rest = ed.selected.filter((s) => !ed.states.out(refOf(s)));
  if (rest.length !== ed.selected.length) ed.select(rest[0] ?? null, rest.slice(1));
  ed.rebuild();
  ed.emit('selection');
  return true;
}

/** Today's house everywhere, or the planned one. */
export function showPlannedHouse(ed: Editor, on: boolean): void {
  showParts(ed, ed.states.switching, on);
  ed.toast(on ? t('The planned house is shown.') : t('Today’s house is shown.'));
}

/** Bring a thing back that is not in the house as it is shown; what to say, or '' when it was there. */
export function bringBack(ed: Editor, ref: string): string {
  const said: string[] = [];
  for (let n = 0; n < 5; n++) {                  // more than one part can name it
    const by = ed.states.outBy(ref);
    if (!by) break;
    if (!ed.states.switches(by.part.id)) return t('{name} is built and has replaced it. Contents › Parts can delete it.', { name: by.part.name });
    showParts(ed, [by.part.id], !by.replaced);
    said.push(by.replaced ? t('Today’s house is shown, without {name}.', { name: by.part.name }) : t('{name} is shown, without what it replaces.', { name: by.part.name }));
  }
  return said.at(-1) ?? '';
}

/** "Replace the selection": the part takes the place of what is selected. */
export function replaceSelection(ed: Editor, part: HousePart): void {
  const { refs, left } = selectedMembers(ed);
  const index = new MemberIndex(ed.raw), mine = new Set(memberPaths(ed.raw, part, index).map((p) => p.join('/')));
  if (refs.some((r) => mine.has(index.path(r)!.join('/')))) return ed.toast(t('A thing cannot be both in {name} and replaced by it. Take it out of the part first.', { name: part.name }));
  if (!refs.length || !run(ed, [{ op: 'part.set', id: part.id, add_replaces: refs } as EditCommand])) return;
  const said = [part.built === false
    ? tn(refs.length, '{name} replaces {n} thing: it is there today, and gone in the planned house.', '{name} replaces {n} things: they are there today, and gone in the planned house.', { name: part.name })
    : tn(refs.length, '{name} has replaced {n} thing: it stays in the file, and is not in the house.', '{name} has replaced {n} things: they stay in the file, and are not in the house.', { name: part.name })];
  if (left) said.push(tn(left, '{n} thing cannot be in a part and was left out.', '{n} things cannot be in a part and were left out.'));
  ed.toast(said.join(' '));
}

/** The selected things that the part replaces, as they are named to it. */
export function replacedSelected(ed: Editor, part: HousePart): string[] {
  if (!part.replaces?.length || !ed.selected.length) return [];
  const index = new MemberIndex(ed.raw), out = new Set(replacedPaths(ed.raw, part, index).map((p) => p.join('/')));
  return selectedMembers(ed).refs.filter((r) => out.has(index.path(r)!.join('/')));
}
export function keepSelection(ed: Editor, part: HousePart): void {
  const refs = replacedSelected(ed, part);
  if (refs.length && run(ed, [{ op: 'part.set', id: part.id, remove_replaces: refs } as EditCommand]))
    ed.toast(tn(refs.length, '{n} thing stays when {name} is built.', '{n} things stay when {name} is built.', { name: part.name }));
}

/** Show today's house where the part will be, with what it replaces selected. */
export function selectReplaced(ed: Editor, part: HousePart): void {
  showParts(ed, [part.id], false);
  selectPaths(ed, replacedPaths(ed.raw, part), t('What {name} replaces is not in the house any more.', { name: part.name }));
}

/** A built part's old things leave the file, and the part no longer names them: one undo step. */
export async function deleteReplaced(ed: Editor, part: HousePart): Promise<void> {
  const refs = replacedNames(ed, part), clear = { op: 'part.set', id: part.id, replaces: [] };
  if (!refs.length) return void run(ed, [clear as EditCommand]);
  const cmds = (drop: boolean) => [{ op: 'group.delete', refs, ...(drop ? { drop_refs: true } : {}) }, clear] as unknown as EditCommand[];
  let bound = '';
  try { applyCommands(ed.doc!.clone(), cmds(false)); } catch (e) {
    bound = /would drop (.*); pass drop_refs/.exec((e as Error).message)?.[1] ?? '';
    if (!bound) return ed.toast((e as Error).message);
  }
  const what = tn(refs.length, 'It is not in the house any more, only in the file. {n} thing is deleted.', 'They are not in the house any more, only in the file. {n} things are deleted.')
    + (bound ? ' ' + t('The links to {bound} go too.', { bound }) : '');
  if (await askConfirm(t('Delete what {name} replaced?', { name: part.name }), what, t('Delete')) && run(ed, cmds(!!bound)))
    ed.toast(tn(refs.length, '{n} thing deleted.', '{n} things deleted.'));
}
/** What it replaces, a wall's own doors and windows left to the wall. */
function replacedNames(ed: Editor, part: HousePart): string[] {
  const index = new MemberIndex(ed.raw), at = (part.replaces ?? []).map((r) => ({ r, p: index.path(r)?.join('/') })).filter((x) => x.p !== undefined);
  return at.filter((x) => !at.some((y) => x.p!.startsWith(`${y.p}/`))).map((x) => {
    const p = index.path(x.r)!;
    return p[0] === 'floors' && p[2] === 'rooms' ? `${ed.raw.floors[p[1] as number].id}.rooms[${p[3]}]` : x.r;
  });
}
