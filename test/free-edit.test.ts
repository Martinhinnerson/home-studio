// Free editing (#914): an edit that breaks a design rule is made and the house check names it; strict refuses it.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';
import { HouseDocument } from '../src/core/document.ts';
import { checkRules, freeBreaks } from '../src/core/rule-check.ts';
import { applyCommands } from '../src/app/commands.ts';
import { Editor } from '../src/app/editor.ts';
import type { Viewport } from '../src/app/viewport.ts';
import { setRefuseBreaks } from '../src/app/work-hints.ts';
import { build } from '../src/build.ts';
import { shortLenText } from '../src/geom/openings.ts';

const HOUSE = `house: T
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], openings: [{id: win, type: window, offset: 4, width: 1.2}]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
`;
const CENTRED = HOUSE.replace('house: T', 'house: T\nconstraints:\n  - {id: mid, kind: centre, opening: win, on: wall}');
const stage = (ops: unknown[], free: boolean, text = HOUSE) => stageWithConstraints(text, ops as never, false, {}, free).document;
const rules = (doc: HouseDocument) => checkRules(doc.house(), [], doc).list.map((v) => v.rule);
const east = (by: [number, number]) => [{ op: 'wall.move', wall: 'main.walls[1]', by }];

test('a wall move that pushes a window off its wall: made when free, named by the check; refused when strict', () => {
  const doc = stage(east([-1.5, 0]), true);
  expect(doc.raw().floors[0].walls[1].from).toEqual([4.5, 0]);
  expect(doc.raw().floors[0].walls[0].openings[0].offset).toBe(4);     // the file keeps its place
  const op = doc.house().floors[0]!.walls[0]!.ops[0]!;                // the house builds it at the wall's end
  expect(op.b).toBeLessThanOrEqual(4.5 + 1e-9);
  expect(rules(doc)).toContain('opening-host');
  expect(freeBreaks(doc).map((v) => v.ref)).toEqual(['main.walls[0].openings[0]']);
  expect(() => stage(east([-1.5, 0]), false)).toThrow('off the end of its wall');
});

test('a wall moved past the far end of its neighbours: free opens the corners, the neighbours stay; strict refuses', () => {
  const doc = stage(east([-8, 0]), true), walls = doc.raw().floors[0].walls;
  expect(walls[1].from).toEqual([-2, 0]);
  expect([walls[0].from, walls[0].to, walls[2].from, walls[2].to]).toEqual([[0, 0], [6, 0], [6, 4], [0, 4]]);
  expect(rules(doc).filter((r) => r === 'wall-joint')).toHaveLength(2);
  expect(() => stage(east([-8, 0]), false)).toThrow('cannot move that far');
});

test('a constraint the edit breaks: free keeps it unmet and the check names it; strict refuses', () => {
  const del = [{ op: 'opening.delete', opening: 'win' }];
  const doc = stage(del, true, CENTRED);
  expect(doc.raw().floors[0].walls[0].openings ?? []).toHaveLength(0);
  expect(doc.raw().constraints).toHaveLength(1);
  expect(rules(doc)).toContain('constraint');
  expect(() => stage(del, false, CENTRED)).toThrow('this edit breaks constraint mid');
  // one that still holds is kept holding: the wall grows and the window stays centred
  const grown = stage(east([1, 0]), true, CENTRED);
  expect(grown.raw().floors[0].walls[0].openings[0].offset).toBe(2.9);
  expect(rules(grown)).not.toContain('constraint');
});

test('a clone keeps the mode; a parsed file is strict', () => {
  const doc = HouseDocument.parse(HOUSE);
  expect(doc.free).toBe(false);
  doc.free = true;
  expect(doc.clone().free).toBe(true);
});

let dir = '', file = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'studio-free-')); file = join(dir, 'house.yaml'); writeFileSync(file, HOUSE); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
function edit(ops: unknown, ...args: string[]) {
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'edit', file, ...args], { stdin: Buffer.from(JSON.stringify(ops)) });
  return { status: p.exitCode, ...JSON.parse(p.stdout.toString()) };
}

test('edit is free by default and names the breaks; --strict refuses as before', () => {
  const rev = createHash('sha256').update(readFileSync(file)).digest('base64url');
  const free = edit(east([-1.5, 0]), '--write', '--expect', rev);
  expect(free.status).toBe(0);
  expect(free.breaks).toEqual([expect.objectContaining({ rule: 'opening-host', level: 'error', ref: 'main.walls[0].openings[0]' })]);
  expect(free.warnings[0]).toMatch(/^breaks the design rule opening-host/);
  expect(readFileSync(file, 'utf8')).toContain('from: [4.5, 0]');
  writeFileSync(file, HOUSE);
  const strict = edit(east([-1.5, 0]), '--write', '--expect', rev, '--strict');
  expect(strict.status).toBe(2);
  expect(strict.error.message).toContain('off the end of its wall');
  expect(readFileSync(file, 'utf8')).toBe(HOUSE);
  expect(edit([{ op: 'move', id: 'win', by: [0, 0] }].slice(0, 0)).status).toBe(2);   // a malformed batch is refused either way
});

// every edit free editing allows saves, loads again and builds, with the wall and its openings still there
test('what free editing leaves saves, loads and builds in 3D', async () => {
  const over = [{ op: 'opening.add', wall: 'main.walls[0]', kind: 'window', width: 1, from_start: 4.2 }];   // over the window there
  for (const [ops, text] of [[east([-1.5, 0]), HOUSE], [east([-8, 0]), HOUSE], [east([-5.5, 0]), HOUSE], [over, HOUSE], [[{ op: 'opening.delete', opening: 'win' }], CENTRED]] as const) {
    const saved = stage([...ops], true, text).toString(), again = HouseDocument.parse(saved), house = again.house();
    expect(house.floors[0]!.walls).toHaveLength(4);
    expect(house.floors[0]!.walls[0]!.ops.length).toBe(again.raw().floors[0].walls[0].openings?.length ?? 0);
    const r = await build(house, { readFile: async () => { throw new Error('no files'); } });
    expect(r.stats.triangles).toBeGreaterThan(0);
  }
  expect(rules(stage([...over], true))).toContain('opening-overlap');
});

function editor(text: string) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => ({}) } });
  try {
    const ed = new Editor({ el: { appendChild() {} }, clearModel() {}, reframe() {} } as unknown as Viewport);
    ed.drawSelection = ed.rebuild = () => {};
    (ed as unknown as { runBuild: () => Promise<void> }).runBuild = async () => {};   // no 3D here: the build has its own test above
    ed.load(text, null);
    return ed;
  } finally {
    if (prev) Object.defineProperty(globalThis, 'document', prev);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

test('the editor: free by default, a note names the break, one undo takes it back; the setting refuses', async () => {
  const ed = editor(HOUSE), said: string[] = [];
  ed.toast = (m: string) => { said.push(m); };
  const start = ed.doc!.toString();
  expect(ed.edit((d) => { applyCommands(d, east([-1.5, 0]) as never); })).toBe(true);
  expect(said).toEqual([]);                                             // the edit does not wait for the check
  await Bun.sleep(400);
  expect(said).toEqual([expect.stringMatching(/breaks a design rule/)]);
  expect(ed.doc!.toString()).not.toBe(start);
  ed.undo();
  expect(ed.doc!.toString()).toBe(start);
  setRefuseBreaks(true);
  try {
    expect(ed.edit((d) => { applyCommands(d, east([-1.5, 0]) as never); })).toBe(false);
    expect(ed.doc!.toString()).toBe(start);
    expect(ed.refusal).toMatch(/wall/);
  } finally { setRefuseBreaks(false); }
});

test('a window pushed over another is told of, by edit and the check', () => {
  const two = HOUSE.replace('width: 1.2}', 'width: 1.2}, {id: other, type: window, offset: 1, width: 1}');
  const doc = stage([{ op: 'opening.move', opening: 'other', from_start: 3.6 }], true, two);
  expect(freeBreaks(doc).map((v) => v.rule)).toEqual(['opening-overlap']);
  expect(freeBreaks(HouseDocument.parse(two))).toEqual([]);
  writeFileSync(file, two);
  const said = edit([{ op: 'opening.move', opening: 'other', from_start: 3.6 }]);
  expect(said.breaks.map((b: { rule: string }) => b.rule)).toEqual(['opening-overlap']);
  expect(said.warnings.filter((w: string) => /overlap/.test(w))).toHaveLength(1);
});

test('the example houses break none of the rules free editing names', () => {
  const root = join(import.meta.dir, '..', 'examples');
  for (const name of ['bungalow', 'hillside-house', 'small-villa']) {
    const doc = HouseDocument.parse(readFileSync(join(root, name, 'house.yaml'), 'utf8'));
    expect([name, freeBreaks(doc).map((v) => v.key)]).toEqual([name, []]);
  }
});

test('a drag\'s preview answers anew when the setting has changed since the same drag', async () => {
  const { dryRun } = await import('../src/app/tool-dry.ts');
  const doc = HouseDocument.parse('house: t\nfloors:\n  - id: g\n    z: 0\n    height: 2.5\n    walls:\n      - {from: [0, 0], to: [6, 0], openings: [{type: window, offset: 4, width: 1.2}]}\n    rooms: []\n');
  const cut = [{ op: 'wall.move-end', wall: 'g.walls[0]', end: 'to', at: [3.5, 0] }] as any;
  doc.free = true;
  expect(dryRun(doc, cut).ok).toBe(true);
  doc.free = false;
  expect(dryRun(doc, cut).ok).toBe(false);
});

test('a wall moved over the whole room beside it leaves that room, and the check names the two', async () => {
  const { applyCommands } = await import('../src/app/commands.ts');
  const { freeBreaks } = await import('../src/core/rule-check.ts');
  const doc = HouseDocument.parse('house: t\nfloors:\n  - id: g\n    z: 0\n    height: 2.5\n    walls:\n      - {from: [0, 0], to: [9, 0]}\n      - {from: [9, 0], to: [9, 6]}\n      - {from: [9, 6], to: [0, 6]}\n      - {from: [0, 6], to: [0, 0]}\n      - {from: [5, 0], to: [5, 6]}\n    rooms:\n      - {key: a, name: Living, rects: [[0, 0, 5, 6]]}\n      - {key: b, name: Bedroom, points: [[5, 0], [9, 0], [9, 6], [5, 6]]}\n');
  doc.free = true;
  expect(freeBreaks(doc)).toEqual([]);
  applyCommands(doc, [{ op: 'wall.move', wall: 'g.walls[4]', by: [2, 0] }] as any);
  expect(freeBreaks(doc)).toEqual([]);                       // an ordinary move: the two still share their wall
  applyCommands(doc, [{ op: 'wall.move', wall: 'g.walls[4]', by: [2, 0] }] as any);
  const [r, ...more] = freeBreaks(doc);
  expect(more).toEqual([]);
  expect([r!.rule, r!.ids, r!.box]).toEqual(['room-overlap', ['g/a', 'g/b'], [7, 0, 9, 6]]);
  expect(r!.text).toContain('over 12 m²');
});

// #938: too little wall beside a door or window is a design rule like the others
test('an opening with too little wall beside it: made and listed when free; strict refuses, and never says it has enough', () => {
  // the wall from [3, 0] joins from y 0: its face is 5 cm off x 3
  const text = HOUSE.replace('      - {from: [0, 4], to: [0, 0]}\n', '      - {from: [0, 4], to: [0, 0]}\n      - {from: [3, 0], to: [3, 4]}\n');
  const gapped = [{ op: 'opening.move', opening: 'win', from_start: 3.1499 }];
  const doc = stage(gapped, true, text);
  expect(doc.raw().floors[0].walls[0].openings[0].offset).toBe(3.15);
  const move = [{ op: 'opening.move', opening: 'win', from_start: 3.1 }];
  expect(freeBreaks(stage(move, true, text)).map((v) => [v.rule, v.level])).toEqual([['opening-clearance', 'warning']]);
  expect(() => stage(move, false, text)).toThrow('Only 0.04 m of wall between the opening and another wall, need 0.10 m.');
  for (const ops of [[{ op: 'opening.set', opening: 'win', width: 2.1, anchor: 'end' }], [{ op: 'opening.add', wall: 'main.walls[2]', kind: 'window', width: 1, from_start: 0.1 }]]) {
    expect(rules(stage(ops, true, text))).toContain('opening-clearance');
    expect(() => stage(ops, false, text)).toThrow('of wall');
  }
});

test('two openings too close are listed once, as a pair', () => {
  const add = [{ op: 'opening.add', wall: 'main.walls[0]', kind: 'window', width: 1, from_start: 2.95 }];   // 5 cm before the window at 4
  const found = checkRules(stage(add, true).house(), [], stage(add, true)).list.filter((v) => v.rule === 'opening-clearance');
  expect(found.map((v) => v.ids)).toEqual([['main.walls[0].openings[1]', 'main.walls[0].openings[0]']]);
  expect(() => stage(add, false)).toThrow('between this and the window next to it');
  // touching, as a door and its side light: no sliver of wall, not listed
  expect(rules(stage([{ ...add[0], from_start: 3 }], true))).not.toContain('opening-clearance');
});

test('a gap just under the least is never written as the least', () => {
  expect([0.0999, 0.0999999 - 1e-6, 0.096, 0.05].map(shortLenText)).toEqual(['0.099 m', '0.099 m', '0.096 m', '0.05 m']);
});
