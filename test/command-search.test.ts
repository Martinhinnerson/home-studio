// The command palette's pure parts (#217, #330): matching, ranking, pins and recents, and that the names to search
// by cover what index.html calls its controls in English (the shown language may be Swedish).
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { fold, match, pinned, ran, rank, readKept, RECENT_MAX } from '../src/app/command-search.ts';
import { WORDS } from '../src/app/command-list.ts';

const c = (label: string, words = '', reason = '') => ({ label, words, reason });
const list = [
  c('Walls', 'draw wall|väggar'), c('Doors & windows', 'add door|dörrar fönster'), c('Undo', 'ångra'), c('Redo'),
  c('Lights without a Home Assistant link', 'unbound lights|unlinked lamps|lampor utan koppling'),
  c('Flip hinge', 'door|vänd gångjärn', 'Select a door first'), c('Theme: Dark', 'dark mode|mörkt tema'),
];
const names = (q: string, loose = false) => rank(q, list, loose).map((h) => h.item.label);

test('word starts, initials, gaps and synonyms match; Swedish letters also without their marks', () => {
  expect(names('wal')[0]).toBe('Walls');
  expect(names('wls')[0]).toBe('Walls');
  expect(names('dw')[0]).toBe('Doors & windows');
  expect(names('dark')[0]).toBe('Theme: Dark');
  expect(names('unbound lights')[0]).toBe('Lights without a Home Assistant link');
  expect(names('lampor utan koppling')[0]).toBe('Lights without a Home Assistant link');
  expect(names('angra')).toEqual(['Undo']);
  expect(names('ångra')).toEqual(['Undo']);
  expect(names('vaggar')[0]).toBe('Walls');
  expect(names('dorrar fonster')).toEqual(['Doors & windows']);
  expect(fold('Vänd ÅTER Ö')).toBe('vand ater o');
});

test('a sentence about the house is no command; loose takes letters spread over a whole name', () => {
  expect(names('lamps in the kitchen')).toEqual([]);
  expect(names('windows in the kitchen')).toEqual([]);
  expect(names('plugh')).toEqual([]);
  expect(names('')).toEqual([]);
  expect(names('lwah')).toContain('Lights without a Home Assistant link');   // initials
  expect(names('thmdrk')).toEqual([]);
  expect(names('thmdrk', true)).toEqual(['Theme: Dark']);
});

test('commands that can run come before those that cannot', () => {
  expect(names('door')).toEqual(['Doors & windows', 'Flip hinge']);
  expect(rank('flip', list).map((h) => h.item.reason)).toEqual(['Select a door first']);
});

test('strong: the shown name starts with what was typed, or another name is all of it', () => {
  expect(match('und', c('Undo'))!.strong).toBe(true);
  expect(match('lamps', c('Lights without a link', 'unlinked lamps|lamps without link'))!.strong).toBe(false);
  expect(match('windows', c('Doors & windows'))!.strong).toBe(false);
  expect(match('unbound lights', c('Lights without a link', 'unbound lights'))!.strong).toBe(true);
});

test('pins toggle, recents are the last ones run, newest first', () => {
  let k = readKept(null);
  for (let i = 0; i < RECENT_MAX + 3; i++) k = ran(k, `c${i}`);
  expect(k.recent).toHaveLength(RECENT_MAX);
  expect(k.recent[0]).toBe(`c${RECENT_MAX + 2}`);
  expect(ran(k, k.recent[3]!).recent[0]).toBe(k.recent[3]!);
  expect(new Set(ran(k, k.recent[3]!).recent).size).toBe(RECENT_MAX);
  k = pinned(k, 'a');
  expect(k.pins).toEqual(['a']);
  expect(pinned(k, 'a').pins).toEqual([]);
});

test('broken stored values are ignored', () => {
  for (const raw of ['', 'nonsense', '3', 'null', '[]', '{"pins":"a","recent":{}}']) expect(readKept(raw)).toEqual({ pins: [], recent: [] });
  expect(readKept('{"pins":["a",1,null,"a",""],"recent":["b"]}')).toEqual({ pins: ['a'], recent: ['b'] });
});

test('commands named by a control of index.html are also found by its English words', async () => {
  const html = await Bun.file(join(import.meta.dir, '../src/app/index.html')).text();
  const words = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);
  const text = (inner: string) => (/<span class="txt">([\s\S]*?)<\/span>/.exec(inner)?.[1] ?? inner.replace(/<kbd[\s\S]*?<\/kbd>|<[^>]+>/g, ' ')).replace(/&amp;/g, '&');
  const controls = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].flatMap(([, attrs, inner]) => {
    const tool = /data-tool="([^"]+)"/.exec(attrs!)?.[1], id = /\bid="([^"]+)"/.exec(attrs!)?.[1];
    const key = tool ? `tool:${tool}` : id && WORDS[id] && !/aria-label/.test(attrs!) ? id : null;
    return key ? [{ key, label: text(inner!) }] : [];
  });
  expect(controls.length).toBeGreaterThan(30);
  const missing = controls.filter((x) => words(x.label).some((w) => !words(WORDS[x.key] ?? '').some((have) => have.startsWith(w) || w.startsWith(have))));
  expect(missing.map((x) => `${x.key}: ${x.label.trim()}`)).toEqual([]);
});
