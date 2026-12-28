// Deleting a wall between two rooms is one edit (#834, src/app/room-ask.ts deleteWithRooms): the same house, the same
// step of undo and the same words as the two edits it was before (the wall goes, then the rooms follow into its step),
// with one change told and one full parse for the check. DELETE_ALL=1 tries every wall of every house.
import { expect, test } from 'bun:test';
import { Editor, type Selection } from '../src/app/editor.ts';
import { applyCommands } from '../src/app/commands.ts';
import { checkWork } from '../src/core/document-check.ts';
import { removeAt } from '../src/app/edits.ts';
import { wallRooms } from '../src/app/removal.ts';
import { deleteWithRooms, roomsFollow } from '../src/app/room-ask.ts';
import { goneWallPlan } from '../src/app/room-choices.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { perfHouse } from './perf-house.ts';

const TWO = `house: Two rooms
floors:
  - id: main
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 4], outer: true}
      - {from: [8, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
      - {from: [4, 0], to: [4, 4]}   # between them
    rooms:
      - {key: a, name: A, points: [[0, 0], [4, 0], [4, 4], [0, 4]], floor: wood_floor}
      - {key: b, name: B, points: [[4, 0], [8, 0], [8, 4], [4, 4]]FINISH}
    furniture:
      - {type: chair, id: c1, at: [1, 1]}
      - {type: chair, id: c2, at: [2, 1]}
`;
const PLAIN = TWO.replace('FINISH', ''), ASKS = TWO.replace('FINISH', ', floor: tile');
const RULES = PLAIN + 'constraints:\n  - {id: k, kind: gap, a: c1, b: c2, axis: x, distance: 0.55}\n';

interface Run { ed: Editor; said: string[]; told: string[]; asked: string | null }
/** `go` on an editor with `text`. A question needs a page to be drawn on: here it is where the run stops. */
function run(text: string, go: (ed: Editor) => void, prepare?: (ed: Editor) => void): Run {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  let ed: Editor;
  try { ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport); }
  finally { if (prev) Object.defineProperty(globalThis, 'document', prev); else Reflect.deleteProperty(globalThis, 'document'); }
  ed.drawSelection = ed.rebuild = () => {};
  ed.builder.build = () => new Promise(() => {});
  ed.load(text, null);
  prepare?.(ed);
  const said: string[] = [], told: string[] = [];
  ed.toast = (m) => { said.push(m); };
  ed.on((what) => told.push(what));
  let asked: string | null = null;
  try { go(ed); } catch (e) { asked = (e as Error).message; }
  return { ed, said, told, asked };
}
const wallsOf = (ed: Editor, refs: string[]): Selection[] => refs.map((src) => ed.selectionFrom({ src })!);

/** As main.ts and selection-actions.ts delete now, and as they did in two edits. */
const now = (refs: string[]) => (ed: Editor) => {
  const sels = wallsOf(ed, refs);
  if (sels.length === 1) { const rooms = wallRooms(ed, sels[0]!); deleteWithRooms(ed, (d) => removeAt(d, sels[0]!.path), [() => rooms], () => ed.select(null)); return; }
  const gone = sels.map((s) => structuredClone(ed.doc!.get(s.path)));
  deleteWithRooms(ed, (d) => { applyCommands(d, [{ op: 'group.delete', refs, drop_refs: true }]); }, gone.map((w, i) => () => goneWallPlan(ed.doc!, refs[i]!.split('.')[0]!, w)), () => { ed.select(null); ed.toast('deleted'); });
};
const before = (refs: string[]) => (ed: Editor) => {
  const sels = wallsOf(ed, refs);
  if (sels.length === 1) { const rooms = wallRooms(ed, sels[0]!); if (ed.edit((d) => removeAt(d, sels[0]!.path))) { ed.select(null); roomsFollow(ed, rooms); } return; }
  const gone = sels.map((s) => structuredClone(ed.doc!.get(s.path)));
  if (!ed.edit((d) => { applyCommands(d, [{ op: 'group.delete', refs, drop_refs: true }]); })) return;
  ed.select(null);
  ed.toast('deleted');
  roomsFollow(ed, gone.map((w, i) => () => goneWallPlan(ed.doc!, refs[i]!.split('.')[0]!, w)));
};

function compare(text: string, refs: string[], prepare?: (ed: Editor) => void): { a: Run; b: Run } {
  const a = run(text, now(refs), prepare), b = run(text, before(refs), prepare), at = refs.join(' ');
  expect(a.ed.doc!.toString(), at).toBe(b.ed.doc!.toString());
  const steps = (r: Run) => r.ed.history.steps.done.map((s) => ({ text: s.text, change: s.change }));
  expect(steps(a), at).toEqual(steps(b));
  expect(a.said.at(-1), at).toBe(b.said.at(-1)!);
  expect(a.asked, at).toBe(b.asked);
  expect(a.ed.selected, at).toEqual(b.ed.selected);
  expect([a.ed.states.hidden, a.ed.states.locked], at).toEqual([b.ed.states.hidden, b.ed.states.locked]);
  if (a.ed.history.canUndo) { a.ed.undo(); expect(a.ed.doc!.toString(), at).toBe(text); expect(a.ed.history.steps.done.length, at).toBe(0); }
  return { a, b };
}

test('the rooms follow a deleted wall in its own edit: one change told, one full parse, the same as two edits', () => {
  const { a, b } = compare(PLAIN, ['main.walls[4]']);
  expect(b.told.filter((x) => x === 'doc').length).toBe(2);
  expect(run(PLAIN, now(['main.walls[4]'])).told.filter((x) => x === 'doc').length).toBe(1);
  expect(a.said.at(-1)).toContain('become one room');
  const { parsed } = checkWork;
  run(PLAIN.replace('Two rooms', 'Two rooms, counted'), (ed) => { const from = checkWork.parsed; now(['main.walls[4]'])(ed); expect(checkWork.parsed - from).toBe(1); });
  expect(checkWork.parsed).toBeGreaterThan(parsed);
});

test('a question is asked after the wall is gone, as before', () => {
  const { a } = compare(ASKS, ['main.walls[4]']);
  expect(a.asked).not.toBeNull();                       // (there is no page to draw the question on here)
});

test('a locked room holds its shape: the wall goes, and the refusal is said', () => {
  const lock = (ed: Editor) => ed.states.lock(ed.raw, [ed.selectionFrom({ src: 'main.rooms[0]' })!]);
  const { a } = compare(PLAIN, ['main.walls[4]'], lock);
  expect(a.said.at(-1)).toContain('locked');
  const held = run(PLAIN, now(['main.walls[4]']), (ed) => ed.states.lock(ed.raw, wallsOf(ed, ['main.walls[4]'])));
  expect(held.ed.doc!.toString()).toBe(PLAIN);          // a locked wall stays
  expect(held.said.at(-1)).toContain('locked');
});

test('hidden things, rules and several walls: as in two edits', () => {
  compare(PLAIN, ['main.walls[4]'], (ed) => ed.states.hide(ed.raw, wallsOf(ed, ['main.walls[4]', 'main.walls[2]', 'main.rooms[1]'])));
  compare(RULES, ['main.walls[4]']);
  compare(RULES.replace('0.55', '9'), ['main.walls[4]']);   // a rule that does not hold when the wall goes
  compare(PLAIN, ['main.walls[4]', 'main.walls[1]']);
});

test('walls of larger houses, one and two at a time', async () => {
  const all = !!process.env.DELETE_ALL;
  const houses = [perfHouse({ trees: 4, contours: 4, step: 5, lake: 12 })];
  for (const n of ['small-villa', 'bungalow', 'hillside-house']) houses.push(await Bun.file(`${import.meta.dir}/../examples/${n}/house.yaml`).text());
  let merged = 0;
  for (const text of houses) {
    const floors = run(text, () => {}).ed.raw.floors as any[];
    const refs = floors.flatMap((f) => (f.walls ?? []).map((w: any, i: number) => ({ ref: `${f.id}.walls[${i}]`, inner: !w.outer }))).filter((w) => all || w.inner).map((w) => w.ref);
    const step = all ? 1 : Math.max(1, Math.floor(refs.length / 3));
    for (let i = 0; i < refs.length; i += step) {
      if (compare(text, [refs[i]!]).a.said.at(-1)?.includes('one room')) merged++;
      if (i + 1 < refs.length) compare(text, [refs[i]!, refs[i + 1]!]);
    }
  }
  expect(merged).toBeGreaterThan(2);
}, 900000);
