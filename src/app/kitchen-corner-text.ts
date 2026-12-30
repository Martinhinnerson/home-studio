// What the kitchen commands say about corners (#944), in the user's language: the refusals of core/ops/kitchen.ts and what
// was done, for the Kitchen run section (panel-kitchen-run.ts). A message that is not known is shown as it is.
import { showLength } from '../core/display-units.ts';
import { t } from './i18n.ts';

const len = (cm: string) => showLength(Number(cm) / 100);
const KNOWN: [RegExp, (m: string[]) => string][] = [
  [/without its corner the run is ([\d.]+) cm along its wall, and there is room for ([\d.]+) cm/, (m) => t('Without its corner the run would be {n} long, and the wall has room for {room}. Take a cabinet away first.', { n: len(m[1]!), room: len(m[2]!) })],
  [/leg (\d) is ([\d.]+) cm along its wall, and there is room for ([\d.]+) cm/, (m) => t('Too long: the cabinets along wall {leg} would take {n}, and there is room for {room}. Take a cabinet away or make one narrower.', { leg: m[1]!, n: len(m[2]!), room: len(m[3]!) })],
  [/goes through another wall/, () => t('The cabinets would go through a wall. Take a cabinet away or make one narrower.')],
  [/wall cabinets of leg \d are ([\d.]+) cm too long/, (m) => t('The wall cabinets are {n} too long for a wall corner cabinet. Take one away or make them narrower.', { n: len(m[1]!) })],
  [/sink or hob in .* would be less than ([\d.]+) cm from the inner corner/, (m) => t('A sink or hob would be less than {n} from the inner corner of the worktop. Put another cabinet between them first.', { n: len(m[1]!) })],
  [/at most twice/, () => t('A kitchen run turns at most twice.')],
  [/wall corner cabinet hangs/, () => t('A wall corner cabinet comes with the base one: turn the run first.')],
  [/^.*a corner cabinet is at least ([\d.]+) m/, (m) => t('A corner cabinet is at least {n} along each wall.', { n: showLength(Number(m[1])) })],
  [/blind corner cabinet is at least ([\d.]+) m/, (m) => t('A blind corner cabinet is at least {n} long.', { n: showLength(Number(m[1])) })],
];
export function cornerRefusal(message: string): string {
  for (const [match, say] of KNOWN) { const m = match.exec(message); if (m) return say(m); }
  return message;
}

/** What happened to the run besides what was asked, or ''. */
export function cornerDone(change: Record<string, unknown> | undefined): string {
  const gap = (change?.gap as { to_wall: number }[] | undefined)?.[0], out: string[] = [];
  if (Number(change?.moved) > 0) out.push(t('The run moved {n} along its wall, into the corner of the room.', { n: showLength(Number(change!.moved)) }));
  if (gap) out.push(t('{n} is left between the cabinets and the wall.', { n: showLength(gap.to_wall) }));
  return out.join(' ');
}
