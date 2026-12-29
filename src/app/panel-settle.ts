// Buildings and the ground in House settings (#158, #868): "Sit on ground" and "Pad round this building" for the house
// or a detached building, and the warnings where soil covers a door or window. Each button is one command (building.settle,
// building.pad: src/core/ops/building.ts), one undo step.
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { sourceBlock } from './panel-source.ts';
import { soilCovers } from '../geom/settle.ts';
import { soilLines } from './soil-words.ts';
import { t } from './i18n.ts';

/** The buildings a page about the ground can be for: null is the house, then each detached building. */
export function groundBuildings(ed: Editor): (string | null)[] {
  const floors = ed.house?.floors ?? [], own = [...new Set(floors.map((x) => x.building).filter((b): b is string => !!b))];
  return [...(floors.some((x) => !x.building) ? [null] : []), ...own];
}

/** "Building and ground" of the house (null) or a detached building; null when it has no floors. */
export function settleSection(ed: Editor, building: string | null): HTMLElement | null {
  const house = ed.house, stack = house?.floors.filter((x) => (building ? x.building === building : !x.building)) ?? [];
  if (!house || !stack.length) return null;
  const run = (c: Record<string, unknown>) => ed.edit((d) => { applyCommands(d, [c as EditCommand]); });
  const ref = building ?? 'house';
  const sit = h('button', { 'data-settle': '', title: t('Move the floors so the base floor sits on the highest ground under it') }, t('Sit on ground')) as HTMLButtonElement;
  sit.onclick = () => run({ op: 'building.settle', building: ref });
  const pad = h('button', { 'data-pad': '', title: t('Add a flat pad of ground round the footprint at the base floor\'s level') }, t('Pad round this building')) as HTMLButtonElement;
  pad.onclick = () => run({ op: 'building.pad', building: ref });
  const sec = h('div', { class: 'room-list' });
  const from = building ? sourceBlock(ed, building) : null;   // placed from another house file (#641)
  if (from) sec.append(from);
  sec.append(h('div', { class: 'actions' }, sit, pad));
  const covers = soilCovers(house).filter((c) => stack.some((x) => x.id === c.floor));
  for (const m of soilLines(covers, (id) => stack.find((x) => x.id === id)!.name)) sec.append(h('div', { class: 'elec-warn', 'data-soil': '' }, m));
  return sec;
}
