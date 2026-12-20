import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse, stringify } from 'yaml';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const cmd = join(import.meta.dir, '../src/cli/main.ts');
const fixture = join(import.meta.dir, 'fixtures/editor/house.yaml');
const run = (...a: string[]) => { const p = Bun.spawnSync([process.execPath, cmd, ...a]); return { code: p.exitCode, err: p.stderr.toString(), out: p.stdout.toString() }; };

test('check --strict passes a clean house and fails one with a warning', () => {
  expect(run('check', fixture, '--strict').code).toBe(0);
  const dir = mkdtempSync(join(tmpdir(), 'strict-'));
  try {
    const f = join(dir, 'house.yaml');
    const doc = parse(readFileSync(fixture, 'utf8')); doc.site = { ...doc.site, card: { lift: 4 } };
    writeFileSync(f, stringify(doc));
    const lenient = run('check', f);
    const strict = run('check', f, '--strict');
    expect(strict.code).toBe(2);
    expect(strict.err).toContain('--strict');
    expect(lenient.err.length).toBeGreaterThan(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('build --strict fails on a schema problem before building', () => {
  const dir = mkdtempSync(join(tmpdir(), 'strict-'));
  try {
    const f = join(dir, 'house.yaml');
    writeFileSync(f, readFileSync(fixture, 'utf8') + '\nbogus_key: 1\n');
    const r = run('build', f, '--strict', '--out', join(dir, 'out'));
    expect(r.code).toBe(2);
    expect(r.err).toContain('problem');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
