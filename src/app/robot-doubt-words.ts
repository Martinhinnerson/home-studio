// Why a robot is not shown where it drives (#957), in one plain sentence: in Live, in Check the house, in the robot's
// Properties and where its map is lined up. The short form on its tag is core/robot-words.ts.
import type { RobotDoubt } from '../core/robot-track.ts';
import { t } from './i18n.ts';

export function doubtWords(doubt: RobotDoubt, name: string): string {
  switch (doubt) {
    case 'new': return t('{name} uses a map that is not lined up with the drawing yet.', { name });
    case 'changed': return t('{name}: the robot\'s map has changed, line it up again.', { name });
    case 'dock': return t('{name}: the dock is not where it was. Move it in the drawing too, or line the map up again.', { name });
    case 'outside': return t('{name} says it drives outside every room, so its map does not fit. Line it up again.', { name });
    case 'which': return t('{name} has several maps and does not say which one it uses. The house file can name the entity that does (track.selected).', { name });
  }
}
