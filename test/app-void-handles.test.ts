// The handles of a floor opening (#494): where they are, what a drag of one makes, what is refused; the command
// refuses a crossing outline; exports leave openings out of room areas.
import { describe, expect, test } from 'bun:test';
import { applyCommands } from '../src/app/commands.ts';
import { dragVoid, voidFields, voidHandles, voidProblem, voidShape, voidSize, type VoidShape } from '../src/app/tool-void-handles.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { tidyOutline } from '../src/core/ops/void.ts';
import { finishesSchedule, roomsSchedule } from '../src/core/schedules.ts';
import { handbook } from '../src/export/handbook.ts';
import { query } from '../src/cli/query.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const rect: VoidShape = { rect: [1, 1, 3, 4] };
// an L: 3 × 2 with the top left notch out
const L: VoidShape = { points: [[1, 1], [4, 1], [4, 3], [2.5, 3], [2.5, 2], [1, 2]] };
const handle = (s: VoidShape, kind: 'vertex' | 'edge', i: number) => voidHandles(s).find((h) => h.kind === kind && h.i === i)!;

describe('handles', () => {
  test('a rectangle has four corners and four sides', () => {
    expect(voidHandles(rect).map((h) => h.kind).sort()).toEqual(['edge', 'edge', 'edge', 'edge', 'vertex', 'vertex', 'vertex', 'vertex']);
    expect(dragVoid(rect, handle(rect, 'edge', 1), [3.5, 9])).toEqual({ rect: [1, 1, 3.5, 4] });
    expect(dragVoid(rect, handle(rect, 'vertex', 0), [0.5, 1.5])).toEqual({ rect: [0.5, 1.5, 3, 4] });
  });
  test('a side of an outline slides across itself and its neighbours stretch', () => {
    // edge 2 runs from (4, 3) to (2.5, 3): only its height changes
    expect(dragVoid(L, handle(L, 'edge', 2), [0, 3.5])).toEqual({ points: [[1, 1], [4, 1], [4, 3.5], [2.5, 3.5], [2.5, 2], [1, 2]] });
  });
  test('a corner of an outline takes both its sides along', () => {
    expect(dragVoid(L, handle(L, 'vertex', 3), [2, 3.5])).toEqual({ points: [[1, 1], [4, 1], [4, 3.5], [2, 3.5], [2, 2], [1, 2]] });
  });
  test('a step dragged flush is dropped from the outline', () => {
    const flush = dragVoid(L, handle(L, 'edge', 4), [0, 3]);
    expect(voidProblem(flush)).toBeNull();
    expect(voidFields(flush)).toEqual({ points: [[1, 1], [4, 1], [4, 3], [1, 3]] });
  });
  test('too small and crossing outlines are refused', () => {
    expect(voidProblem(dragVoid(rect, handle(rect, 'edge', 1), [1.02, 0]))).toMatch(/more than 5 cm/);
    expect(voidProblem(dragVoid(L, handle(L, 'edge', 4), [0, 0.5]))).toMatch(/crosses itself/);    // the notch under the bottom
    expect(voidProblem(dragVoid(L, handle(L, 'edge', 4), [0, 1]))).toMatch(/crosses itself/);      // onto it
    expect(voidProblem(L)).toBeNull();
    expect(voidSize(L)).toEqual([3, 2]);
  });
  test('redundant points are not handles', () => {
    expect(tidyOutline([[0, 0], [1, 0], [2, 0], [2, 2], [0, 2], [0, 0]])).toEqual([[0, 0], [2, 0], [2, 2], [0, 2]]);
    expect(voidHandles(voidShape({ points: [[0, 0], [1, 0], [2, 0], [2, 2], [0, 2]] })!)).toHaveLength(8);
  });
});

const YAML = `house: Loft
floors:
  - id: upper
    z: 2.8
    walls: [{from: [0, 0], to: [8, 0]}, {from: [8, 0], to: [8, 6]}, {from: [8, 6], to: [0, 6]}, {from: [0, 6], to: [0, 0]}]
    rooms:
      - {key: gallery, name: Gallery, rects: [[0, 0, 8, 6]], floor: wood_floor}
    voids:
      - {rect: [1, 1, 3, 4]} # keep
`;

describe('the command', () => {
  test('refuses a crossing outline and keeps the comment on a good one', () => {
    const d = HouseDocument.parse(YAML);
    expect(() => applyCommands(d, [{ op: 'void.set', void: 'upper.voids[0]', points: [[1, 1], [4, 1], [4, 3], [2, 3], [2, 0], [1, 0]] } as never])).toThrow(/crosses itself/);
    applyCommands(d, [{ op: 'void.set', void: 'upper.voids[0]', rect: [1, 1, 3.5, 4] } as never]);
    expect(d.toString()).toContain('# keep');
  });
});

describe('exports', () => {
  const d = HouseDocument.parse(YAML), raw = d.raw(), house = normalize(raw);
  test('room schedule net; finishes add the net beside the inside area', () => {
    expect(roomsSchedule(raw, house).rows[0]![2]!.v).toBe(40.33);   // 7.88 x 5.88 m inside the walls, less 6 m²
    const f = finishesSchedule(raw, house), row = f.rows.find((r) => r[0]!.v === 'wood_floor')!;
    expect(f.columns.map((c) => c.label)).toEqual(['Material', 'Floor m²', 'Wall m²', 'Rooms', 'Floor net m²']);
    expect([row[1]!.v, row[4]!.v]).toEqual([46.33, 40.33]);
    const bare = HouseDocument.parse(YAML.replace(/    voids:[^]*$/, '')).raw();
    expect(finishesSchedule(bare, normalize(bare)).columns).toHaveLength(4);
  });
  test('the handbook says what is left out', () => {
    const hb = handbook({ house, raw, date: '2026-12-24', sections: ['rooms', 'materials'] });
    const all = JSON.stringify(hb);
    expect(all).toContain('40.33 m² (floor voids and hatches left out)');
    expect(all).toContain('Gallery: 46.33 m² inside the walls, less 6.00 m² open (voids and hatches).');
    const materials = hb.sections.find((s) => s.id === 'materials')!.tables[0]!;
    expect(materials.rows.find((r) => r.cells[1]!.v === 'wood_floor')!.cells[6]!.v).toBe('40.33');
  });
  test('query contents adds net beside the inside area', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hs-voids-'));
    try {
      writeFileSync(join(dir, 'house.yaml'), YAML);
      const r = await query([join(dir, 'house.yaml'), 'contents', 'gallery', '--json']) as any;
      expect(r.envelope.result.matches[0]).toMatchObject({ area: 46.334, open: 6, net: 40.334 });
    } finally { rmSync(dir, { recursive: true }); }
  });
});
