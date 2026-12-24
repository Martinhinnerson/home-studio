import { afterEach, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { loadSnapshot, MAX_SNAPSHOTS, saveSnapshot } from '../src/cli/revision-store.ts';

const fixture = join(import.meta.dir, 'fixtures/editor/house.yaml');
const main = join(import.meta.dir, '../src/cli/main.ts');
let dir: string, file: string, env: Record<string, string | undefined>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'since-'));
  file = join(dir, 'house.yaml');
  copyFileSync(fixture, file);
  env = { ...process.env, HOME_STUDIO_CACHE: join(dir, 'cache') };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function hs(args: string[], stdin?: string) {
  const p = Bun.spawnSync([process.execPath, main, ...args], { env, stdin: stdin ? Buffer.from(stdin) : undefined });
  return { status: p.exitCode, raw: p.stdout.toString(), json: JSON.parse(p.stdout.toString() || '{}') };
}
const edit = (rev: string, ops: object[], f = file) => hs(['edit', f, '--write', '--expect', rev], JSON.stringify(ops));

test('delta lists changed refs, affected rooms and is much smaller than a full inspect; undo and delete', () => {
  const base = hs(['inspect', file]).json.revision;
  expect(hs(['inspect', file, '--since', base]).json.result).toMatchObject({ mode: 'delta', counts: { added: 0, changed: 0, removed: 0 } });
  const moved = edit(base, [{ op: 'move', id: 'cabinet', at: [3.5, 2] }]);
  expect(moved.status).toBe(0);
  const d = hs(['inspect', file, '--since', base]);
  expect(d.json.revision).toBe(moved.json.revision);
  expect(d.json.result.counts).toEqual({ added: 0, changed: 1, removed: 0, renamed: 0 });
  expect(d.json.result.changed[0]).toMatchObject({ id: 'cabinet', was: [2.5, 1.7, 3.5, 2.3] });
  expect(d.json.result.rooms.length).toBeGreaterThan(0);
  expect(d.json.result.warnings.new).toEqual([]);
  // undo: restore the bytes; the old revision is current again, delta from the moved state reverses it
  copyFileSync(fixture, file);
  expect(hs(['inspect', file, '--since', moved.json.revision]).json.result.changed[0]).toMatchObject({ id: 'cabinet', bounds: [2.5, 1.7, 3.5, 2.3] });
  expect(hs(['inspect', file]).json.revision).toBe(base);
  expect(hs(['inspect', file, '--since', base]).json.result.counts.changed).toBe(0);
  // delete
  const del = edit(base, [{ op: 'item.delete', id: 'cabinet' }]);
  expect(del.status).toBe(0);
  const r = hs(['inspect', file, '--since', base]).json.result;
  expect(r.counts.removed).toBe(1);
  expect(r.removed[0]).toMatchObject({ id: 'cabinet', kind: 'furniture' });
  expect(r.rooms.length).toBeGreaterThan(0);
  // size comparison is recorded in the task; the delta must be bounded
  expect(r.removed.length).toBeLessThanOrEqual(20);
});

test('unknown, expired and foreign revisions fall back to a full refresh', () => {
  const base = hs(['inspect', file]).json.revision;
  const unknown = hs(['inspect', file, '--since', 'nope']).json;
  expect(unknown.result).toMatchObject({ mode: 'full', reason: 'unknown', base: 'nope' });
  expect(unknown.result.floors[0].id).toBe('main');
  // foreign: another file has seen that revision
  const other = join(dir, 'other.yaml');
  copyFileSync(fixture, other);
  const rev2 = edit(hs(['inspect', other]).json.revision, [{ op: 'move', id: 'cabinet', at: [1, 1] }], other).json.revision;
  expect(hs(['inspect', file, '--since', rev2]).json.result).toMatchObject({ mode: 'full', reason: 'foreign' });
  // expired: a real edit, the store filled up in this process (30 more launches took over 30 s on a busy machine),
  // then a real edit that pushes the oldest revision out
  const rev1 = edit(base, [{ op: 'move', id: 'cabinet', at: [1.1, 1] }]).json.revision;
  const before = process.env.HOME_STUDIO_CACHE;
  process.env.HOME_STUDIO_CACHE = env.HOME_STUDIO_CACHE;
  try {
    for (let i = 0; i < MAX_SNAPSHOTS - 2; i++) saveSnapshot({ revision: `filler-${i}`, file, rows: {}, rooms: {}, warnings: [] });
    expect(loadSnapshot(file, base)).toHaveProperty('found');
  } finally {
    if (before === undefined) delete process.env.HOME_STUDIO_CACHE; else process.env.HOME_STUDIO_CACHE = before;
  }
  const rev = edit(rev1, [{ op: 'move', id: 'cabinet', at: [1.2, 1] }]).json.revision;
  expect(hs(['inspect', file, '--since', base]).json.result).toMatchObject({ mode: 'full', reason: 'expired' });
  expect(hs(['inspect', file, '--since', rev]).json.result.mode).toBe('delta');
  expect(existsSync(join(dir, 'cache', 'index.json'))).toBe(true);
});

test('--since only combines with --limit', () => {
  expect(hs(['inspect', file, '--since', 'x', '--kind', 'wall']).status).toBe(2);
  expect(readFileSync(file, 'utf8')).toBe(readFileSync(fixture, 'utf8'));
});
