// `check` and `health` agree on errors (#623) and `check --json` prints JSON; same-key rooms are refused (#624).
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';

const cmd = join(import.meta.dir, '../src/cli/main.ts');
const run = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, cmd, ...a]); return { code: p.exitCode, err: p.stderr.toString(), out: p.stdout.toString() }; };
const house = (extra: string, doors = '') => `house: Cabin
floors:
  - id: g
    z: 0
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 8], outer: true}
      - {from: [8, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
${extra}    rooms:
      - {key: main, name: Main, rects: [[0, 0, 8, 8]]}
${doors}`;

for (const [name, extra] of [['duplicate wall', '      - {from: [0, 8], to: [0, 0]}\n'], ['zero-length wall', '      - {from: [3, 3], to: [3, 3]}\n']] as const) {
  test(`check and health both fail on a ${name}, check names it`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-health-'));
    try {
      const f = join(dir, 'h.yaml');
      writeFileSync(f, house(extra));
      for (const flags of [[], ['--strict']]) {
        const c = run('check', f, ...flags);
        expect(c.code).toBe(2);
        expect(c.err).toContain('wall-');
      }
      expect(run('health', f).code).toBe(2);
      const j = run('check', f, '--json');
      expect(j.code).toBe(2);
      const o = JSON.parse(j.out);
      expect(o.ok).toBe(false);
      expect(o.errors.length).toBeGreaterThan(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 60000);
}

test('check --json on a clean house is ok JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-health-'));
  try {
    const f = join(dir, 'h.yaml');
    writeFileSync(f, house(''));
    const j = run('check', f, '--json');
    expect(j.code).toBe(0);
    expect(JSON.parse(j.out).ok).toBe(true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const twoMain = `house: Cabin
floors:
  - id: g
    z: 0
    height: 2.4
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 8], outer: true}
      - {from: [8, 8], to: [0, 8], outer: true}
      - {from: [0, 8], to: [0, 0], outer: true}
    rooms:
      - {key: main, name: Main, rects: [[0, 0, 4, 8]]}
      - {key: main, name: Other, rects: [[4, 0, 8, 8]]}
`;

test('two rooms with the same key on a floor: normalize refuses, check exits 2 naming both', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-health-'));
  try {
    const f = join(dir, 'h.yaml');
    writeFileSync(f, twoMain);
    const c = run('check', f);
    expect(c.code).toBe(2);
    expect(c.err).toContain('floor g: rooms 1 and 2 have the same key main');
    expect(run('check', f, '--strict').code).toBe(2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60000);

test('room.add and room.set refuse a key clash and leave the house unchanged', () => {
  const doc = HouseDocument.parse(twoMain.replace(/      - \{key: main, name: Other.*\n/, ''));
  const before = doc.toString();
  expect(() => applyCommands(doc, [{ op: 'room.add', floor: 'g', key: 'main', rect: [4, 0, 8, 8] }])).toThrow(/main/);
  expect(doc.toString()).toBe(before);
  expect(() => applyCommands(doc, [{ op: 'room.set', floor: 'g', room: 'main', key: 'other' } as any])).toThrow(/key/);
  expect(doc.toString()).toBe(before);
});
