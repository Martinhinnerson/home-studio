import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Glob } from 'bun';
import { parse } from 'yaml';
import { unrecognized } from '../src/core/unrecognized.ts';

const ROOT = resolve(import.meta.dir, '..');
const WALLS = [[0, 0, 4, 0], [4, 0, 4, 4], [4, 4, 0, 4], [0, 4, 0, 0]];
const house = (floor: object) => ({ house: 'Test', floors: [{ id: 'ground', z: 0, walls: WALLS, ...floor }] });

test('unknown furniture types are reported for furniture, devices and garden things', () => {
  const thing = { type: 'zofa', at: [2, 2] };
  const raw = { ...house({ furniture: [{ type: 'sofa' }, thing], devices: [thing] }), site: { outdoor: [thing] } };
  const out = unrecognized(raw);
  expect(out.map((l) => l.split(':')[0])).toEqual(['floors[0].furniture[1]', 'floors[0].devices[0]', 'site.outdoor[0]']);
  expect(out[0]).toContain("unknown furniture type 'zofa'; did you mean 'sofa'?");
});

test('what the builder can draw is not reported', () => {
  expect(unrecognized(house({ furniture: [{ at: [1, 1] }, { type: 'import', model: 'a.glb' }, { type: 'zofa', model: 'lib:sofa' }] }))).toEqual([]);
});

test('misspelled keys on floors, walls, openings, doors and rooms', () => {
  const out = unrecognized(house({
    heigt: 3,
    walls: [{ from: [0, 0], to: [4, 0], thicknes: 0.2, openings: [{ type: 'door', offset: 1, widht: 1, door: { hnige: 'end' } }] }],
    rooms: [{ key: 'a', rects: [[0, 0, 4, 4]], flor: 'oak' }],
  }));
  expect(out).toEqual([
    "floors[0].heigt: 'heigt' is not a known key here; did you mean 'height'?",
    "floors[0].walls[0].thicknes: 'thicknes' is not a known key here; did you mean 'thickness'?",
    "floors[0].walls[0].openings[0].widht: 'widht' is not a known key here; did you mean 'width'?",
    "floors[0].walls[0].openings[0].door.hnige: 'hnige' is not a known key here; did you mean 'hinge'?",
    "floors[0].rooms[0].flor: 'flor' is not a known key here; did you mean 'floor'?",
  ]);
});

test('keys that are read or pass through are not reported', () => {
  expect(unrecognized(house({
    _note: 'mine',
    walls: [...WALLS, { from: [0, 2], to: [4, 2], openings: [{ type: 'door', offset: 1, name: 'Hall', entity: 'binary_sensor.a', sensor: 'binary_sensor.b', door: { outer: true } }] }],
    furniture: [{ type: 'sofa', tap: 'toggle', anything: 1 }],
  }))).toEqual([]);
});

test('the repository\'s houses have nothing to report', () => {
  let seen = 0;
  for (const dir of ['examples', 'test/fixtures']) {
    for (const file of new Glob('**/*.yaml').scanSync({ cwd: join(ROOT, dir), absolute: true })) {
      const raw = parse(readFileSync(file, 'utf8'));
      if (!raw?.floors) continue;
      seen++;
      expect({ file, out: unrecognized(raw) }).toEqual({ file, out: [] });
    }
  }
  expect(seen).toBeGreaterThan(3);
});

test('check warns, and check --strict exits 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unrecognized-'));
  try {
    const file = join(dir, 'house.yaml');
    writeFileSync(file, JSON.stringify(house({ heigt: 3, furniture: [{ type: 'zofa', at: [2, 2] }] })));
    const run = (...args: string[]) => Bun.spawnSync([process.execPath, join(ROOT, 'src/cli/main.ts'), 'check', file, ...args]);
    const lax = run(), strict = run('--strict');
    expect(lax.exitCode).toBe(0);
    expect(strict.exitCode).toBe(2);
    for (const r of [lax, strict]) {
      expect(r.stderr.toString()).toContain('floors[0].heigt');
      expect(r.stderr.toString()).toContain('floors[0].furniture[0]');
    }
    expect(strict.stderr.toString()).toContain('--strict: 2 unknown');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
