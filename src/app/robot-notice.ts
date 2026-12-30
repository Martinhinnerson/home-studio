// Live's notice about robots whose map is in doubt (#957): why each is not shown where it drives, and the way to line its
// map up. The viewer finds it out and tells (its event `robots`); what the real ones tell is kept for Check the house.
import type { ViewerEvents } from '../viewer/contract.ts';
import { startAlignRobot, keepDoubts, robotAt } from './align-robot-open.ts';
import type { Editor } from './editor.ts';
import { msg, t } from './i18n.ts';
import { h } from './panel.ts';
import { doubtWords } from './robot-doubt-words.ts';

// what the tags say (core/robot-words.ts); looked up in the same dictionaries
msg('its map is not lined up yet'); msg('its map has changed'); msg('its dock has moved'); msg('its map does not fit'); msg('it does not say which map it uses');

export class RobotNotice {
  readonly el = h('div', { class: 'render-robot-doubt', role: 'status', hidden: '' });
  constructor(private readonly ed: Editor) {}
  /** `real`: from Home Assistant, not made up. */
  show(doubts: ViewerEvents['robots']['doubts'], real: boolean): void {
    if (real) keepDoubts(this.ed, doubts);
    this.el.hidden = !doubts.length;
    this.el.replaceChildren(...doubts.map(({ id, name, doubt }) => {
      const b = h('button', { type: 'button', 'data-robot-doubt': id }, t('Line up the robot\'s map…')) as HTMLButtonElement;
      b.onclick = () => startAlignRobot(this.ed, id);
      return h('div', { 'data-doubt': doubt }, h('p', {}, `${doubtWords(doubt, name ?? t('Vacuum'))} ${robotAt(this.ed, id) ? t('Until then it is shown in its dock.') : t('Until then it is not shown.')}`), ...(doubt === 'which' ? [] : [b]));
    }));
  }
}
