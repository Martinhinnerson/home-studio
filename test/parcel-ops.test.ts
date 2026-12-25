// The property line commands (#384): every change is a command, confirmed quantities are guarded, comments stay,
// and the plot view's marks are the check `health` reads. Invented coordinates only.
import { describe, expect, spyOn, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { runRegister } from '../src/cli/register.ts';
import { capsule, flags, nearestSide, parcelArea, sides } from '../src/app/parcel-logic.ts';
import { HouseDocument } from '../src/core/document.ts';
import { distPointSeg, setbackReport } from '../src/geom/setbacks.ts';

const HOUSE = `house: Plot test
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
`;
const DRAWN = `${HOUSE}site:
  parcel:
    outline:
      - [-10, -10]  # the gate corner
      - [20, -10]
      - [20, 14]
      - [-10, 14]   # by the road
`;
const doc = (text = DRAWN) => HouseDocument.parse(text);
const run = (d: HouseDocument, ...cmds: Record<string, unknown>[]) => applyCommands(d, cmds as unknown as EditCommand[]);
/** A refused batch may leave its document half changed (the caller owns the transaction): try it on a copy. */
const attempt = (d: HouseDocument, ...cmds: Record<string, unknown>[]) => run(doc(d.toString()), ...cmds);
const parcel = (d: HouseDocument) => d.house().site.parcel!;

describe('parcel commands', () => {
  test('a new line has no setback, and it takes feet or millimetres', () => {
    const d = doc(HOUSE);
    run(d, { op: 'parcel.set', outline: [[-10, -10], [20, -10], [20, '14000 mm'], [-10, 14]] });
    expect(parcel(d)).toEqual({ outline: [[-10, -10], [20, -10], [20, 14], [-10, 14]], setbacks: { default: 0, edges: {} } });
    expect(d.toString()).not.toContain('setbacks');
    expect(() => run(doc(HOUSE), { op: 'parcel.set', setback: 4 })).toThrow('give an outline');
    expect(() => run(doc(HOUSE), { op: 'parcel.side.set', side: 0, length: 4 })).toThrow('no property line yet');
  });

  test('a line that crosses itself, has no area or too few corners is refused and nothing changes', () => {
    for (const outline of [[[0, 0], [10, 10], [10, 0], [0, 10]], [[0, 0], [5, 0], [10, 0]], [[0, 0], [1, 1]]]) {
      const d = doc(HOUSE);
      expect(() => attempt(d, { op: 'parcel.set', outline })).toThrow('property line');
    }
    const d = doc();
    expect(() => attempt(d, { op: 'parcel.corner.set', corner: 1, at: [-5, 20] })).toThrow('crosses itself');
    expect(() => attempt(d, { op: 'parcel.corner.set', corner: 1, at: [-10, 20] })).toThrow('touches itself');
  });

  test('corners move, are added and removed; comments stay and each side keeps its setback', () => {
    const d = doc();
    run(d, { op: 'parcel.set', setback: 4 }, { op: 'parcel.side.set', side: 1, setback: 6 }, { op: 'parcel.side.set', side: 2, setback: 2 });
    run(d, { op: 'parcel.corner.add', side: 1, at: [22, 2] });
    expect(sides(d.house()).map((s) => s.setback)).toEqual([4, 6, 6, 2, 4]);
    run(d, { op: 'parcel.corner.delete', corner: 2 });
    expect(sides(d.house()).map((s) => s.setback)).toEqual([4, 6, 2, 4]);
    // two different sides become one: the larger setback
    run(d, { op: 'parcel.corner.delete', corner: 2 });
    expect(sides(d.house()).map((s) => s.setback)).toEqual([4, 6, 4]);
    expect(() => attempt(d, { op: 'parcel.corner.delete', corner: 0 })).toThrow('at least 3');
    expect(d.toString()).toContain('# the gate corner');
    expect(d.toString()).toContain('# by the road');
  });

  test('removing the first corner merges the last and first sides', () => {
    const d = doc();
    run(d, { op: 'parcel.side.set', side: 3, setback: 5 }, { op: 'parcel.side.set', side: 1, setback: 3 });
    run(d, { op: 'parcel.corner.delete', corner: 0 });
    expect(sides(d.house()).map((s) => [s.from, s.to, s.setback])).toEqual([[[20, -10], [20, 14], 3], [[20, 14], [-10, 14], 0], [[-10, 14], [20, -10], 5]]);
  });

  test('a typed length moves the end corner along the side; null and 0 take setbacks away', () => {
    const d = doc();
    run(d, { op: 'parcel.side.set', side: 0, length: 25 });
    expect(parcel(d).outline[1]).toEqual([15, -10]);
    run(d, { op: 'parcel.set', setback: 4.5, count_eaves: true }, { op: 'parcel.side.set', side: 0, setback: 2 });
    run(d, { op: 'parcel.side.set', side: 0, setback: null });
    expect(parcel(d).setbacks).toEqual({ default: 4.5, edges: {}, count_eaves: true });
    run(d, { op: 'parcel.set', setback: null, count_eaves: false });
    expect(d.toString()).not.toContain('setbacks');
    expect(() => attempt(d, { op: 'parcel.side.set', side: 4, length: 2 })).toThrow('from 0 to 3');
    expect(() => attempt(d, { op: 'parcel.side.set', side: 0, setback: -1 })).toThrow('0 or more');
    run(d, { op: 'parcel.delete' });
    expect(d.house().site.parcel).toBeUndefined();
  });

  test('confirmed corners, lengths and setbacks are refused without unlock, and the refusal spells out no coordinates', () => {
    const d = doc();
    run(d, { op: 'confirm', id: 'parcel', quantities: ['position'] });
    expect(() => attempt(d, { op: 'parcel.corner.set', corner: 1, at: [21, -10] })).toThrow(/Property line parcel position is confirmed \(4 corners\)/);
    expect(() => attempt(d, { op: 'parcel.corner.add', side: 0, at: [5, -11] })).toThrow('unlock');
    let message = '';
    try { attempt(d, { op: 'parcel.side.set', side: 0, length: 25 }); } catch (e) { message = (e as Error).message; }
    expect(message).toContain('unlock');
    expect(message).not.toContain('-10');
    run(d, { op: 'parcel.set', setback: 3 });     // the corners are untouched
    run(d, { op: 'unlock', quantities: ['parcel:position'] }, { op: 'parcel.corner.set', corner: 1, at: [21, -10] });
    expect((d.get(['site', 'parcel']) as any).confirmed).toBeUndefined();

    run(d, { op: 'confirm', id: 'parcel', quantities: ['length', 'setback'] });
    expect(() => attempt(d, { op: 'parcel.corner.set', corner: 1, at: [22, -10] })).toThrow('length is confirmed');
    expect(() => attempt(d, { op: 'parcel.set', setback: 2 })).toThrow('setback is confirmed');
    expect(() => attempt(d, { op: 'parcel.side.set', side: 0, setback: 8 })).toThrow('setback is confirmed');
  });

  test('a setbacks mapping written by hand with numbered edges and comments is edited in place', () => {
    const d = doc(`${DRAWN}    setbacks:\n      default: 4   # the local plan\n      edges:\n        0: 6       # the road\n`);
    run(d, { op: 'parcel.side.set', side: 0, setback: 7 }, { op: 'parcel.side.set', side: 2, setback: 1 });
    expect(sides(d.house()).map((s) => s.setback)).toEqual([7, 4, 1, 4]);
    expect(d.toString()).toContain('# the local plan');
  });
});

/** The mark the plot view draws: a point of a flagged building that is over the line or closer to a side than its setback. */
function marked(d: HouseDocument, p: [number, number]): boolean {
  const house = d.house(), line = house.site.parcel!.outline;
  let inside = false;
  for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
    const a = line[i]!, b = line[j]!;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return !inside || sides(house).some((s) => s.setback > 0 && distPointSeg(p, s.from, s.to) < s.setback);
}

describe('setbacks on a corner-shaped plot', () => {
  // an L: the notch is above and to the right of the house
  const L = `${HOUSE}site:
  parcel:
    outline: [[-10, -10], [20, -10], [20, 3], [11, 3], [11, 16], [-10, 16]]
`;

  test('flags are the buildings health reports, with the same shortfall', () => {
    const d = doc(L);
    expect(flags(d.house())).toEqual([]);
    run(d, { op: 'parcel.set', setback: 4 });
    const report = setbackReport(d.house())!, [flag] = flags(d.house());
    expect(report.buildings[0]!.status).toBe('setback');
    expect(flag).toMatchObject({ over: false, short: 1.15 });       // the walls' outer face is 2.85 m from the notch's side
    expect(flag!.short).toBe(Math.max(...report.buildings[0]!.edges.map((e) => e.short)));
    expect(marked(d, [7.9, 4])).toBe(true);                          // the part near the notch
    expect(marked(d, [1, 1])).toBe(false);
    run(d, { op: 'parcel.set', setback: 2.8 });
    expect(flags(d.house())).toEqual([]);
  });

  test('a building over the line, and eaves counted or not', () => {
    const d = doc(L);
    run(d, { op: 'parcel.corner.set', corner: 3, at: [7, 3] }, { op: 'parcel.corner.set', corner: 4, at: [7, 16] });
    expect(flags(d.house())[0]!.over).toBe(true);
    expect(marked(d, [7.9, 4])).toBe(true);
    expect(marked(d, [1, 1])).toBe(false);

    const roofed = doc(L.replace('site:\n', 'site:\n  roofs:\n    - {type: gable, pitch: 30, overhang: 0.6}\n'));
    run(roofed, { op: 'parcel.set', setback: 2.8 });
    expect(flags(roofed.house())).toEqual([]);
    run(roofed, { op: 'parcel.set', count_eaves: true });
    expect(flags(roofed.house())[0]!.short).toBeCloseTo(0.55, 2);
  });

  test('area, the side under a point and the strip a setback forbids', () => {
    const house = doc(L).house();
    expect(parcelArea(house)).toBe(30 * 13 + 21 * 13);
    expect(nearestSide([5, -9.9], house.site.parcel!.outline, 0.2)).toMatchObject({ side: 0, at: [5, -10] });
    expect(nearestSide([5, 0], house.site.parcel!.outline, 0.2)).toBeNull();
    for (const p of capsule([0, 0], [10, 0], 2)) expect(distPointSeg(p, [0, 0], [10, 0])).toBeCloseTo(2, 6);
  });
});

describe('import-parcel and a confirmed line', () => {
  test('an outline that would move confirmed corners is refused, written or not, and the file stays', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'parcel-import-'));
    const house = join(dir, 'house.yaml'), outline = join(dir, 'outline.csv');
    const said: string[] = [];
    const quiet = [spyOn(console, 'error').mockImplementation((m: unknown) => void said.push(String(m))), spyOn(console, 'log').mockImplementation(() => {})];
    try {
      const d = doc();
      run(d, { op: 'confirm', id: 'parcel', quantities: ['position'] });
      await writeFile(house, d.toString());
      await writeFile(outline, 'x,y\n-10,-10\n22,-10\n22,14\n-10,14\n');
      for (const mode of ['--write', '--dry']) expect(await runRegister([house, outline, mode], 'import-parcel')).toBe(2);
      expect(said.join('\n')).toContain('position is confirmed (4 corners)');
      expect(await readFile(house, 'utf8')).toBe(d.toString());
    } finally {
      for (const q of quiet) q.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
