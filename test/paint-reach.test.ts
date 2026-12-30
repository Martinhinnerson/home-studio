// #1006, #1007: a click with Paint as far as asked, in one step of undo; one step wider and the second colour make the same
// step anew; the original takes the colour away.
import { expect, test } from 'bun:test';
import { Editor } from '../src/app/editor.ts';
import { countOf, isLast, moreOf, paintIt, type Clicked, type Painted } from '../src/app/paint-reach.ts';
import { paintTarget, type PaintTarget } from '../src/app/paint-target.ts';
import type { Viewport } from '../src/app/viewport.ts';

const RED = '#c0392b', BLUE = '#2b4fc0';
const HOUSE = `house: T
site: {ground: false}
floors:
  - id: g
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}   # south
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
      - {from: [3, 0], to: [3, 4]}
    rooms:
      - {key: west, name: West, rects: [[0, 0, 3, 4]], floor: oak}
      - {key: east, name: East, rects: [[3, 0, 6, 4]], floor: oak}
    furniture:
      - {id: a, type: chair, name: Chair A, at: [1, 1]}
      - {id: b, type: chair, name: Chair B, at: [2, 1]}
      - {id: c, type: chair, name: Chair C, at: [4, 1]}
      - {id: d, type: bed, name: Bed, at: [5, 3]}
`;
function editor() {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
    ed.drawSelection = ed.rebuild = () => {};
    (ed as unknown as { runBuild: () => Promise<void> }).runBuild = async () => {};
    ed.load(HOUSE, null);
    const said: { words: string; actions: Record<string, () => void> }[] = [];
    ed.toast = (words, ...actions) => { said.push({ words, actions: Object.fromEntries(actions.flatMap((a) => (a ? [[a.label, a.run]] : []))) }); };
    return { ed, said, last: () => said.at(-1)!, steps: () => ed.history.steps.done.length, text: () => ed.doc!.toString() };
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev); else Reflect.deleteProperty(globalThis, 'document');
  }
}
const wall: Clicked = { at: { target: 'g.walls[0]', side: 'n', at: 1, room: 'west' }, wall: { side: 'n', room: 'West', outer: true } };
const piece = (ed: Editor, id: string): Clicked => {
  const uid = ed.doc!.raw().floors[0].furniture.find((x: any) => x.id === id).id, path = ed.doc!.findItem(uid)!.path;
  const to = paintTarget(ed, { kind: 'item', uid, src: '', label: '', path } as any) as PaintTarget;
  return { at: to.at, done: to.done };
};
const chairs = (ed: Editor) => ed.doc!.raw().floors[0].furniture.map((x: any) => x.material ?? x.fabric ?? x.frame);
const none = () => {};

test('the whole room: every wall face of it and no other, one step, how many is said', () => {
  const { ed, last, steps, text } = editor(), start = text();
  const p = paintIt(ed, wall, RED, 'room', none)!;
  expect(countOf(p.result)).toBe(4);
  expect(p.result.changes.map((x) => [x.ref, x.side])).toEqual([['g.walls[0]', 'n'], ['g.walls[2]', 's'], ['g.walls[3]', 'e'], ['g.walls[4]', 'w']]);
  expect(last().words).toBe(`Painted 4 wall faces`);
  expect(Object.keys(last().actions)).toEqual(['Undo', 'All like it']);
  expect(steps()).toBe(1);
  last().actions.Undo!();
  expect(text()).toBe(start);
});

test('one step wider in the message makes the same step anew', () => {
  const { ed, last, steps, text } = editor(), start = text(), done: Painted[] = [];
  paintIt(ed, wall, RED, 'this', (p) => done.push(p));
  const small = last();
  expect(small.words).toBe('Painted the wall');      // the inside of an outer wall
  expect(Object.keys(small.actions)).toEqual(['Undo', 'Whole room']);
  small.actions['Whole room']!();
  expect([countOf(done[0]!.result), steps()]).toEqual([4, 1]);
  last().actions['All like it']!();
  // from the house before the click: every inner face had one colour then
  expect([countOf(done[1]!.result), steps()]).toEqual([6, 1]);
  ed.undo();
  expect(text()).toBe(start);
  small.actions['Whole room']!();
  expect([last().words, text()]).toEqual(['Something else has changed since. Use Undo at the top.', start]);
});

test('the wall line goes through every room', () => {
  const { ed, last } = editor(), p = paintIt(ed, wall, RED, 'line', none)!;
  expect(p.result.changes.map((x) => [x.a, x.b])).toEqual([[0, 6]]);
  expect(last().words).toBe(`Painted the wall’s whole face`);
  expect(ed.doc!.raw().floors[0].walls[0].finish).toEqual({ n: RED });
});

test('pieces: this one, those in the room, those in the house; the only one says so', () => {
  const { ed, last } = editor();
  paintIt(ed, piece(ed, 'a'), RED, 'this', none);
  expect(last().words).toBe(`Painted Chair A`);
  expect(Object.keys(last().actions)).toEqual(['Undo', 'All in the room']);
  ed.undo();
  paintIt(ed, piece(ed, 'a'), RED, 'room', none);
  expect(last().words).toBe(`Painted Chair A and 1 more`);
  expect(chairs(ed)).toEqual([RED, RED, undefined, undefined]);
  ed.undo();
  paintIt(ed, piece(ed, 'a'), RED, 'house', none);
  expect(last().words).toBe(`Painted Chair A and 2 more`);
  paintIt(ed, piece(ed, 'd'), RED, 'house', none);
  expect(last().words).toBe(`Painted Bed. No other like it.`);
  expect(Object.keys(last().actions)).toEqual(['Undo']);
});

test('the offer counts what the next step would paint, and is not made when there is no more', () => {
  const { ed, text } = editor(), a = paintIt(ed, piece(ed, 'a'), RED, 'this', none)!, was = text();
  expect(moreOf(a, 'room')).toEqual({ to: 'room', n: 2 });
  expect(moreOf(a, 'house')).toEqual({ to: 'house', n: 3 });
  expect(text()).toBe(was);
  ed.undo();
  expect(moreOf(paintIt(ed, piece(ed, 'c'), RED, 'this', none)!, 'room')).toEqual({ to: 'house', n: 3 });
  expect(moreOf(paintIt(ed, piece(ed, 'd'), RED, 'this', none)!, 'room')).toBeNull();
});

test('what is locked is left when more than one is painted, and said', () => {
  const { ed, last } = editor(), path = ed.doc!.findItem('b')!.path;
  ed.states.lock(ed.raw, [{ kind: 'item', uid: 'b', path, label: 'Chair B' } as any]);
  paintIt(ed, piece(ed, 'a'), RED, 'house', none);
  expect(chairs(ed)).toEqual([RED, undefined, RED, undefined]);
  expect(last().words).toBe(`Painted Chair A and 1 more. 1 locked`);
});

test('another colour on what was just painted is the same step; back and forth, also through the first colour (#1007)', () => {
  const { ed, steps, text } = editor(), start = text();
  let p = paintIt(ed, wall, RED, 'this', none)!;
  p = paintIt(ed, p.clicked, BLUE, p.reach, none, p)!;
  expect(text()).toContain(BLUE);
  expect(text()).not.toContain(RED);
  expect(steps()).toBe(1);
  // the original: nothing is changed then, and no step is left behind
  p = paintIt(ed, p.clicked, '', p.reach, none, p)!;
  expect([text(), steps(), isLast(ed, p)]).toEqual([start, 0, true]);
  p = paintIt(ed, p.clicked, BLUE, p.reach, none, p)!;
  expect(steps()).toBe(1);
  ed.undo();
  expect([text(), isLast(ed, p)]).toEqual([start, false]);
});

test('the original takes the colour away, days later too', () => {
  const { ed, last, text } = editor(), start = text();
  paintIt(ed, piece(ed, 'a'), RED, 'house', none);
  paintIt(ed, piece(ed, 'a'), '', 'house', none);
  expect(text()).toBe(start);
  expect(last().words).toBe('Original colour back on 3');
  paintIt(ed, piece(ed, 'a'), '', 'this', none);
  expect(last()).toEqual({ words: 'It has no colour of its own here: this is the original.', actions: {} });
  paintIt(ed, wall, RED, 'room', none);
  paintIt(ed, wall, '', 'room', none);
  expect(text()).toBe(start);
  expect(last().words).toBe('Original colour back on 4');
});

test('a floor has no room step of its own', () => {
  const { ed, last } = editor(), c: Clicked = { at: { target: 'g/west', part: 'floor' }, noRoom: true, done: () => 'Painted the floor' };
  paintIt(ed, c, RED, 'room', none);
  expect(ed.doc!.raw().floors[0].rooms.map((r: any) => r.floor)).toEqual([RED, 'oak']);
  expect(Object.keys(last().actions)).toEqual(['Undo', 'All like it']);
});
