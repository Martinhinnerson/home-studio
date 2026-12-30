// What a robot's small tag says (#949), the same in the 3D view and on the plan. `tr` is the host's own lookup: English
// words are the keys. Old data says its age and nothing of what the robot might be doing by now.
import { robotFreshness, type RobotActivity, type RobotDoubt, type RobotTrack } from './robot-track.ts';

type Tr = (text: string, vars?: Record<string, string | number>) => string;

const DOING: Record<'mower' | 'vacuum', Partial<Record<RobotActivity, string>>> = {
  mower: { working: 'Mowing', returning: 'On its way home', docked: 'In its dock', paused: 'Paused', error: 'Needs help' },
  vacuum: { working: 'Cleaning', returning: 'On its way home', docked: 'In its dock', paused: 'Paused', error: 'Needs help' },
};

/** 'seen 8 s ago', in steps of 5 s so that it does not flicker. */
export function robotSeen(updated: string, now: number, tr: Tr): string {
  const s = Math.max(0, Math.floor((now - Date.parse(updated)) / 1000));
  if (!Number.isFinite(s)) return tr('not heard from');
  if (s < 5) return tr('seen just now');
  if (s < 60) return tr('seen {n} s ago', { n: s - s % 5 });
  if (s < 3600) return tr('seen {n} min ago', { n: Math.floor(s / 60) });
  return s < 86400 ? tr('seen {n} h ago', { n: Math.floor(s / 3600) }) : tr('seen {n} d ago', { n: Math.floor(s / 86400) });
}

/** Said in place of when it was seen: it is not seen where its sign stands (#957). */
const DOUBT: Record<RobotDoubt, string> = { new: 'its map is not lined up yet', changed: 'its map has changed', dock: 'its dock has moved', outside: 'its map does not fit', which: 'it does not say which map it uses' };

export interface RobotTag { title: string; seen: string; old: boolean }
export function robotTag(t: RobotTrack, now: number, tr: Tr): RobotTag {
  const fresh = robotFreshness(t.updated, now, t.activity), old = t.freshness !== 'ok' || fresh !== 'ok';
  const name = t.name || tr(t.kind === 'mower' ? 'Robot mower' : 'Robot vacuum');
  if (t.doubt) return { title: name, seen: tr(DOUBT[t.doubt]), old: true };
  const doing = !old && DOING[t.kind][t.activity];
  const share = !old && t.progress != null && (t.activity === 'working' || t.activity === 'paused') ? ` ${Math.round(t.progress * 100)} %` : '';
  const seen = t.noMap ? `${robotSeen(t.updated, now, tr)}, ${tr('no map yet')}` : robotSeen(t.updated, now, tr);
  return { title: doing ? tr(doing) + share : name, seen, old };
}
