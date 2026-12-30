// Properties of a mower or vacuum that is followed (#948): whether it can be shown where it drives, and, when it cannot,
// what is missing; the way to line its own map up with the drawing (#953).
import { followProblem } from '../core/robot-house.ts';
import { followedRobots, startAlignRobot } from './align-robot-open.ts';
import type { Editor, Selection } from './editor.ts';
import { openHouseSettings } from './house-settings-ways.ts';
import { t } from './i18n.ts';
import { h } from './panel.ts';

export function robotSection(ed: Editor, s: Selection): HTMLElement | null {
  const robot = s.uid ? followedRobots(ed).find((r) => r.id === s.uid) : undefined;
  if (!robot || !ed.house) return null;
  const wrong = followProblem(ed.house, robot);
  const button = wrong === 'geo' ? h('button', { type: 'button', 'data-robot': 'place' }, t('Place on the map…')) as HTMLButtonElement
    : h('button', { type: 'button', 'data-robot': 'align', ...(wrong ? { class: 'primary' } : {}) }, t('Line up the robot\'s map…')) as HTMLButtonElement;
  button.onclick = () => { if (wrong === 'geo') openHouseSettings('place-on-map'); else startAlignRobot(ed, robot.id); };
  return h('div', { class: 'sec robot-follow' }, h('h4', {}, t('Follow the robot')),
    h('p', { class: 'sub', ...(wrong ? { 'data-robot-problem': wrong } : {}) }, wrong === 'geo' ? t('It tells its place by GPS, but the house has no place on the map yet, so it is not shown where it drives.')
      : wrong === 'map' ? t('Its map is not lined up with the drawing yet, so it is not shown. Line it up once, and it is followed in Live.')
      : t('It is shown where it drives in Live. If it is shown beside where it really is, line its map up again.')), button);
}
