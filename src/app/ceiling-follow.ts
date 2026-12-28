// What a changed ceiling height says in the editor (#775): a toast naming the walls that followed and those that
// kept their own height, with a button that moves the floor above when it is now off, and in the House tab a note when the ceiling no longer meets the floor above, with one
// button that moves that floor and the ones over it (core/ops/floor-height.ts).
import { isStructure, levelGapOf, levelOf, watchCeilings, type CeilingWalls, type LevelGap, type OwnWall } from '../core/ops/floor-height.ts';
import { showLength } from '../core/display-units.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { HouseDocument } from './document.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { t, tn } from './i18n.ts';

const NAMED = 3;

// The gap there was before a ceiling change broke it, so that the move puts it back. Kept per house opened, under
// the broken state it belongs to: once mended that state is gone, and an undo back to it finds it again.
const remembered = new WeakMap<Editor, { session: number; gaps: Map<string, number> }>();
function gapsOf(ed: Editor): Map<string, number> {
  let m = remembered.get(ed);
  if (m?.session !== ed.session) remembered.set(ed, m = { session: ed.session, gaps: new Map() });
  return m.gaps;
}
const stateKey = (floorId: string, l: { z: number; height: number; next: number }) => [floorId, l.z, l.height, l.next].join('|');
const keptGap = (ed: Editor, floorId: string): number | undefined => {
  const now = ed.doc && levelOf(ed.doc, floorId);
  return now ? gapsOf(ed).get(stateKey(floorId, now)) : undefined;
};
const gapOf = (ed: Editor, floorId: string): LevelGap | null => (ed.doc ? levelGapOf(ed.doc, floorId, keptGap(ed, floorId)) : null);

/** Call after a change of ceilings that went through. */
function remember(ed: Editor, c: CeilingWalls): void {
  for (const f of c.floors) {
    const was = f.before, now = ed.doc && levelOf(ed.doc, f.floor);
    if (!was || !now || isStructure(now.gap)) continue;
    // the gap was fine until now, or was already broken by an earlier change whose good gap is still known
    const good = isStructure(was.gap) ? was.gap : gapsOf(ed).get(stateKey(f.floor, was));
    if (good !== undefined) gapsOf(ed).set(stateKey(f.floor, now), good);
  }
}

function named(walls: OwnWall[]): string {
  const sides: Record<string, string> = { north: t('north wall'), south: t('south wall'), east: t('east wall'), west: t('west wall') };
  const some = walls.slice(0, NAMED).map((w) => `${sides[w.side ?? ''] ?? t('a wall')} (${showLength(w.top)})`);
  return walls.length > NAMED ? t('{list} and {n} more', { list: some.join(', '), n: walls.length - NAMED }) : some.join(', ');
}

export function ceilingWords(c: CeilingWalls): string {
  const parts: string[] = [];
  if (c.followed.length) parts.push(tn(c.followed.length, 'A wall followed the ceiling to {h}.', '{n} walls followed the ceiling to {h}.', { h: showLength(c.followed[0]!.top) }));
  if (c.kept.length) parts.push(tn(c.kept.length, 'Kept its own height: {list}.', '{n} walls kept their own height: {list}.', { list: named(c.kept) }));
  if (c.confirmed.length) parts.push(t('Left as measured (marked confirmed): {list}.', { list: named(c.confirmed) }));
  return parts.join(' ');
}

/** Where the ceiling and the floor above no longer meet, in words. */
function gapWords(g: LevelGap): string {
  const floor = g.next.name, d = showLength(Math.abs(g.gap));
  return g.gap < 0 ? t('The ceiling reaches {d} above the floor of {floor}.', { d, floor }) : t('There is {d} between this ceiling and the floor of {floor}.', { d, floor });
}
const moveLabel = (g: LevelGap) => g.by > 0 ? t('Move {floor} up {d}', { floor: g.subject.name, d: showLength(g.by) }) : t('Move {floor} down {d}', { floor: g.subject.name, d: showLength(-g.by) });

/** Its own undo step; worked out again, in case the house changed since the offer. */
function move(ed: Editor, floorId: string): void {
  const g = gapOf(ed, floorId);
  if (g && !g.confirmed.length) ed.edit((d) => { applyCommands(d, g.commands as EditCommand[]); });
}

/** Which walls followed, and, when the floor above is now off, the offer to move it. */
function say(ed: Editor, c: CeilingWalls): void {
  const words = ceilingWords(c);
  remember(ed, c);
  const g = c.floors.map((f) => gapOf(ed, f.floor)).find(Boolean);
  if (!g) { if (words) ed.toast(words); return; }
  const why = g.confirmed.length ? t('{floor} is not moved: a level there is marked confirmed.', { floor: g.subject.name }) : '';
  ed.toast([words, gapWords(g), why].filter(Boolean).join(' '), why ? undefined : { label: moveLabel(g), run: () => move(ed, g.floor) });
}

/** ed.edit, for a change that may change a ceiling height. */
export function editCeilings(ed: Editor, fn: (doc: HouseDocument) => void): boolean {
  let walls: CeilingWalls | null = null;
  const ok = ed.edit((d) => { const after = watchCeilings(d); fn(d); walls = after(); });
  if (ok && walls) say(ed, walls);
  return ok;
}

/** The note about the floor above, or null when the two meet. */
export function levelNote(ed: Editor, floorId: string): HTMLElement | null {
  const g = gapOf(ed, floorId);
  if (!g) return null;
  const floor = g.subject.name;
  const box = h('section', { class: 'room-list', 'data-level-gap': floorId, 'aria-label': t('Floor above') });
  box.append(h('div', { class: 'elec-warn' }, gapWords(g)));
  if (g.confirmed.length) {
    box.append(h('div', { class: 'sub' }, t('{floor} is not moved: a level there is marked confirmed.', { floor })));
    return box;
  }
  const button = h('button', { type: 'button', 'data-level-move': '' }, moveLabel(g)) as HTMLButtonElement;
  button.onclick = () => move(ed, floorId);
  box.append(h('div', { class: 'actions' }, button));
  if (g.moves.length > 1) box.append(h('div', { class: 'sub' }, g.moves[0] === g.subject.floor ? t('The floors above it move with it.') : t('The floors below it move with it.')));
  return box;
}
