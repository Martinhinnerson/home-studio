// Openings and walls with impossible sizes are refused (#625).
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HouseError, normalize } from '../src/core/index.ts';
import { openingOverlaps } from '../src/core/house-checks.ts';

const house = (wall: Record<string, any>) => ({
  house: 'T',
  floors: [{ id: 'g', z: 0, walls: [{ from: [0, 0], to: [10, 0], ...wall }, { from: [10, 0], to: [10, 8] }, { from: [10, 8], to: [0, 8] }, { from: [0, 8], to: [0, 0] }] }],
});
const msg = (wall: Record<string, any>): string => {
  try { normalize(house(wall)); } catch (e) { expect(e).toBeInstanceOf(HouseError); return (e as Error).message; }
  return '';
};

describe('openings', () => {
  test('width 0 or negative is refused, with path and value', () => {
    expect(msg({ openings: [{ type: 'window', offset: 1, width: 0 }] })).toMatch(/wall 1, opening 1.*width.*greater than 0.*0/);
    expect(msg({ openings: [{ type: 'door', offset: 1, width: -0.9 }] })).toMatch(/opening 1.*-0\.9/);
  });
  test('overlapping openings still load (so the house can be repaired)', () => {
    expect(msg({ openings: [{ type: 'window', offset: 1, width: 2 }, { type: 'window', offset: 2.5, width: 1 }] })).toBe('');
  });
});

describe('walls', () => {
  test('thickness 0 or negative is refused', () => {
    expect(msg({ thickness: 0 })).toMatch(/wall 1 thickness.*greater than 0.*0/);
    expect(msg({ thickness: -0.2 })).toMatch(/-0\.2/);
  });
  test('absurd thickness is a warning, not an error', () => {
    const w: string[] = [];
    normalize(house({ thickness: 5 }), { warnings: w });
    expect(w.some((m) => /thickness 5 m.*implausible/.test(m))).toBe(true);
    const ok: string[] = [];
    normalize(house({ thickness: 0.3 }), { warnings: ok });
    expect(ok.some((m) => /implausible/.test(m))).toBe(false);
  });
});

describe('overlapping openings are a check error (#625)', () => {
  const overlaps = (ops: Record<string, any>[]) => openingOverlaps(normalize(house({ openings: ops })));
  test('stacked windows are fine', () => {
    expect(overlaps([{ type: 'window', offset: 1, width: 2, sill: 0.3, head: 1 }, { type: 'window', offset: 1, width: 2, sill: 1.5, head: 2.2 }])).toEqual([]);
  });
  test('0.5 mm of overlap is fine', () => {
    expect(overlaps([{ type: 'window', offset: 1, width: 2 }, { type: 'window', offset: 2.9995, width: 1 }])).toEqual([]);
  });
  test('real overlap is found, naming both', () => {
    const r = overlaps([{ type: 'window', offset: 1, width: 2 }, { type: 'window', offset: 2.5, width: 1 }]);
    expect(r.length).toBe(1);
    expect(r[0]!.message).toMatch(/opening 1.*opening 2.*overlap/);
  });
  test('check and health exit 2 on it; stacked windows exit 0', () => {
    const cmd = join(import.meta.dir, '../src/cli/main.ts');
    const run = (...a: string[]) => Bun.spawnSync([process.execPath, cmd, ...a]).exitCode;
    const yaml = (w2: string) => `house: Cabin
floors:
  - id: g
    z: 0
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 1, width: 2, sill: 0.3, head: 1}, {type: window, offset: ${w2}}]}
      - {from: [8, 0], to: [8, 8], outer: true}
      - {from: [8, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
    rooms:
      - {key: main, name: Main, rects: [[0, 0, 8, 8]]}
`;
    const dir = mkdtempSync(join(tmpdir(), 'overlap-'));
    try {
      const bad = join(dir, 'bad.yaml'), ok = join(dir, 'ok.yaml');
      writeFileSync(bad, yaml('1.5, width: 1, sill: 0.6, head: 1.8'));
      writeFileSync(ok, yaml('1.5, width: 1, sill: 1.5, head: 2.2'));
      expect(run('check', bad)).toBe(2);
      expect(run('health', bad)).toBe(2);
      expect(run('check', ok)).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);
});
