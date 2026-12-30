// The short run of the random edit series (test/edit-fuzz.ts; `bun run fuzz:edits` is the long one), and what it found (#943).
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { fuzz, headlessEditor, styleVariants } from './edit-fuzz.ts';

const root = join(import.meta.dir, '..');
const example = (n: string) => readFileSync(join(root, 'examples', n, 'house.yaml'), 'utf8');
const fixture = (n: string) => readFileSync(join(root, 'test/fixtures/editor', `${n}.yaml`), 'utf8');
const SEED = Number(process.env.SEED ?? 943), STEPS = Number(process.env.EDIT_FUZZ ?? 1);
const told = (r: Awaited<ReturnType<typeof fuzz>>) => r.failures.map((f) => `step ${f.step} seed ${f.seed} ${f.op}: ${f.what}\n${JSON.stringify(f.command)}`);

test('random everyday edits to an example house: refusals change nothing, edits save, load, undo and redo', async () => {
  const r = await fuzz({ text: example('small-villa'), seed: SEED, steps: 28 * STEPS });
  expect(told(r)).toEqual([]);
  expect(r.made).toBeGreaterThan(10 * STEPS);
}, 120_000);

test('the same with edits that break a design rule refused: none gets through', async () => {
  const r = await fuzz({ text: example('city-apartment'), seed: SEED + 1, steps: 22 * STEPS, strict: true });
  expect(told(r)).toEqual([]);
}, 120_000);

test('a small house and one whose floors share their walls: many edits, and the model kept between builds is a fresh build', async () => {
  for (const [name, seed] of [['house', SEED], ['stacked-floors', SEED + 2]] as const) {
    const r = await fuzz({ text: fixture(name), seed, steps: 150 * STEPS, buildEvery: 25 });
    expect(told(r)).toEqual([]);
    expect(r.made).toBeGreaterThan(20);
  }
}, 120_000);

test('the same house written other ways (line endings, JSON, block style, comments above): the same holds', async () => {
  for (const [style, text] of Object.entries(styleVariants(fixture('house')))) {
    const r = await fuzz({ text, seed: SEED + 3, steps: 30 * STEPS });
    expect(told(r), style).toEqual([]);
    expect(r.made, style).toBeGreaterThan(5);
  }
}, 120_000);

test('a wall cut in two: the comment above an opening goes with it to the new wall, written as it was', () => {
  const d = HouseDocument.parse(example('small-villa'));
  const note = '# the front door is taller than the floor\'s doors (its own head) with a fixed light over the leaf';
  const wall = d.raw().floors[0].walls.findIndex((w: any) => (w.openings ?? []).some((o: any) => o.style === 'transom-door'));
  expect(d.toString()).toContain(note);
  applyCommands(d, [{ op: 'wall.split', wall: `ground.walls[${wall}]`, at: 3 }] as never);
  const lines = d.toString().split('\n'), at = lines.findIndex((l) => l.trim() === note);
  expect(at).toBeGreaterThan(0);
  expect(lines[at + 1]).toContain('{type: door, offset: 1.1, width: 1.0, head: 2.35, style: transom-door');
  const walls = d.raw().floors[0].walls, cut = walls[wall], rest = walls.at(-1);
  expect(cut.openings).toBeUndefined();                                  // both openings were past the cut
  expect(rest.openings.map((o: any) => [o.type, o.offset])).toEqual([['door', 1.1], ['window', 4.6]]);
  expect(JSON.stringify(rest)).not.toContain('moving');
});

test('a wall cut between its openings: each side keeps its own, in their order', () => {
  const d = HouseDocument.parse('house: T\nsite: {ground: false}\nfloors:\n  - id: main\n    z: 0\n    walls:\n      - from: [0, 0]\n        to: [9, 0]\n        openings:\n          - {type: window, offset: 1, width: 1}   # west\n          # the middle one\n          - {type: door, offset: 4, width: 1}\n          - {type: window, offset: 7, width: 1}   # east\n');
  applyCommands(d, [{ op: 'wall.split', wall: 'main.walls[0]', at: 3 }] as never);
  const [a, b] = d.raw().floors[0].walls;
  expect(a.openings.map((o: any) => o.offset)).toEqual([1]);
  expect(b.openings.map((o: any) => [o.type, o.offset])).toEqual([['door', 1], ['window', 4]]);
  for (const c of ['# west', '# the middle one', '# east']) expect(d.toString()).toContain(c);
  expect(HouseDocument.parse(d.toString()).raw()).toEqual(d.raw());
  // sockets and switches go by their place along the wall, with their comments
  const e = HouseDocument.parse('house: T\nsite: {ground: false}\nfloors:\n  - id: main\n    z: 0\n    walls:\n      - from: [0, 0]\n        to: [9, 0]\n        electrical:\n          - {type: outlet, offset: 1}\n          # by the desk\n          - {type: outlet, offset: 5}   # double\n          - {type: switch, offset: 8}\n');
  applyCommands(e, [{ op: 'wall.split', wall: 'main.walls[0]', at: 3 }] as never);
  expect(e.raw().floors[0].walls.map((w: any) => (w.electrical ?? []).map((q: any) => [q.type, q.offset]))).toEqual([[['outlet', 1]], [['outlet', 2], ['switch', 5]]]);
  for (const c of ['# by the desk', '# double']) expect(e.toString()).toContain(c);
  // the wall and its openings written on one line
  const f = HouseDocument.parse('house: T\nsite: {ground: false}\nfloors:\n  - id: main\n    z: 0\n    walls:\n      - {from: [0, 0], to: [9, 0], openings: [{type: window, offset: 1, width: 1}, {type: door, offset: 4, width: 1}, {type: window, offset: 7, width: 1}]}\n');
  applyCommands(f, [{ op: 'wall.split', wall: 'main.walls[0]', at: 6 }] as never);
  expect(f.raw().floors[0].walls.map((w: any) => (w.openings ?? []).map((o: any) => [o.type, o.offset]))).toEqual([[['window', 1], ['door', 4]], [['window', 1]]]);
  expect(f.raw().floors[0].walls.map((w: any) => [w.from, w.to])).toEqual([[[0, 0], [6, 0]], [[6, 0], [9, 0]]]);
});

test('a list written once and used by several floors: a change on a floor that only uses it is refused with the reason, never dropped', () => {
  const text = fixture('stacked-floors');
  for (const op of [{ op: 'wall.delete', wall: 'upper.walls[1]' }, { op: 'room.delete', room: 'workshop', floor: 'upper' }, { op: 'wall.add', floor: 'upper', from: [2, 0], to: [2, 6] },
    { op: 'wall.move', wall: 'ground.walls[1]', by: [0.5, 0] }, { op: 'group.delete', refs: ['upper.rooms[0]'] }, { op: 'group.copy', refs: ['upper.walls[1]'], floor: 'upper', by: [0, 1] }, { op: 'room.rename', room: 'workshop', floor: 'upper', name: 'Loft' }]) {
    const d = HouseDocument.parse(text);
    expect(() => applyCommands(d, [op] as never), op.op).toThrow(/is written once in the file and used again here \(\*(walls|rooms)\)/);
  }
  // where it is written it changes, for every floor that uses it; the editor says no in words and keeps the file
  const d = HouseDocument.parse(text);
  applyCommands(d, [{ op: 'wall.move', wall: 'basement.walls[1]', by: [0.5, 0] }] as never);
  expect(d.raw().floors.map((f: any) => f.walls[1].from)).toEqual([[8.5, 0], [8.5, 0], [8.5, 0]]);
  expect(d.get(['floors', 2, 'walls', 1, 'from'])).toEqual([8.5, 0]);       // read through the shared list
  const ed = headlessEditor(text);
  expect(ed.edit((doc) => { applyCommands(doc, [{ op: 'wall.delete', wall: 'upper.walls[1]' }] as never); })).toBe(false);
  expect(ed.refusal).toContain('change it where it is written');
  expect(ed.doc!.toString()).toBe(text);
});
