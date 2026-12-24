// `check` reports what the geometry build would refuse (#511): here a dormer window whose sill is below the roof.
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';

const cmd = join(import.meta.dir, '../src/cli/main.ts');
const run = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, cmd, ...a]); return { code: p.exitCode, err: p.stderr.toString(), out: p.stdout.toString() }; };
const house = (window: string) => `house: Cabin
floors:
  - id: ground
    z: 0
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 8], outer: true}
      - {from: [8, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
    rooms:
      - {key: main, name: Main, rects: [[0, 0, 8, 8]]}
site:
  roofs:
    - {name: Roof, type: gable, pitch: 35, floor: ground, dormers: [{type: gable, side: s, at: 4, width: 1.6, window: ${window}}]}
`;

test('check fails on a dormer window under the roof, and passes the same house with a window above it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-build-'));
  try {
    const bad = join(dir, 'bad.yaml'), ok = join(dir, 'ok.yaml');
    writeFileSync(bad, house('{width: 1, sill: 0.6, head: 2.2}'));
    writeFileSync(ok, house('{width: 1}'));
    const r = run('check', bad);
    expect(r.code).toBe(2);
    expect(r.err).toContain('below the roof at the dormer');
    expect(run('check', ok).code).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
