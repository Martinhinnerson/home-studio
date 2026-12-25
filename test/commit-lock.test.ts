// #563: a lock left by a crashed writer is named as safe to remove; one that may be live never is. No lock is ever cleared.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { commitHouse, CommitConflict, lockRefusal } from '../src/cli/commit.ts';

const TEXT = 'house: T\n', SAFE = 'Safe to remove: ';
let dir: string, house: string, lock: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'commit-lock-')); house = join(dir, 'house.yaml'); lock = house + '.home-studio.lock'; writeFileSync(house, TEXT); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The refusal's message; checks that nothing was touched. */
async function refused(): Promise<string> {
  const e = await commitHouse(house, Buffer.from(TEXT), TEXT + '# new\n').then(() => null, (x) => x);
  expect(e).toBeInstanceOf(CommitConflict);
  expect(readFileSync(house, 'utf8')).toBe(TEXT);
  expect(existsSync(lock)).toBe(true);
  return e.message;
}
const gonePid = () => { const p = Bun.spawnSync([process.execPath, '-e', '0']); expect(p.exitCode).toBe(0); return p.pid; };

test('a writer killed halfway leaves a lock that is named as safe to remove, and removing it lets writes through', async () => {
  const child = Bun.spawnSync([process.execPath, '-e', `
    const { commitHouse } = await import(${JSON.stringify(join(import.meta.dir, '../src/cli/commit.ts'))});
    const original = Buffer.from(${JSON.stringify(TEXT)});
    original.equals = () => { process.kill(process.pid, 'SIGKILL'); while (true); };   // the lock is held here
    await commitHouse(${JSON.stringify(house)}, original, 'house: Lost\\n');`], { timeout: 20_000 });
  expect(child.signalCode).toBe('SIGKILL');
  expect(readFileSync(lock, 'utf8')).toBe(`${child.pid} ${hostname()}\n`);
  const message = await refused();
  expect(message).toContain(`process ${child.pid} is gone`);
  expect(message).toContain(SAFE + lock);
  rmSync(lock);
  await commitHouse(house, Buffer.from(TEXT), TEXT + '# new\n');
  expect(readFileSync(house, 'utf8')).toBe(TEXT + '# new\n');
  expect(existsSync(lock)).toBe(false);
});

test('locks that may be live refuse and are not called safe to remove', async () => {
  const gone = gonePid();
  const cases: [string, string][] = [
    ['live', `${process.pid} ${hostname()}\n`],
    ['live, old form', String(process.pid)],
    ['no permission to probe, or live', `1 ${hostname()}\n`],
    ['another computer', `${gone} other-${hostname()}\n`],
    ['empty: a writer has just made it', ''],
    ['half written', `${gone} ${hostname()}`],
    ['garbage', 'old'],
    ['pid 0 would probe our own group', `0 ${hostname()}\n`],
    ['negative pid', `-${gone} ${hostname()}\n`],
    ['too large to be a lock', `${gone} ${hostname()}\n`.padEnd(600, '\n')],
  ];
  for (const [name, text] of cases) {
    writeFileSync(lock, text);
    const message = await refused();
    expect([name, message.includes(SAFE)]).toEqual([name, false]);
    expect([name, message.includes(lock)]).toEqual([name, true]);
    expect([name, readFileSync(lock, 'utf8')]).toEqual([name, text]);
  }
});

test('a refused probe (EPERM) and a lock that cannot be read count as live', async () => {
  const kill = process.kill, gone = gonePid();
  writeFileSync(lock, `${gone} ${hostname()}\n`);
  process.kill = (() => { throw Object.assign(new Error('not permitted'), { code: 'EPERM' }); }) as typeof process.kill;
  try { expect(await refused()).toContain('Check for an active writer'); } finally { process.kill = kill; }
  if (process.getuid?.() !== 0) {
    chmodSync(lock, 0);
    expect(await refused()).toContain('Check for an active writer');
  }
  rmSync(lock); mkdirSync(lock);
  expect(await refused()).toContain('Check for an active writer');
});

test('a lock replaced while its old process is probed belongs to a new writer', async () => {
  const kill = process.kill, gone = gonePid(), fresh = `${process.pid} ${hostname()}\n`;
  writeFileSync(lock, `${gone} ${hostname()}\n`);
  process.kill = ((pid: number, sig: number) => { writeFileSync(lock, fresh); return kill.call(process, pid, sig); }) as typeof process.kill;
  try { expect(await refused()).not.toContain(SAFE); } finally { process.kill = kill; }
  expect(readFileSync(lock, 'utf8')).toBe(fresh);
});

test('an old lock without a computer name is not called safe outright; a vanished one says to retry', async () => {
  const gone = gonePid();
  writeFileSync(lock, String(gone));
  const message = await refused();
  expect(message).toContain(`process ${gone} is not running on this computer`);
  expect(message).not.toContain(SAFE);
  rmSync(lock);
  expect(await lockRefusal(lock)).toContain('has just finished');
});
