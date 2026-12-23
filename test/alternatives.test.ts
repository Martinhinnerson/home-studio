import { describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adoptAlt, compareCli, createAlt, listAlts, planAdopt } from '../src/cli/alt.ts';

const HOUSE = `house: T
floors:
  - id: main
    z: 0
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0]}
      - {id: w-e, from: [6, 0], to: [6, 4]}
      - {id: w-n, from: [6, 4], to: [0, 4]}
      - {id: w-w, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: cabinet, type: box, name: Cabinet, at: [3, 2], size: [1, 0.6, 0.8]} # keep
      - {id: closet1, type: closet, name: Closet, at: [1, 1], size: [1, 0.6, 2]}
`;
function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'alts-'));
  const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
  return { dir, house };
}
const shift = (dx: number) => [{ op: 'wall.move', wall: 'w-e', by: [dx, 0] }, { op: 'room.reshape', room: 'studio', rects: [[0, 0, 6 + dx, 4]] }];
const row = (c: any, m: string) => c.comparison.rows.find((r: any) => r.metric === m);

describe('design alternatives', () => {
  test('two alternatives differing in a wall position give area deltas', async () => {
    const { house } = tmp();
    await createAlt(house, 'wide', { ops: shift(2) });
    await createAlt(house, 'narrow', { ops: shift(-1) });
    const c = await compareCli(house, ['wide', 'narrow']);
    expect(row(c, 'area m2').values).toEqual([24, 32, 20]);
    expect(row(c, 'area m2').deltas).toEqual([null, 8, -4]);
    expect(row(c, 'storage volume m3').values[0]).toBe(1.2);
    expect(c.comparison.rooms[0].deltas).toEqual([null, 8, -4]);
    const costed = await compareCli(house, ['wide'], undefined);
    expect(costed.metrics.base.cost).toBeUndefined();
    expect((await listAlts(house)).alternatives.map((a) => a.name)).toEqual(['narrow', 'wide']);
  });

  test('adopt with unchanged base writes and keeps the original', async () => {
    const { house } = tmp();
    await createAlt(house, 'wide', { ops: shift(2) });
    const r = await adoptAlt(house, 'wide');
    expect(r.mode).toBe('direct'); expect(r.written).toBe(true);
    expect(readFileSync(house, 'utf8')).toContain('8');
    expect(readFileSync(house, 'utf8')).toContain('# keep');
    expect(r.original).toMatch(/^original-\d{4}-\d{2}-\d{2}/);
    const back = await compareCli(house, [r.original!]);
    expect(row(back, 'area m2').values).toEqual([32, 24]);
    const undo = await adoptAlt(house, r.original!);
    expect(undo.written).toBe(true);
    expect(readFileSync(house, 'utf8')).toBe(HOUSE);
  });

  test('a conflicting base edit is reported and nothing is written', async () => {
    const { house } = tmp();
    await createAlt(house, 'wide', { ops: shift(2) });
    const edited = HOUSE.replace('[[0, 0, 6, 4]]', '[[0, 0, 7, 4]]');
    writeFileSync(house, edited);
    const r = await adoptAlt(house, 'wide');
    expect(r.mode).toBe('conflict'); expect(r.written).toBe(false);
    expect(r.conflicts.map((c) => c.key)).toEqual(['main/rooms/studio']);
    expect(readFileSync(house, 'utf8')).toBe(edited);
    expect(readdirSync(join(house, '..', 'house.alts'))).toEqual(['wide.yaml']);
  });

  test('a non-conflicting base edit rebases', async () => {
    const { house } = tmp();
    await createAlt(house, 'wide', { ops: shift(2) });
    const edited = HOUSE.replace('at: [3, 2]', 'at: [3, 3]');
    writeFileSync(house, edited);
    expect((await planAdopt(house, 'wide')).merge.mode).toBe('rebased');
    const r = await adoptAlt(house, 'wide');
    expect(r.mode).toBe('rebased'); expect(r.written).toBe(true);
    const text = readFileSync(house, 'utf8');
    expect(text).toContain('at: [3, 3]'); expect(text).toContain('# keep');
    expect(text).toContain('8');
    expect(existsSync(join(house, '..', 'house.alts', r.original + '.yaml'))).toBe(true);
  });

  test('stale --from is refused; costs add up', async () => {
    const { house, dir } = tmp();
    await expect(createAlt(house, 'x', { from: 'nope' })).rejects.toThrow(/current revision/);
    writeFileSync(join(dir, 'costs.yaml'), 'floor_m2: 100\nwall_m: 10\nopening: 50\ncurrency: SEK\n');
    const c = await compareCli(house, [], join(dir, 'costs.yaml'));
    expect(c.metrics.base.cost!.total).toBe(24 * 100 + 20 * 10);
  });
});
