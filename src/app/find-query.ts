// A typed search and the answers to its questions, as the filter to run (#427). No DOM, no model: the phrase is read
// by parseQuery (core/spatial-filter.ts, fixed word lists); here the chosen options are put into its filter.
import { DIRECTIONS, type Direction, type Element, type Filter, type Parsed, type Question } from '../core/spatial-filter.ts';

export type Ask = 'floor' | 'room' | 'near' | 'thing' | 'direction' | 'rooms' | 'what';
export const questionKey = (q: Question): string => q.term + '|' + q.message;

const distanceSaid = (p: Parsed): number | undefined => {
  const m = p.terms.map((x) => /^within ([\d.]+) m$/.exec(x.means)).find(Boolean);
  return m ? Number(m[1]) : undefined;
};

/** What a question is about, from its options. */
export function askOf(q: Question, p: Parsed, els: Element[], floors: string[]): Ask {
  const all = (f: (o: string) => boolean) => !!q.options.length && q.options.every(f);
  if (q.options.join() === 'rooms') return 'rooms';
  if (q.options.join() === 'entrance') return 'near';
  if (all((o) => o in DIRECTIONS)) return 'direction';
  if (all((o) => floors.includes(o))) return 'floor';
  const near = p.terms.some((x) => x.means === 'near' || x.means === 'within' || x.means.startsWith('within '));
  if (all((o) => els.some((e) => e.id === o && e.kind === 'room'))) return near && !p.filter.near ? 'near' : 'room';
  return q.options.length ? 'thing' : 'what';
}

export interface Settled { filter: Filter; open: { q: Question; ask: Ask }[] }

/** The parsed filter with the answered questions put in; `open` are those still to answer. */
export function settle(p: Parsed, answers: Map<string, string>, els: Element[], floors: string[]): Settled {
  const filter: Filter = JSON.parse(JSON.stringify(p.filter));
  const open: Settled['open'] = [];
  const distance = distanceSaid(p) ?? 2;
  for (const q of p.questions) {
    const ask = askOf(q, p, els, floors), a = answers.get(questionKey(q));
    if (a === undefined) { open.push({ q, ask }); continue; }
    if (ask === 'floor') filter.floor = [...new Set([...filter.floor ?? [], a])];
    else if (ask === 'room') filter.room = [...new Set([...filter.room ?? [], a])];
    else if (ask === 'near' || ask === 'thing') filter.near = { target: a, distance };
    else if (ask === 'direction') filter.facing = { dir: a as Direction };
    else if (ask === 'rooms') filter.kind = ['room'];
  }
  // "near the bedroom" also asks "near what?": the room's answer settles both
  return { filter, open: filter.near ? open.filter((x) => !(x.ask === 'near' && x.q.options.join() === 'entrance')) : open };
}
