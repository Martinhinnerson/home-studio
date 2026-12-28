// #812: the mark, the rows and the buttons of the Home Assistant part, for each state. Made-up house and times.
import { expect, test } from 'bun:test';
import { actsOf, afterSaveWords, beforePublish, differsWords, filesNote, leftWords, markWords, namedText, otherWords, refusedWords, rows, verdict, whenWords } from '../src/app/ha-part-words.ts';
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
test('sent after each Save (#816): the mark says when it waits for a person, and why it does', () => {
  const s = (o: Record<string, any>) => status({ draft: apart, ...o });
  expect(markWords(s({ state: 'computer-newer', waits: 'confirmed' }))).toEqual({ text: 'needs a look', tone: 'act' });
  expect(markWords(status({ waits: 'first' }))).toEqual({ text: 'in step', tone: 'ok' });
  expect(afterSaveWords(s({ state: 'computer-newer' }))).toMatch(/half a minute/);
  expect(afterSaveWords(status({ waits: 'first' }))).toMatch(/yourself the first time/);
  for (const state of ['ha-newer', 'both-changed', 'other-instance']) expect(afterSaveWords(s({ state }))).toMatch(/before you have settled/);
  expect(afterSaveWords(s({ state: 'not-reachable' }))).toMatch(/next Save/);
  expect(new Set(['first', 'there', 'confirmed', 'files', 'unread'].map((waits) => afterSaveWords(s({ state: 'computer-newer', waits })))).size).toBe(5);
});
test('another Home Assistant (#817): never said to be another when it is not known, and no button is the main one', () => {
  const was = { host: 'a:8123', name: 'Home' }, now = { host: 'b:8123' }, other = { match: 'other', was, now }, unknown = { match: 'unknown', was, now };
  expect([markWords(status({ state: 'other-instance', other }))!.text, markWords(status({ state: 'other-instance', other: unknown }))!.text]).toEqual(['another than before', 'new address']);
  expect(verdict(status({ state: 'other-instance', other: unknown }))).toMatch(/cannot be told/);
  expect(otherWords({ match: 'unknown', was, now })).not.toContain('another Home Assistant');
  expect(otherWords({ match: 'other', was, now: was })).toMatch(/at this address/);
  expect([namedText(was), namedText(now)]).toEqual(['Home (a:8123)', 'b:8123']);
  for (const draft of [apart, { ...apart, sameAsComputer: true }, { ...apart, source: 'none' }]) {
    const a = actsOf(status({ state: 'other-instance', other, draft }));
    expect([a.main, a.acts.includes('send')]).toEqual([null, true]);
  }
  expect(rows(status({ state: 'other-instance', other }), NOW).map((r) => r.badge)).not.toContain('In step');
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
test('the files of the house (#813): what is not simply the same, and nothing when all is', () => {
  const none = { supported: true, total: 3, same: 3, notThere: 0, notHere: 0, changedHere: 0, changedThere: 0, ask: 0, missing: 0, tooLarge: 0, notAllowed: 0 }, note = (o: object) => filesNote(status({ files: { counts: { ...none, ...o }, list: [] } }));
  expect([filesNote(status()), note({})]).toEqual(['', '']);
  expect(note({ notThere: 1, changedHere: 1, missing: 1 })).toBe('Home Assistant lacks 2 files. 1 file that the house names was not found.');
  expect(note({ supported: false, notThere: 3 })).toMatch(/3 pictures and models[^.]*\. This Home Assistant cannot keep them before the Home Studio integration there is updated/);
  const f = { path: 'references/plan.png', here: 1_250_000, there: 4200 };
  expect(differsWords({ ...f, state: 'differs', side: 'there' })).toBe('references/plan.png: changed in Home Assistant (1.3 MB here, 4 kB there)');
  expect(leftWords({ ...f, state: 'too-large' }, 'send')).toContain('At most 60 MB');
  expect([leftWords({ ...f, state: 'same' }, 'send'), leftWords({ ...f, state: 'not-there' }, 'send')]).toEqual(['', '']);
});
test('who built what is published, and what runs in Home Assistant (#814): one line, and none when it is not known', () => {
  const by = (o: object) => rows(status(o), NOW)[2]!.by, builtBy = { app: 'home-studio', version: '0.9.0', commit: 'a1b2c3d', where: 'panel' };
  expect(by({})).toBeUndefined();
  expect(by({ published: { state: 'same', at: at(21), builtBy }, editor: { version: '0.8.0', commit: 'f'.repeat(40) } })).toBe('Built by Home Studio 0.9.0 (a1b2c3d). Home Assistant runs 0.8.0 (fffffff).');
});
test('every refusal of the server is said in words of its own', () => {
  const other = refusedWords('something new');
  for (const code of ['changed', 'file', 'history', 'publish', 'different', 'ha', 'link', 'context', 'replace', 'locked', 'instance', 'empty', 'unread', 'no-base', 'draft-differs', 'build', 'blocked', 'nothing', 'token', 'readonly', 'moved', 'gone', 'denied', 'full', 'bytes', 'path', 'failed', 'server']) expect(refusedWords(code)).not.toBe(code === 'ha' ? '' : other);
});
