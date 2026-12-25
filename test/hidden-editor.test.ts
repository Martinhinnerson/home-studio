// The editor part of #268: the hidden.* commands, what the plan and a front view draw, and the wording of the answers.
import { describe, expect, test } from 'bun:test';
import { parse } from 'yaml';
import { applyCommands } from '../src/app/commands.ts';
import { legendMarkup, runShapes, shapesMarkup, STYLES, type P2, type P3 } from '../src/app/hidden-draw.ts';
import { faceRun, faceSnap, fromFace, toAlong, toX, wallWithAll } from '../src/app/hidden-shape.ts';
import { answer } from '../src/app/hidden-words.ts';
import { HouseDocument } from '../src/core/document.ts';
import { HIDDEN_KINDS, behind, wallHits } from '../src/core/hidden.ts';
import { loadHouse } from '../src/core/index.ts';
import { elevationSvg } from '../src/export/elevation.ts';

const HOUSE = `house: T   # keep me
floors:
  - id: ground
    z: 0
    walls:
      - {id: w-north, from: [0, 0], to: [6, 0]}
      - [6, 0, 6, 4]
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms: []
`;
const open = (text = HOUSE) => HouseDocument.parse(text);
const house = (doc: ReturnType<typeof open>) => loadHouse(doc.toString()).house;
const run = (doc: ReturnType<typeof open>, ...cmds: any[]) => applyCommands(doc, cmds) as any[];
const WIRE = { op: 'hidden.add', kind: 'wire', in_wall: { wall: 'w-north', points: [[1, 0], [1, 1.1], [2, 1.1]], depth: '4 cm', side: 'left' }, confirmed: ['position'] };

describe('hidden.* commands', () => {
  test('add gives an id, converts lengths, keeps comments; a wall named by its place gets an id', () => {
    const doc = open();
    const [a] = run(doc, WIRE);
    expect(a.id).toBe('wire-1');
    const [b] = run(doc, { op: 'hidden.add', kind: 'pipe', in_wall: { wall: 'ground.walls[1]', along: [0.5, 2] }, z: 0.3 });
    expect(b.id).toBe('pipe-1');
    const raw = parse(doc.toString());
    expect(raw.floors[0].walls[1].id).toBeString();
    expect(raw.floors[0].hidden[1].in_wall.wall).toBe(raw.floors[0].walls[1].id);
    expect(raw.floors[0].hidden[0].in_wall).toMatchObject({ depth: 0.04, side: 'left' });
    expect(doc.toString()).toContain('# keep me');
    expect(house(doc).floors[0]!.hidden![0]).toMatchObject({ z: [0, 1.1], in_wall: { along: [1, 2] } });
  });

  test('set changes, removes keys and points; delete removes the list with its last run', () => {
    const doc = open();
    run(doc, { op: 'hidden.add', kind: 'wire', floor: 'ground', path: [[1, 1], [3, 1]], z: 0, size: 0.02, guessed: 'all' });
    run(doc, { op: 'hidden.set', id: 'wire-1', path: [[1, 1], [2, 2], [3, 1]], size: null });
    expect(parse(doc.toString()).floors[0].hidden[0]).toMatchObject({ path: [[1, 1], [2, 2], [3, 1]], z: 0 });
    expect(parse(doc.toString()).floors[0].hidden[0].size).toBeUndefined();
    run(doc, { op: 'hidden.set', id: 'wire-1', confirmed: ['position'] });
    expect(house(doc).floors[0]!.hidden![0]!.guessed).toEqual(['depth', 'size']);
    run(doc, { op: 'hidden.delete', id: 'wire-1' });
    expect(parse(doc.toString()).floors[0].hidden).toBeUndefined();
    expect(() => run(doc, { op: 'hidden.delete', id: 'wire-1' })).toThrow(/no hidden run/);
    expect(() => run(doc, { op: 'hidden.add', kind: 'gas', floor: 'ground', path: [[0, 0]] })).toThrow(/kind is one of/);
  });

  test('a confirmed position or depth changes only when unlocked', () => {
    const doc = open();
    run(doc, { ...WIRE, confirmed: ['position', 'depth'] });
    const before = doc.toString();
    expect(() => run(doc, { op: 'hidden.set', id: 'wire-1', in_wall: { points: [[1.5, 0], [1.5, 1]] } })).toThrow(/position is confirmed; unlock/);
    expect(() => run(open(before), { op: 'hidden.set', id: 'wire-1', in_wall: { depth: 0.05 } })).toThrow(/depth is confirmed/);
    expect(() => run(open(before), { op: 'hidden.set', id: 'wire-1', confirmed: null })).toThrow(/is confirmed/);
    run(open(before), { op: 'hidden.set', id: 'wire-1', size: 0.02 });                 // not a confirmed quantity
    const unlocked = open(before);
    run(unlocked, { op: 'unlock', quantities: ['wire-1:position'] }, { op: 'hidden.set', id: 'wire-1', in_wall: { points: [[1.5, 0], [1.5, 1]] } });
    expect(house(unlocked).floors[0]!.hidden![0]!.confirmed).toEqual(['depth']);
    const again = open(before);
    run(again, { op: 'unlock', quantities: ['wire-1:position'], reconfirm: true }, { op: 'hidden.set', id: 'wire-1', in_wall: { points: [[1.5, 0], [1.5, 1]] } });
    expect(house(again).floors[0]!.hidden![0]!.confirmed).toEqual(['position', 'depth']);
  });

  test('a run with points is measured along its line, not its box', () => {
    const doc = open();
    run(doc, WIRE);
    const h = house(doc), raw = parse(doc.toString());
    expect(behind(h, raw, 'w-north', 1.0, 0.5, 0.01).items).toHaveLength(1);     // on the upright part
    expect(behind(h, raw, 'w-north', 1.5, 1.1, 0.01).items).toHaveLength(1);     // on the flat part
    expect(behind(h, raw, 'w-north', 1.8, 0.5, 0.3).items).toHaveLength(0);      // inside the box, far from the line
  });
});

describe('drawing', () => {
  const doc = open();
  run(doc, WIRE);
  run(doc, { op: 'hidden.add', kind: 'pipe', floor: 'ground', path: [[1, 2], [4, 2]], z: 0, guessed: 'all' });
  run(doc, { op: 'hidden.add', kind: 'stud', in_wall: { wall: 'w-north', along: 3 } });
  const h = house(doc), raw = parse(doc.toString()), shapes = runShapes(h, raw, 0);
  const plan = (p: P3): P2 => [p[0] * 100, -p[1] * 100];

  test('each kind has its own colour and line style, and a letter', () => {
    expect(new Set(HIDDEN_KINDS.map((k) => STYLES[k].colour)).size).toBe(6);
    expect(new Set(HIDDEN_KINDS.map((k) => `${STYLES[k].dash}/${STYLES[k].width}/${STYLES[k].core ?? ''}`)).size).toBe(6);
    const legend = legendMarkup(HIDDEN_KINDS);
    for (const name of ['Wire', 'Water pipe', 'Heating loop', 'Drain', 'Stud', 'Insulation']) expect(legend).toContain(name);
  });

  test('the plan: a wire in its wall on the noted face, a vertical stud as a ring, guesses marked', () => {
    const svg = shapesMarkup(shapes, plan);
    const wire = shapes.find((s) => s.kind === 'wire')!;
    expect(wire.lines[0]!.map((p) => p[0])).toEqual([1, 1, 2]);
    expect(wire.lines[0]![0]![1]).toBeCloseTo(h.floors[0]!.walls[0]!.line![2] / 2 - 0.04);
    expect(svg).toContain('data-run="wire-1" data-kind="wire" data-sure="true"');
    expect(svg).toContain('data-run="pipe-1" data-kind="pipe" data-sure="false" opacity="0.65"');
    expect(svg).toContain('>P?</text>');
    expect(svg).toContain('>W</text>');
    expect(svg).toMatch(/data-run="stud-1"[^>]*>(?:(?!<\/g>).)*<circle/);
  });

  test('the front view: the runs of the wall mapped to the face as seen, editable where they are lines', () => {
    for (const face of ['left', 'right'] as const) {
      const d = elevationSvg(h, raw, 'ground.walls[0]', { face, scale: 50, bare: true, date: '' });
      expect(d.faceSide).toBe(face);
      const m = { start: d.wallStart, dir: d.wallDir };
      for (const a of [0, 1.5, 6]) { expect(toX(m, a)).toBeGreaterThanOrEqual(-1e-6); expect(toAlong(m, toX(m, a))).toBeCloseTo(a); }
      const runs = wallHits(h, raw, 'ground.walls[0]').hits.map((x) => faceRun(x, m));
      const wire = runs.find((r) => r.run.id === 'wire-1')!;
      expect(fromFace(wire.points!, m)).toEqual([[1, 0], [1, 1.1], [2, 1.1]]);
      expect(runs.find((r) => r.run.id === 'stud-1')!.points).toHaveLength(2);
      expect(runs.find((r) => r.run.id === 'pipe-1')).toBeUndefined();
    }
  });

  test('snapping and finding the wall of a drawn run', () => {
    expect(faceSnap([1.02, 0.5], [[3, 3]], [1, 0], 0.05)).toEqual([1, 0.5]);
    expect(faceSnap([2.99, 3.01], [[3, 3]], null, 0.05)).toEqual([3, 3]);
    const walls = [{ src: 'a', origin: [0, 0] as P2, u: [1, 0] as P2, length: 6, thickness: 0.2 }];
    expect(wallWithAll([[1, 0.05], [3, 0.05]], walls)).toEqual({ wall: 'a', along: [1, 3], side: 'left' });
    expect(wallWithAll([[2, -0.05]], walls)).toEqual({ wall: 'a', along: 2, side: 'right' });
    expect(wallWithAll([[1, 0], [3, 1]], walls)).toBeNull();
  });
});

describe('what is behind here', () => {
  const doc = open();
  run(doc, WIRE);
  run(doc, { op: 'hidden.add', kind: 'pipe', in_wall: { wall: 'w-north', along: 1.4, depth: 0.05, side: 'right' }, z: [0, 2], guessed: 'all' });
  const h = house(doc), raw = parse(doc.toString());
  const say = (a: ReturnType<typeof answer>) => [a.title, ...a.at, ...a.around, a.caution].join('\n');

  test('says the distance, the depth from the viewed side and how sure', () => {
    const a = answer(h, raw, 'w-north', 1.02, 0.5, 'left');
    expect(a.conflicts).toBe(1);
    expect(a.title).toContain('50 mm');
    expect(a.at[0]).toContain('Wire (wire-1): 13 mm from this spot, 40 mm in from this side, position measured');
    expect(a.around[0]).toContain('in from the other side, position guessed, depth guessed');
    expect(answer(h, raw, 'w-north', 1.02, 0.5, 'right').at[0]).toContain('in from the other side');
  });

  test('never a guarantee: nothing entered, never safe, always the detector', () => {
    const none = answer(h, raw, 'ground.walls[2]', 1, 1, 'left');
    expect(none.title).toBe('Nothing entered in this wall.');
    const far = answer(h, raw, 'w-north', 5, 2.3, 'left');
    expect(far.title).toBe('Nothing entered here.');
    for (const a of [none, far, answer(h, raw, 'w-north', 1.02, 0.5, 'left')]) {
      expect(say(a)).toContain('Check with a detector');
      expect(say(a).toLowerCase()).not.toContain('safe');
    }
  });
});
