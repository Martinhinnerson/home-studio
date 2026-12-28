// Buildings and the ground in the House tab (#158): "Sit on ground" and "Pad round this building" on a building's
// base floor, and the warnings where soil covers a door or window. Each button is one command (building.settle,
// building.pad: src/core/ops/building.ts), one undo step.
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { foundationBlock } from './panel-foundation.ts';
import { sourceBlock } from './panel-source.ts';
import { soilCovers } from '../geom/settle.ts';
import { soilLines } from './soil-words.ts';
import { baseFootprint } from '../geom/foundation.ts';
import { t } from './i18n.ts';

/** The section for floor `f` (its raw entry), or null when it is not the base floor of its building or the house. */
export function settleSection(ed: Editor, f: any): HTMLElement | null {
  const house = ed.house;
  if (!house || !f) return null;
  const building: string | null = typeof f.building === 'string' && f.building ? f.building : null;
  const stack = house.floors.filter((x) => (building ? x.building === building : !x.building));
  if (!stack.length) return null;
  const base = building ? stack.reduce((m, x) => (x.z < m.z ? x : m)) : (stack.filter((x) => x.z >= -1e-6).sort((a, b) => a.z - b.z)[0] ?? stack[0]);
  if (base.id !== String(f.id)) {
    // the foundation is measured from the lowest house floor, which may lie under the one the house sits on (#379)
    if (building || baseFootprint(house)?.floor.id !== String(f.id)) return null;
    const under = h('section', { class: 'room-list', 'aria-label': t('Building and ground') });
    under.append(h('h4', {}, t('House and ground')), foundationBlock(ed));
    return under;
  }
  const run = (c: Record<string, unknown>) => ed.edit((d) => { applyCommands(d, [c as EditCommand]); });
  const ref = building ?? 'house';
  const sit = h('button', { 'data-settle': '', title: t('Move the floors so the base floor sits on the highest ground under it') }, t('Sit on ground')) as HTMLButtonElement;
  sit.onclick = () => run({ op: 'building.settle', building: ref });
  const pad = h('button', { 'data-pad': '', title: t('Add a flat pad of ground round the footprint at the base floor\'s level') }, t('Pad round this building')) as HTMLButtonElement;
  pad.onclick = () => run({ op: 'building.pad', building: ref });
  const sec = h('section', { class: 'room-list', 'aria-label': t('Building and ground') });
  sec.append(h('h4', {}, building ? t('Building · {building}', { building }) : t('House and ground')));
  const from = building ? sourceBlock(ed, building) : null;   // placed from another house file (#641)
  if (from) sec.append(from);
  sec.append(h('div', { class: 'actions' }, sit, pad));
  const covers = soilCovers(house).filter((c) => stack.some((x) => x.id === c.floor));
  for (const m of soilLines(covers, (id) => stack.find((x) => x.id === id)!.name)) sec.append(h('div', { class: 'elec-warn', 'data-soil': '' }, m));
  sec.append(foundationBlock(ed, building));                         // how it meets the ground (#379, #640)
  return sec;
}
