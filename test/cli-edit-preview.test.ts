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

test('explicit Site frames the old and new outlines of a ramp and keeps the edit on disk unchanged', () => {
  const commands = [{ op: 'ramp.add', name: 'Path ramp', points: [[-6, -2], [-3, -2]], levels: [0, -0.5], width: 2 }];
  const add = run(commands, '--write', '--expect', revision);
  expect(add.status).toBe(0);
  const before = readFileSync(file, 'utf8');
  const out = join(dir, 'site.png');
  const r = run([{ op: 'ramp.set', ramp: 'Path ramp', points: [[-6, -5], [-3, -5]] }],
    '--expect', add.revision, '--preview', out, '--floor', 'site');
  expect(r).toMatchObject({ status: 0, dryRun: true, preview: { floor: 'site', changedBoundsMetres: [-6, -6.2, -3, -0.8] } });
  expect(isPng(out)).toBe(true);
  expect(readFileSync(file, 'utf8')).toBe(before);
});

test('terrain-only edits default to Site while mixed edits retain their floor unless explicitly switched', () => {
  const terrain = { op: 'terrain.point.add', name: 'New spot', at: [1, 1], h: 1.2 };
  const only = run([terrain], '--preview', join(dir, 'terrain.png'));
  expect(only).toMatchObject({ status: 0, preview: { floor: 'site', changedBoundsMetres: [1, 1, 1, 1] } });
  const explicit = run([...batch, terrain], '--preview', join(dir, 'mixed-site.png'), '--floor', 'site');
  expect(explicit).toMatchObject({ status: 0, preview: { floor: 'site', changedIds: expect.arrayContaining(['cabinet', 'site:terrain:new-spot']) } });
  const mixed = run([...batch, terrain], '--preview', join(dir, 'mixed-floor.png'));
  expect(mixed).toMatchObject({ status: 0, preview: { floor: 'main' } });
  expect(mixed.preview.notes).toContain('use --floor site to preview Site changes');
  const invalid = run([terrain], '--view', '3d', '--floor', 'site', '--preview', join(dir, 'site-3d.png'));
  expect(invalid).toMatchObject({ status: 1, error: { message: 'Use --view plan with --floor site' } });
});

test('Site previews show changes to garden features and terrain elevations', () => {
  const commands = [
    { op: 'feature.add', type: 'path', name: 'Garden path', points: [[-6, -2], [-3, -2]], width: 1 },
    { op: 'terrain.point.add', name: 'Knoll', at: [-4, -2], h: 1.2 },
  ];
  const add = run(commands, '--write', '--expect', revision);
  expect(add.status).toBe(0);
  const changes = [
    { op: 'feature.set', feature: 'Garden path', width: 1.5 },
    { op: 'terrain.point.set', point: 'Knoll', h: 1.5 },
  ];
  const out = join(dir, 'site-changes.png');
  const r = run(changes, '--expect', add.revision, '--preview', out);
  expect(r).toMatchObject({ status: 0, preview: { floor: 'site', changedBoundsMetres: [-6.75, -2.75, -2.25, -1.25] } });
  expect(isPng(out)).toBe(true);
});
