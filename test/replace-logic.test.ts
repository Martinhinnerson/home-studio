// "Replace with…" (#724): what it can be used on, and whether the new piece fits.
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { replaceKind } from '../src/app/replace-logic.ts';
import { stageCommands } from '../src/app/commands.ts';
import { fitFindings } from '../src/core/inspect/fit.ts';
import { editHouse } from '../src/cli/edit.ts';

const TEXT = `house: Test
floors:
  - id: g
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: room, rects: [[0, 0, 6, 4]]}
    furniture:
      - {type: chair, id: c1, at: [0.6, 2]}
      - {type: chair, id: c2, at: [3, 2]}
`;

test('furniture of one kind, nothing else', () => {
  const raw = { components: { d: { type: 'chair' } }, site: { outdoor: [{ type: 'chair', at: [0, 0] }], features: [{ kind: 'path' }] },
    floors: [{ lamps: [{ at: [0, 0] }], furniture: [{ type: 'chair', at: [0, 0] }, { component: 'd', at: [1, 1] }, { type: 'sofa', at: [2, 2] }, { type: 'box', model: 'lib:a', at: [0, 0] }, { type: 'box', model: 'lib:b', at: [0, 0] }, { type: 'x', points: [] }] }] };
  const f = (i: number) => ['floors', 0, 'furniture', i];
  expect(replaceKind(raw, [f(0)])).toBe('chair');
  expect(replaceKind(raw, [f(0), f(1), ['site', 'outdoor', 0]])).toBe('chair');
  expect(replaceKind(raw, [f(3)])).toBe('box lib:a');
  for (const not of [[], [f(0), f(2)], [f(3), f(4)], [f(5)], [f(9)], [['floors', 0, 'lamps', 0]], [['site', 'features', 0]], [[...f(0), 'at']]]) expect(replaceKind(raw, not)).toBeNull();
});

test('a piece that does not fit is found, one that does is not, and the ignore list is kept', () => {
  const of = (id: string, type: string) => { const d = stageCommands(TEXT, [{ op: 'item.replace', id, type }] as any).document; return fitFindings(d.house(), [id], d.raw()); };
  expect(of('c2', 'armchair')).toEqual([]);
  const bad = of('c1', 'bed');
  expect(bad.length).toBeGreaterThan(0);
  expect(bad[0]!.ids).toContain('c1');
  const d = stageCommands(TEXT + 'inspect: {ignore: [c1]}\n', [{ op: 'item.replace', id: 'c1', type: 'bed' }] as any).document;
  expect(fitFindings(d.house(), ['c1'], d.raw())).toEqual([]);
});

test('`edit` warns and still writes nothing away', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hs-replace-')), file = join(dir, 'house.yaml');
  try {
    writeFileSync(file, TEXT);
    const run = (id: string, type: string) => editHouse({ file, batch: async () => [{ op: 'item.replace', id, type }] } as any) as any;
    expect((await run('c1', 'bed')).warnings.join()).toMatch(/c1/);
    expect((await run('c2', 'armchair')).warnings).toEqual([]);
    expect(readFileSync(file, 'utf8')).toBe(TEXT);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
