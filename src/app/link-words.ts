// Plain words for the wall, stair and room-area rules (#213): names of walls and why an edit was refused.
import { ConstraintError } from '../core/constraints.ts';
import { lang, t } from './i18n.ts';
import { plainRefusal } from './refusals.ts';

export function wallName(place: { side?: string; room?: string }): string {
  const sides: Record<string, string> = { north: t('north|rule'), south: t('south|rule'), east: t('east|rule'), west: t('west|rule') };
  const side = place.side ? sides[place.side] : undefined;
  return side && place.room ? t('the {side} wall of {room}', { side, room: place.room }) : side ? t('the {side} wall', { side }) : t('a wall');
}

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The refusal of a wall, stair or area rule as the user is told, or null for another refusal. */
export function linkRefusal(e: unknown): string | null {
  if (!(e instanceof ConstraintError)) return null;
  if (!e.why) return e.code === 'driven' ? null : ruleRefusal(e);
  const { reason, walls = [], cause } = e.why;
  const names = walls.map(wallName);
  const what = names.length > 1 ? t('{a} and {b}|rule', { a: names[0]!, b: names[1]! }) : names[0] ?? t('a wall');
  // the command's own words, when they can be said in the user's language
  const plain = cause ? plainRefusal(cause.message) : '';
  const why = cause && lang === 'sv' && plain === cause.message ? '' : plain;
  const said = reason === 'skew' ? t('Not changed: a rule needs {walls} to stay straight and parallel. Remove the rule in House settings ▸ Rules and limits first.', { walls: what })
    : reason === 'held' ? t('A rule holds this stair by {wall}. Move the wall, or remove the rule in House settings ▸ Rules and limits.', { wall: what })
    : reason === 'both' ? t('Not changed: two rules, or both sides of one, cannot be kept at once. Remove one in House settings ▸ Rules and limits.')
    : reason === 'stuck' ? t('Not changed: {wall} cannot move along to keep a distance. {why}', { wall: what, why })
    : reason === 'not-side' ? t('That wall does not run along a side of this room.')
    : reason === 'same-area' ? t('The room already has that area.')
    : reason === 'no-effect' ? t('Moving that wall does not change the area: a rule moves the other side along.')
    : t('The room cannot reach that area by moving {wall}. {why}', { wall: what, why });
  return capital(said.trim());
}

/** A refusal of adding or keeping a rule that carries no reason code: its words by what the core said. */
function ruleRefusal(e: ConstraintError): string {
  const m = e.message;
  if (/both .*moved/.test(m)) return t('Not changed: two rules, or both sides of one, cannot be kept at once. Remove one in House settings ▸ Rules and limits.');
  if (e.code === 'conflict') return t('There is already a rule for this. Remove it first.');
  if (e.code === 'cycle') return t('Not added: the rules would go round in a loop. Remove one of them first.');
  if (/curved wall/.test(m)) return t('A curved wall has no one distance to another wall. Use straight walls.');
  if (/not parallel/.test(m)) return t('The two walls are not parallel.');
  if (/on one line/.test(m)) return t('The two walls are on one line: there is no distance to keep.');
  if (/square to the plan/.test(m)) return t('A stair can only be held to a straight wall running east-west or north-south.');
  if (/on the same floor|different floors/.test(m)) return t('These are on the wrong floors for this rule.');
  if (/above 0/.test(m)) return t('Type an area above 0.');
  if (/no place of its own/.test(m)) return t('One of these has no place of its own.');
  if (e.code === 'broken') return t('A rule names something that is not there.');
  if (e.code === 'cannot-hold') return t('This rule cannot be kept: something is in the way.');
  return t('This rule cannot be added here.');
}
