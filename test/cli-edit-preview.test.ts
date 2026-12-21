import { afterEach, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { inspect } from '../src/cli/inspect.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const batch = [{ op: 'move', id: 'cabinet', at: [2.1, 3] }];
let dir: string, file: string, revision: string;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'studio-edit-preview-'));
  file = join(dir, 'house.yaml');
  writeFileSync(file, source);
  revision = (await inspect([file])).revision;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(commands: unknown, ...args: string[]) {
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'edit', file, ...args], { stdin: Buffer.from(JSON.stringify(commands)) });
  return { status: p.exitCode, stderr: p.stderr.toString(), ...JSON.parse(p.stdout.toString()) };
}
const isPng = (f: string) => readFileSync(f).subarray(0, 8).toString('hex') === '89504e470d0a1a0a';

test('plan preview writes one PNG and leaves the file untouched', () => {
  const out = join(dir, 'p.png');
  const before = readFileSync(file), mtime = statSync(file).mtimeMs, names = Bun.spawnSync(['ls', dir]).stdout.toString();
  const r = run(batch, '--expect', revision, '--preview', out);
  expect(r).toMatchObject({ status: 0, stderr: '', dryRun: true, revision, preview: { view: 'plan', floor: 'main', changedIds: ['cabinet'], sourceBytes: before.length } });
  expect(r.preview.bytes).toBe(statSync(out).size);
  expect(r.preview.ms).toBeGreaterThan(0);
  expect(r.preview.width).toBeGreaterThan(r.preview.height);   // two panels side by side
  const [x0, y0, x1, y1] = r.preview.frameMetres, [a, b, c, d] = r.preview.changedBoundsMetres;
  expect(x0).toBeLessThan(a); expect(y0).toBeLessThan(b); expect(x1).toBeGreaterThan(c); expect(y1).toBeGreaterThan(d);
  expect(isPng(out)).toBe(true);
  expect(Buffer.compare(readFileSync(file), before)).toBe(0);
  expect(statSync(file).mtimeMs).toBe(mtime);
  expect(Bun.spawnSync(['ls', dir]).stdout.toString().replace('p.png\n', '')).toBe(names);
});

test('invalid combinations and failing batches write nothing', () => {
  const out = join(dir, 'x.png');
  expect(run(batch, '--write', '--expect', revision, '--preview', out).status).toBe(2);
  expect(run(batch, '--preview', join(dir, 'x.svg')).status).toBe(2);
  expect(run(batch, '--view', '3d').status).toBe(2);
  expect(run(batch, '--preview', out, '--floor', 'nope').status).not.toBe(0);
  expect(run([{ op: 'turn', id: 'missing', deg: 1 }], '--preview', out)).toMatchObject({ status: 2, error: { index: 0 } });
  expect(existsSync(out)).toBe(false);
  expect(readFileSync(file, 'utf8')).toBe(source);
});

test('refuses to overwrite an existing preview', () => {
  const out = join(dir, 'p.png');
  writeFileSync(out, 'keep');
  expect(run(batch, '--preview', out).status).toBe(1);
  expect(readFileSync(out, 'utf8')).toBe('keep');
});
