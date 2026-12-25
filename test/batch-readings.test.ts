// #642: a batch of many commands reads the house once per state of the file, with the same checks and the same
// result as before. Counts whole-house readings instead of timing them.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyCommands, CommandError, stageCommands, type EditCommand } from '../src/app/commands.ts';
import { editHouse } from '../src/cli/edit.ts';
import { stageWithConstraints } from '../src/core/constraints-stage.ts';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { readings } from '../src/core/normalize.ts';
import { linesMeet } from '../src/core/terrain.ts';

const HOUSE = `# a made-up plot
format: 1
house: Batch
floors:
  - id: ground
    z: 0
    walls:
      - {id: w1, from: [0, 0], to: [8, 0]}
      - {id: w2, from: [8, 0], to: [8, 6]}
      - {id: w3, from: [8, 6], to: [0, 6]}
      - {id: w4, from: [0, 6], to: [0, 0]}   # the west wall
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]]}
site:
  plot: [-20, -20, 40, 40]
  terrain:
    lines:
      - {name: low, h: 0, points: [[-20, -10], [40, -10]]}
      - {name: high, h: 1, points: [[-20, -15], [40, -15]]}
`;

const path = (i: number, name = `p${i}`): EditCommand => ({ op: 'feature.add', type: 'path', name, points: [[10, i * 0.2], [14, i * 0.2]], width: 0.15 });
const paths = (n: number) => Array.from({ length: n }, (_, i) => path(i));

/** No aliases, so that each command can also be run in a batch of its own. */
const MIXED: EditCommand[] = [
  path(0, 'Front path'),
  { op: 'wall.add', floor: 'ground', from: [20, 0], to: [24, 0] },
  { op: 'opening.add', wall: 'ground.walls[4]', kind: 'window', width: 1, centre: 2 },
  { op: 'feature.set', feature: 'Front path', width: 0.4 },
  { op: 'item.add', floor: 'ground', type: 'chair', at: [2, 2], id: 'seat' },
  { op: 'item.set', id: 'seat', at: [3, 2] },
  { op: 'opening.move', opening: 'ground.walls[4].openings[0]', centre: 2.5 },
  { op: 'wall.set', wall: 'w4', thickness: 0.3 },
  { op: 'terrain.line.add', name: 'ridge', h: 2, points: [[-20, 20], [40, 20]] },
  { op: 'feature.add', type: 'fence', name: 'Back fence', points: [[-5, 15], [15, 15]] },
  { op: 'gate.add', feature: 'Back fence', at: 4 },
  { op: 'feature.delete', feature: 'Front path' },
  path(5, 'Side path'),
];

const failure = (run: () => unknown): CommandError => {
  try { run(); } catch (e) { expect(e).toBeInstanceOf(CommandError); return e as CommandError; }
  throw new Error('nothing was refused');
};
const counted = (run: () => unknown) => { const before = readings.count; run(); return readings.count - before; };

describe('the reading of a house kept with its document', () => {
  test('is what a fresh reading gives, and the caller cannot change it', () => {
    const doc = HouseDocument.parse(HOUSE);
    const first = doc.house();
    expect(first).toStrictEqual(normalize(doc.raw()));
    first.floors[0].walls.length = 0;
    first.name = 'changed';
    first.site.terrain!.lines.push(first.site.terrain!.lines[0]);
    expect(counted(() => expect(doc.house()).toStrictEqual(normalize(HouseDocument.parse(HOUSE).raw())))).toBe(1);
    expect(doc.house()).not.toBe(doc.house());
  });

  test('is read again after every kind of change to the file', () => {
    const doc = HouseDocument.parse(HOUSE);
    const changes: (() => void)[] = [
      () => doc.set(['floors', 0, 'walls', 0, 'to'], [9, 0]),   // numbers only: the parsed file is patched
      () => doc.set(['house'], 'Other'),
      () => doc.insert(['floors', 0, 'walls'], 4, { from: [20, 0], to: [21, 0] }),
      () => doc.move(['floors', 0, 'walls'], 0, 1),
      () => doc.remove(['floors', 0, 'walls', 4]),
      () => doc.moveItem('site:terrain:low', [0, 0]),
    ];
    for (const change of changes) {
      doc.house();
      try { change(); } catch { continue; }
      expect(doc.house()).toStrictEqual(normalize(doc.raw()));
    }
  });

  test('a copy of the document, warnings and a house that does not load', () => {
    const doc = HouseDocument.parse(HOUSE);
    doc.house();
    const copy = doc.clone();
    copy.set(['house'], 'Copy');
    expect([copy.house().name, doc.house().name]).toEqual(['Copy', 'Batch']);
    expect(counted(() => doc.house({ warnings: [] }))).toBe(1);
    doc.set(['floors', 0, 'walls', 0, 'to'], 'east');
    const why = (): string => { try { doc.house(); return ''; } catch (e) { return (e as Error).message; } };
    expect(why()).not.toBe('');
    expect(counted(why)).toBe(1);   // refused each time, never answered from before the change
    expect(why()).toBe(why());
  });
});

describe('a batch', () => {
  test('gives the same file in one go as one command at a time', () => {
    let text = HOUSE;
    for (const c of MIXED) text = stageCommands(text, [c]).document.toString();
    const together = stageCommands(HOUSE, MIXED).document.toString();
    expect(together).toBe(text);
    expect(together).toContain('# the west wall');
    expect(together).toContain('Side path');
  });

  test('a command refused in the middle names itself, as it does alone, and nothing is written', async () => {
    const bad: EditCommand[] = [
      { op: 'feature.add', type: 'fence', points: [[0, 9], [0, 9]] },
      { op: 'feature.set', feature: 'Nothing', width: 1 },
      { op: 'opening.add', wall: 'ground.walls[0]', kind: 'window', width: 20 },
      { op: 'item.set', id: 'gone', at: [1, 1] },
    ];
    const dir = mkdtempSync(join(tmpdir(), 'batch-642-')), file = join(dir, 'house.yaml');
    try {
      writeFileSync(file, HOUSE);
      const expected = createHash('sha256').update(HOUSE).digest('base64url');
      for (const command of bad) {
        const at = 6;
        let text = HOUSE;
        for (const c of MIXED.slice(0, at)) text = stageCommands(text, [c]).document.toString();
        const alone = failure(() => stageCommands(text, [command]));
        const batch = [...MIXED.slice(0, at), command, ...MIXED.slice(at)];
        const together = failure(() => stageCommands(HOUSE, batch));
        expect([together.index, together.message, together.field]).toEqual([at, alone.message, alone.field]);
        await expect(editHouse({ file, expected, write: true, batch: async () => batch })).rejects.toThrow();
        expect(readFileSync(file, 'utf8')).toBe(HOUSE);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('reads the house once per command that changes it', () => {
    const count = (batch: EditCommand[], text = HOUSE) => { const doc = HouseDocument.parse(text); return counted(() => applyCommands(doc, batch)); };
    expect(count(paths(40))).toBe(40);   // the check after each, the last of which also answers the check of the whole batch
    const one = stageCommands(HOUSE, [path(0)]).document.toString();
    const sets = Array.from({ length: 40 }, (_, i): EditCommand => ({ op: 'feature.set', feature: 'p0', width: 0.2 + i / 1000 }));
    expect(count(sets, one)).toBe(41);   // was three for each: looking it up, before and after
  });
});

describe('a batch our own code built may be longer than 100', () => {
  test('refused as before unless the code asks', () => {
    expect(failure(() => stageCommands(HOUSE, paths(101))).message).toBe('expected an array of 1 to 100 operations');
    expect(failure(() => stageWithConstraints(HOUSE, paths(101))).message).toBe('expected an array of 1 to 100 operations');
    expect(failure(() => stageCommands(HOUSE, paths(121), false, { maxOps: 120 })).message).toBe('expected an array of 1 to 120 operations');
    expect(stageCommands(HOUSE, paths(120), false, { maxOps: 120 }).changes).toHaveLength(120);
  });

  test('every command is still checked, and it is all or nothing', async () => {
    const batch = paths(130);
    batch[117] = { op: 'feature.add', type: 'fence', points: [[0, 9], [0, 9]] };
    expect(failure(() => stageWithConstraints(HOUSE, batch, false, { maxOps: 130 })).index).toBe(117);
    const dir = mkdtempSync(join(tmpdir(), 'batch-642-')), file = join(dir, 'house.yaml');
    try {
      writeFileSync(file, HOUSE);
      const expected = createHash('sha256').update(HOUSE).digest('base64url');
      await expect(editHouse({ file, expected, write: true, maxOps: 130, batch: async () => batch })).rejects.toThrow();
      expect(readFileSync(file, 'utf8')).toBe(HOUSE);
      await expect(editHouse({ file, expected, write: true, batch: async () => paths(130) })).rejects.toThrow('1 to 100');
      await editHouse({ file, expected, write: true, maxOps: 130, batch: async () => paths(130) });
      expect(HouseDocument.parse(readFileSync(file, 'utf8')).house().site.features).toHaveLength(130);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);
});

test('contour lines that are apart are passed over without changing which lines meet', () => {
  const line = (...points: [number, number][]) => ({ points, closed: false });
  const base = line([0, 0], [10, 0]);
  expect(linesMeet(base, line([5, -1], [5, 1]))).toBe(true);
  expect(linesMeet(base, line([10, 0], [12, 3]))).toBe(true);   // touching at an end
  expect(linesMeet(base, line([4, 0], [20, 0]))).toBe(true);    // along each other
  expect(linesMeet(base, line([10 + 5e-7, 0], [12, 0]))).toBe(true);   // within the tolerance
  expect(linesMeet(base, line([10.01, 0], [12, 0]))).toBe(false);
  expect(linesMeet(base, line([0, 1], [10, 1]))).toBe(false);
  expect(linesMeet(line([0, 0], [10, 0], [10, 10]), { points: [[2, 2], [8, 2], [8, 8]], closed: true })).toBe(false);
  expect(linesMeet({ points: [[2, 2], [12, 2], [8, 8]], closed: true }, line([0, 0], [10, 0], [10, 10]))).toBe(true);
});
