// The House tab's "To check" list (#580): the warnings `home-studio check` gives about where things are (core/house-checks.ts),
// each a button that selects the thing.
import { houseChecks, type HouseCheck } from '../core/house-checks.ts';
import { showLength } from '../core/display-units.ts';
import type { Editor } from './editor.ts';
import { floorName } from './find-select.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';
import { docHouse } from './tool-roof.ts';

function say(ed: Editor, c: HouseCheck): string {
  if (c.code === 'floor-overlap') return t('{upper} and {lower} overlap in height: {upper} is at {z}, below the top of {lower} at {top}.',
    { upper: floorName(ed, c.upper), lower: floorName(ed, c.lower), z: showLength(c.upperZ), top: showLength(c.lowerTop) });
  const p = { id: c.id, x: showLength(c.at[0]), y: showLength(c.at[1]), margin: showLength(c.margin) };
  return c.of === 'plot' ? t('{id} at {x}, {y} is far off the plot, more than {margin} outside it.', p)
    : t('{id} at {x}, {y} is far off the house, more than {margin} outside it.', p);
}

export function checksSection(ed: Editor): HTMLElement | null {
  const house = docHouse(ed);
  const checks = house ? houseChecks(house) : [];
  if (!checks.length) return null;
  const sec = h('section', { class: 'room-list house-checks', 'aria-label': t('To check') });
  sec.append(h('h4', {}, t('To check · {n}', { n: checks.length })));
  for (const c of checks.slice(0, 20)) {
    if (c.code === 'floor-overlap') { sec.append(h('div', { class: 'err', 'data-check': c.code }, say(ed, c))); continue; }
    const b = h('button', { class: 'err', 'data-check': c.code, title: c.id }, say(ed, c)) as HTMLButtonElement;
    b.onclick = () => ed.select(ed.selectionFrom(c.src ? { src: c.src } : { uid: c.id }));
    sec.append(b);
  }
  return sec;
}
