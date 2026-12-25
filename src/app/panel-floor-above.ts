// The House tab's "Add a floor above" (#630): an empty one, one with the outer walls of the floor under it, or a
// copy of that floor. The new floor goes on top of the building that is shown, under its roof.
import { applyCommands, type EditCommand } from './commands.ts';
import type { Editor } from './editor.ts';
import { h } from './panel.ts';
import { docHouse } from './tool-roof.ts';
import { t } from './i18n.ts';

const SLAB = 0.25;       // m, over a building with one floor; else as thick as the slab it has

export function floorAboveSection(ed: Editor, f: any): HTMLElement | null {
  const house = docHouse(ed), shown = house?.floors.find((x) => x.id === String(f.id));
  if (!house || !shown) return null;
  const own = house.floors.filter((x) => (x.building ?? null) === (shown.building ?? null)).sort((a, b) => a.z - b.z);
  const top = own[own.length - 1]!, under = own[own.length - 2];
  const gap = under ? Math.min(1, Math.max(0, Math.round((top.z - under.z - under.height) * 1000) / 1000)) : SLAB;
  const ids = new Set((ed.raw?.floors ?? []).map((x: any) => String(x?.id)));
  let k = own.length + 1;
  while (ids.has(`floor${k}`)) k++;
  const fresh = { id: `floor${k}`, name: t('Floor {k}', { k }), gap };
  const run = (c: Record<string, unknown>) => { ed.edit((d) => { applyCommands(d, [c as unknown as EditCommand]); }); };
  const button = (kind: string, text: string, tip: string, c: Record<string, unknown>) => {
    const b = h('button', { type: 'button', 'data-floor-above': kind, title: tip }, text) as HTMLButtonElement;
    b.onclick = () => run(c);
    return b;
  };
  const walls = top.walls.some((w) => w.outer), sec = h('section', { class: 'room-list', 'aria-label': t('Add a floor above') });
  const row = h('div', { class: 'actions' }, button('empty', t('Empty floor'), t('A floor without walls'), { op: 'floor.insert', above: top.id, ...fresh }));
  if (walls) row.append(
    button('outer', t('Same outer walls'), t('The outer walls of {floor} without doors and windows, and one room', { floor: top.name }), { op: 'floor.copy', from: top.id, what: 'outer', ...fresh }),
    button('all', t('Copy of {floor}', { floor: top.name }), t('Walls, windows, rooms and furniture of {floor}. Outside doors, stairs and links to Home Assistant are left out.', { floor: top.name }), { op: 'floor.copy', from: top.id, what: 'all', ...fresh }));
  sec.append(h('h4', {}, t('Add a floor above')), row);
  if (walls) sec.append(h('div', { class: 'sub' }, t('It goes on top of {floor}. The roof moves up with the walls.', { floor: top.name })));
  return sec;
}
