import { expect, test } from 'bun:test';
import { describeChange, type Change } from '../src/app/changes.ts';
import { ago, historyRows, savedPos, sinceSaving, summary } from '../src/app/history-list.ts';
import { stepWords } from '../src/app/history-words.ts';
import { History } from '../src/app/history.ts';

const three = () => {
  const h = new History<Change>();
  for (const [before, words] of [['a', 'one'], ['b', 'two'], ['c', 'three']] as const) h.push(before, { label: words, words, shifted: [] });
  return h;
};
const brief = (h: History<Change>, current: string, saved: string | null) =>
  historyRows(h, current, saved).map((r) => [r.pos, r.label, r.place, r.saved]);

test('rows are the states, newest first, with the present and the saved one marked', () => {
  const h = three();
  expect(brief(h, 'd', 'b')).toEqual([[3, 'three', 'now', false], [2, 'two', 'done', false], [1, 'one', 'done', true], [0, 'House as opened', 'done', false]]);
});

test('undone steps stay above the present and going there equals single steps', () => {
  const h = three();
  let text = h.undo('d', 2)!;
  expect(text).toBe('b');
  expect(brief(h, text, 'd')).toEqual([[3, 'three', 'undone', true], [2, 'two', 'undone', false], [1, 'one', 'now', false], [0, 'House as opened', 'done', false]]);
  text = h.redo(text, 2)!;
  expect(text).toBe('d');
  expect(h.redo(text, 1)).toBeNull();
  expect(h.steps.done.map((s) => s.text)).toEqual(['a', 'b', 'c']);
  expect(h.undo(text, 3)).toBe('a');
  expect(h.redo('a', 4)).toBeNull();
  expect(h.redo('a')).toBe('b');
});

test('an edit after a jump drops the steps above', () => {
  const h = three();
  h.undo('d', 2);
  h.push('b', { label: 'x', words: 'other', shifted: [] });
  expect(historyRows(h, 'e', null).map((r) => r.label)).toEqual(['other', 'one', 'House as opened']);
});

test('a step keeps its time, and a full stack says it starts late', () => {
  const h = new History<Change>(2);
  for (const t of ['a', 'b', 'c']) h.push(t, { label: t, shifted: [] });
  const at = historyRows(h, 'd', null)[0]!.at!;
  h.undo('d', 1);
  expect(historyRows(h, 'c', null)[0]!.at).toBe(at);
  expect(historyRows(h, 'c', null).at(-1)!.label).toBe('Before the oldest step kept');
  expect(ago(at, at + 59000)).toBe('just now');
  expect(ago(at, at + 120000)).toBe('2 min ago');
  expect(ago(at, at + 7200000)).toBe('2 h ago');
});

test('the summary names what going there takes back or does again', () => {
  const h = three();
  expect(summary(historyRows(h, 'd', null), 3)).toBe('This is the house as it is now.');
  expect(summary(historyRows(h, 'd', null), 1)).toBe('Takes back 2 steps: three, two');
  h.undo('d', 3);
  expect(summary(historyRows(h, 'a', null), 1)).toBe('Does 1 step again: one');
  expect(summary(historyRows(h, 'a', null), 3)).toBe('Does 3 steps again: one, two, three');
});

const house = (furniture: object[], more: object = {}) => ({
  floors: [{ id: 'g', name: 'Ground', walls: [{ from: [0, 0], to: [4, 0], openings: [] as object[] }], rooms: [{ key: 'hall', rects: [[0, 0, 4, 3]] }], furniture, ...more }],
});
const sofa = { id: 's', type: 'sofa', name: 'Sofa', at: [1, 1], rot: 0 };

test('plain words for a step', () => {
  const words = (a: object, b: object) => stepWords(a, b);
  expect(words(house([sofa]), house([{ ...sofa, at: [2, 1] }]))).toBe('Moved Sofa');
  expect(words(house([sofa]), house([{ ...sofa, rot: 90 }]))).toBe('Turned Sofa');
  expect(words(house([sofa]), house([]))).toBe('Removed Sofa');
  expect(words(house([]), house([{ type: 'round_table', at: [1, 1] }]))).toBe('Added Round table');
  expect(words(house([sofa]), house([{ ...sofa, name: 'Couch' }]))).toBe('Renamed Couch');
  const two = [sofa, { ...sofa, id: 't', at: [3, 1] }];
  expect(words(house(two), house(two.map((x) => ({ ...x, at: [x.at[0]!, 2] }))))).toBe('Moved 2 things');
  expect(words(house([sofa]), house([{ ...sofa, at: [2, 1] }], { rooms: [{ key: 'hall', rects: [[0, 0, 5, 3]] }] }))).toBe('Moved Sofa');
  const walls = (...w: number[][][]) => ({ floors: [{ id: 'g', walls: w.map(([from, to]) => ({ from, to })) }] });
  expect(words(walls([[0, 0], [4, 0]], [[4, 0], [4, 3]]), walls([[0, 1], [4, 1]], [[4, 1], [4, 3]]))).toBe('Moved Wall and 1 more');
  expect(words(house([]), house([], { height: 3 }))).toBe('Changed the settings of Ground');
  expect(words({ floors: [], materials: {} }, { floors: [], materials: { x: {} } })).toBe('Changed materials');
  expect(words(house([]), { floors: [...house([]).floors, { id: 'u', name: 'Upper' }] })).toBe('Added Upper');
  expect(describeChange(house([sofa]), house([])).words).toBe('Removed Sofa');
});

test('what is not saved, in a sentence', () => {
  const h = three();
  const said = (current: string, saved: string | null) => { const rows = historyRows(h, current, saved); return [savedPos(rows), sinceSaving(rows, saved !== null, saved !== current)]; };
  expect(said('d', 'd')).toEqual([3, 'Everything is saved.']);
  expect(said('d', 'c')).toEqual([2, '1 change is not saved yet.']);
  expect(said('d', 'a')).toEqual([0, '3 changes are not saved yet.']);
  expect(said('d', null)).toEqual([undefined, 'The open house is a draft that is not saved yet.']);
  expect(said('d', 'elsewhere')).toEqual([undefined, 'There are changes that are not saved yet.']);
  const text = h.undo('d', 2)!;
  expect(said(text, 'd')).toEqual([3, '2 saved changes are taken back; that is not saved yet.']);
});
