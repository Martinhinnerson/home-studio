// CLI commands take a project folder where they take a house file (#398 step 2).
import { describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { housePath } from '../src/cli/mcp/paths.ts';

const FIXTURE = join(import.meta.dir, 'fixtures/project-folder/Demo.hstudio');
const MAIN = join(import.meta.dir, '../src/cli/main.ts');
const copy = () => { const d = join(realpathSync(mkdtempSync(join(tmpdir(), 'hs-projcli-'))), 'Demo.hstudio'); cpSync(FIXTURE, d, { recursive: true }); return d; };
const cli = (...a: string[]) => {
  const r = Bun.spawnSync([process.execPath, MAIN, ...a], { stdout: 'pipe', stderr: 'pipe' });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

describe('project folder arguments', () => {
  test('check, records, alt list read the folder\'s house', () => {
    expect(cli('check', FIXTURE)).toEqual({ code: 0, out: expect.stringContaining('4 walls') });
    expect(cli('records', FIXTURE, 'list')).toEqual({ code: 0, out: 'no records\n' });
    expect(cli('alt', 'list', FIXTURE)).toEqual({ code: 0, out: 'no alternatives\n' });
  });
  test('measure writes private/measure.yaml; build writes out/', () => {
    const d = copy();
    const m = cli('measure', d, 'start');
    expect(m.code).toBe(0);
    expect(m.out).toContain(join(d, 'private', 'measure.yaml'));
    expect(existsSync(join(d, 'private', 'measure.yaml'))).toBe(true);
    expect(cli('measure', d, 'status').code).toBe(0);
    expect(cli('build', d).code).toBe(0);
    expect(existsSync(join(d, 'out', 'house.glb'))).toBe(true);
  });
  test('mcp: the house defaults to the manifest\'s', async () => {
    expect(await housePath(realpathSync(FIXTURE))).toBe(join(realpathSync(FIXTURE), 'house.yaml'));
  });
});
