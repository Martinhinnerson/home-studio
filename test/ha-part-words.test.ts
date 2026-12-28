// #812: the mark, the rows and the buttons of the Home Assistant part, for each state. Made-up house and times.
import { expect, test } from 'bun:test';
import { actsOf, beforePublish, markWords, refusedWords, rows, verdict, whenWords } from '../src/app/ha-part-words.ts';
import type { HaPartStatus } from '../src/app/house-ha-api.ts';
import { HA_STATES } from '../src/core/ha-status.ts';

const NOW = new Date(2026, 11, 27, 15, 0), at = (d: number, h = 18, m = 5) => new Date(2026, 11, d, h, m).toISOString();
const status = (o: Record<string, any> = {}): HaPartStatus => ({
  state: 'in-step', newest: [], next: null, canCombine: false, folder: 'cottage', host: 'ha.example:8123', lastSync: at(20),
  computer: { at: at(27, 14, 32), changed: false }, draft: { source: 'draft', at: at(26), changed: false, sameAsComputer: true, sameAsPublished: true },
  published: { state: 'same', at: at(21), sameAsComputer: true }, counts: { here: 0, draft: 0, between: 0, published: 0 }, ...o,
}) as unknown as HaPartStatus;
const apart = { source: 'draft', at: at(26), changed: true, sameAsComputer: false };

test('every state has two words in the mark and a sentence in the dialog', () => {
  for (const state of HA_STATES) {
    const s = status({ state, unreachable: state === 'not-reachable' ? 'connect' : undefined });
    expect(markWords(s)!.text).not.toBe('');
    expect(verdict(s).length).toBeGreaterThan(10);
  }
  expect(markWords(status({ state: 'computer-newer' }))).toEqual({ text: 'older', tone: 'act' });
  expect(markWords(status({ state: 'not-reachable', unreachable: 'timeout' }))).toEqual({ text: 'not reachable', tone: 'off' });
  expect(markWords(status({ state: 'not-reachable', unreachable: 'not-set-up' }))).toBeNull();          // no nagging
});
test('the buttons of each state, with publishing never the main one', () => {
  const acts = (o: Record<string, any>) => actsOf(status(o));
  expect(acts({})).toEqual({ acts: [], main: null });
  expect(acts({ state: 'draft-newer', published: { state: 'none' } })).toEqual({ acts: ['differs', 'publish'], main: null });
  expect(acts({ state: 'computer-newer', draft: apart }).main).toBe('send');
  expect(acts({ state: 'ha-newer', draft: apart }).main).toBe('fetch');
  expect(acts({ state: 'both-changed', draft: apart, canCombine: true }).main).toBe('combine');
  const alone = acts({ state: 'both-changed', draft: apart });
  expect([alone.main, alone.acts.includes('combine')]).toEqual([null, false]);
  expect(acts({ state: 'never-sent', draft: { ...apart, source: 'none' } }).main).toBe('send');
  expect(acts({ state: 'never-sent', draft: apart }).main).toBeNull();
  expect(acts({ state: 'not-reachable', draft: null })).toEqual({ acts: [], main: null });
  for (const state of HA_STATES) for (const draft of [apart, { ...apart, sameAsComputer: true }, { ...apart, source: 'none' }]) for (const canCombine of [true, false]) expect(acts({ state, draft, canCombine }).main).not.toBe('publish');
  expect(beforePublish(status({ state: 'ha-newer', draft: apart }))).toBe('fetch');
});
test('three rows, each with its time and where it stands', () => {
  const r = rows(status({ state: 'computer-newer', newest: ['computer'], draft: apart, counts: { here: 4, draft: 0, between: 4, published: 4 } }), NOW);
  expect(r.map((x) => [x.title, x.when, x.badge])).toEqual([['This computer', 'Saved today 14:32', 'Newest'], ['Draft in Home Assistant', 'Saved yesterday 18:05', '4 changes behind'], ['Published', 'Published 21 Dec 18:05', '4 changes behind']]);
  const both = rows(status({ state: 'both-changed', draft: apart, counts: { here: 3, draft: 1, between: 4, published: null } }), NOW);
  expect(both.slice(0, 2).map((x) => x.badge)).toEqual(['3 changes here', '1 change there']);
  expect(rows(status({ state: 'not-reachable', draft: null }), NOW)).toHaveLength(1);
});
test('a time that is not known is left out, never "Invalid Date"', () => {
  expect([whenWords(null), whenWords('x'), whenWords(new Date(2025, 0, 2, 9, 0).toISOString(), NOW)]).toEqual(['', '', '2 Jan 2025 09:00']);
});
test('every refusal of the server is said in words of its own', () => {
  const other = refusedWords('something new');
  for (const code of ['changed', 'file', 'history', 'publish', 'different', 'ha', 'link', 'context', 'replace', 'locked', 'empty', 'unread', 'no-base', 'draft-differs', 'build', 'blocked', 'nothing', 'token', 'readonly', 'moved', 'gone', 'denied', 'failed', 'server']) expect(refusedWords(code)).not.toBe(code === 'ha' ? '' : other);
});
