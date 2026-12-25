// #562: every command that rewrites a house file does it through commitHouse: it refuses (exit 3), leaving the file
// as it is, when the file changed after the command read it or another writer holds the lock.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HouseDocument } from '../src/core/document.ts';
import { loadSession, sidecarPath } from '../src/core/measure.ts';
import { existingFile, writeOver, CommitConflict } from '../src/cli/commit.ts';
import { runCollection } from '../src/cli/collection.ts';
import { runMeasure } from '../src/cli/measure.ts';
import { runMigrate } from '../src/cli/migrate.ts';
import { runNew } from '../src/cli/new.ts';

const HOUSE = `house: T   # keep me
site:
  roofs:
    - {name: Main, type: gable, rect: [0, 0, 6, 4], z: 2.5, pitch: 30}
floors:
  - id: ground
    z: 0
    walls:
      - {id: south, from: [0, 0], to: [6, 0], openings: [{id: win1, type: window, offset: 1, width: 1.2}]}
      - {id: east, from: [6, 0], to: [6, 4]}
      - {id: north, from: [6, 4], to: [0, 4]}
      - {id: west, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
    lamps:
      - {id: lamp, kind: ceiling, at: [2, 2]}
collections:
  - {id: lights, filter: {kind: [lamp]}, members: []}
`;
const OTHER = HOUSE + '# someone else was here\n';

let dir: string, house: string, out: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'house-writers-')); house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
async function quiet(f: () => Promise<number>): Promise<number> {
  out = '';
  const say = (...a: unknown[]) => { out += a.join(' ') + '\n'; };
  const spies = [spyOn(console, 'log').mockImplementation(say), spyOn(console, 'error').mockImplementation(say)];
  try { return await f(); } finally { for (const s of spies) s.mockRestore(); }
}
/** Runs f while another program rewrites the house between the command's read and its write (when it makes the new text). */
async function meanwhile(f: () => Promise<number>): Promise<number> {
  const real = HouseDocument.prototype.toString;
  const spy = spyOn(HouseDocument.prototype, 'toString').mockImplementation(function (this: HouseDocument) { writeFileSync(house, OTHER); return real.call(this); });
  let calls = 0;
  try { return await quiet(f); } finally { calls = spy.mock.calls.length; spy.mockRestore(); expect(calls).toBeGreaterThan(0); }
}

const writers: [string, () => Promise<number>, RegExp][] = [
  ['collection save', () => runCollection([house, 'save', 'all', '--filter', '{"kind":["lamp"]}']), /id: all/],
  ['collection confirm', () => runCollection([house, 'confirm', 'lights']), /members: \[ ?lamp ?\]|- lamp/],
  ['collection authorize', () => runCollection([house, 'authorize', 'lights']), /authorized: true/],
  ['measure apply', () => runMeasure([house, 'apply']), /width: 1\.3/],
  ['measure start (stable ids)', () => runMeasure([house, 'start']), /id: /],
  ['migrate --write', () => runMigrate(house, true), /kind: roof/],
];
describe.each(writers)('%s', (name, run, written) => {
  let before: string;
  beforeEach(async () => {
    if (name === 'measure apply') expect(await quiet(() => runMeasure([house, 'record', 'win1:opening.width', '1.3']))).toBe(0);
    if (name.startsWith('measure start')) writeFileSync(house, HOUSE.replace('{id: east, ', '{'));   // something to stamp
    before = readFileSync(house, 'utf8');
  });
  const log = () => existsSync(sidecarPath(house)) ? readFileSync(sidecarPath(house), 'utf8') : '';

  test('writes when nobody else does', async () => {
    expect(await quiet(run)).toBe(0);
    const now = readFileSync(house, 'utf8');
    expect(now).not.toBe(before);
    expect(now).toMatch(written);
    expect(now).toContain('# keep me');
    expect(readdirSync(dir).filter((f) => /\.(lock|tmp)$/.test(f))).toEqual([]);
    if (name === 'measure apply') expect(loadSession(house).entries.filter((e) => e.k === 'applied')).toHaveLength(1);
  });
  test('refuses when the file changed after it was read', async () => {
    const logged = log();
    expect(await meanwhile(run)).toBe(3);
    expect(out).toContain('source changed');
    expect(readFileSync(house, 'utf8')).toBe(OTHER);
    expect(log()).toBe(logged);   // the measurement log does not say it was applied
    expect(readdirSync(dir).filter((f) => /\.(lock|tmp)$/.test(f))).toEqual([]);
  });
  test('refuses while another writer holds the lock', async () => {
    const lock = house + '.home-studio.lock', logged = log();
    writeFileSync(lock, String(process.pid));
    expect(await quiet(run)).toBe(3);
    expect(out).toContain(lock);
    expect(readFileSync(house, 'utf8')).toBe(before);
    expect(log()).toBe(logged);
    expect(readFileSync(lock, 'utf8')).toBe(String(process.pid));
  });
});

test('collection --json names a conflict as edit does', async () => {
  writeFileSync(house + '.home-studio.lock', String(process.pid));
  expect(await quiet(() => runCollection([house, 'authorize', 'lights', '--json']))).toBe(3);
  expect(JSON.parse(out).error.code).toBe('stale_revision');
});

test('the command line exits 3 as well', () => {
  writeFileSync(house + '.home-studio.lock', String(process.pid));
  const cli = (...a: string[]) => Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), ...a]).exitCode;
  expect(cli('migrate', house, '--write')).toBe(3);
  expect(cli('convert', house, '--out', house)).toBe(3);
  expect(readFileSync(house, 'utf8')).toBe(HOUSE);
});

test('new --force and convert --out replace a house file under the lock', async () => {
  const lock = house + '.home-studio.lock';
  writeFileSync(lock, String(process.pid));
  expect(await quiet(() => runNew([house, '--force']))).toBe(3);
  expect(readFileSync(house, 'utf8')).toBe(HOUSE);
  rmSync(lock);
  expect(await quiet(() => runNew([house]))).toBe(2);   // as before: exists, no --force
  const old = await existingFile(house);
  writeFileSync(house, OTHER);
  await expect(writeOver(house, old, 'house: New\n')).rejects.toBeInstanceOf(CommitConflict);
  expect(readFileSync(house, 'utf8')).toBe(OTHER);
  const fresh = join(dir, 'fresh.yaml'), none = await existingFile(fresh);
  expect(none).toBeNull();
  writeFileSync(fresh, OTHER);   // someone made it first
  await expect(writeOver(fresh, none, 'house: New\n')).rejects.toBeInstanceOf(CommitConflict);
  expect(readFileSync(fresh, 'utf8')).toBe(OTHER);
  expect(await quiet(() => runNew([house, '--force']))).toBe(0);
  expect(readFileSync(house, 'utf8')).not.toBe(OTHER);
});
