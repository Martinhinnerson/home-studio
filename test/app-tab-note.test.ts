// What a tab remembers over a reload (#821): src/app/tab-note.ts.
import { expect, test } from 'bun:test';
import { addressFor, cameBack, dropNote, readNote, writeNote } from '../src/app/tab-note.ts';

const store = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };

test('a note comes back as it was, and nonsense is no note', () => {
  const s = store();
  expect(readNote(s)).toBeNull();
  writeNote(s, { tab: 'a', draft: '1-2', recent: '3-4', view: 'plan', level: 1, whole: false, tries: 1 });
  expect(readNote(s)).toMatchObject({ tab: 'a', draft: '1-2', recent: '3-4', view: 'plan', level: 1, whole: false, tries: 1 });
  for (const bad of ['{', '7', 'null', '{"draft":"x"}']) { s.m.set([...s.m.keys()][0]!, bad); expect(readNote(s)).toBeNull(); }
  s.m.set([...s.m.keys()][0]!, '{"tab":"a","view":"moon","level":-1,"tries":"9","recent":5}');
  expect(JSON.parse(JSON.stringify(readNote(s)))).toEqual({ tab: 'a' });
  dropNote(s);
  expect(readNote(s)).toBeNull();
});

test('a browser without storage remembers nothing and says nothing', () => {
  const s = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } };
  expect(readNote(s)).toBeNull();
  writeNote(s, { tab: 'a' });
  dropNote(s);
});

test('a reload comes back, a new visit starts on the start page', () => {
  expect(['reload', 'back_forward', 'navigate', 'prerender', undefined].map((t) => cameBack(t))).toEqual([true, true, false, false, false]);
  expect(cameBack('navigate', true)).toBe(true);
});

test('the address names a house of the server or an example, and nothing of the person’s own', () => {
  expect(addressFor('', 'cabin')).toBe('?example=cabin');
  expect(addressFor('?example=cabin&view=plan', 'cabin')).toBeNull();
  expect(addressFor('?example=cabin&view=plan&floor=1&tool=walls', 'small villa')).toBe('?example=small+villa');
  expect(addressFor('?example=cabin&view=plan', '')).toBe('');
  expect(addressFor('?x=1&example=cabin', '')).toBe('?x=1');
  expect(addressFor('?view=plan', '')).toBeNull();
});
