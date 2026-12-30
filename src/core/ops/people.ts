// people.set (#967): who is followed to a room, and the sensor that says which one. The file gets the names of the sensors
// only; where somebody is is never written.
import { OpError } from '../edit-ops.ts';
import type { HouseDocument } from '../document.ts';
import { peopleOf, peopleProblem } from '../whereabouts.ts';

/** The whole list; null or an empty one removes it. */
export function setPeople(doc: HouseDocument, people: unknown): Record<string, unknown> {
  if (people === undefined) throw new OpError('give people: [{entity: person.…, where: sensor.…}], or null', 'people');
  const why = people === null ? null : peopleProblem(people);
  if (why) throw new OpError(why, 'people');
  const next = peopleOf(people), was = doc.raw().people;
  if (!next.length) { if (was !== undefined) doc.remove(['people']); return { people: null }; }
  if (JSON.stringify(was) === JSON.stringify(next)) return { people: next };
  // entry by entry, so that the comments of those that stay stay
  if (!Array.isArray(was) || !was.length || was.length > next.length) doc.set(['people'], next);
  else next.forEach((p, i) => { if (i >= was.length) doc.insert(['people'], i, p); else if (JSON.stringify(was[i]) !== JSON.stringify(p)) doc.set(['people', i], p); });
  return { people: next };
}

export const PEOPLE_COMMANDS = [
  { op: 'people.set', fields: ['people'], summary: 'who is followed to a room by Bluetooth: [{entity: person (left out for a tag), where: the sensor whose state is a room\'s or a Home Assistant area\'s name (Bermuda, ESPresense)}], the whole list; null removes it. Live shows a badge in that room; where anybody is is never saved', example: '{"op":"people.set","people":[{"entity":"person.anna","where":"sensor.anna_phone_area"}]}' },
];
