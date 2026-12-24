import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject } from '../src/io/project.ts';
import { autoSnapshot, createSnapshot, diffSnapshot, listSnapshots, pruneSnapshots, restoreSnapshot } from '../src/io/snapshots.ts';
import { pruneSelect, snapshotId, throttled, emptyIndex } from '../src/core/snapshots.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'snap-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const HOUSE = `name: Test
floors:
  - id: f1
    walls:
      - { id: w1, from: [0, 0], to: [4, 0] }
    items:
      - { id: c1, type: chair, model: assets/models/c.glb, at: [1, 1] }
`;
async function project() {
  const p = await createProject(join(dir, 'Villa.hstudio'), { name: 'Villa', houseText: HOUSE, assets: new Map([['models/c.glb', new Uint8Array([1, 2, 3])]]) });
  mkdirSync(p.paths.alts, { recursive: true });
  writeFileSync(join(p.paths.alts, 'a.yaml'), 'name: a\n');
  return p;
}

describe('snapshots', () => {
  test('create, list, diff, restore as a copy, current house untouched', async () => {
    const p = await project();
    const e = createSnapshot(p.housePath, { name: 'before kitchen' });
    expect(e.named).toBe(true);
    expect(e.assets).toBe(1); expect(e.alts).toBe(1);
    expect(listSnapshots(p.housePath).map((s) => s.id)).toEqual([e.id]);
    const before = readFileSync(p.housePath, 'utf8');
    writeFileSync(p.housePath, before.replace('[4, 0]', '[6, 0]'));
    const changed = readFileSync(p.housePath, 'utf8');
    const d = diffSnapshot(p.housePath, 'before kitchen');
    expect(d.diff.changed).toBe(1);
    const r = restoreSnapshot(p.housePath, e.id, { now: new Date('2026-12-24T10:00:00Z') });
    expect(r.folder.endsWith('Villa (restored 2026-12-24).hstudio')).toBe(true);
    expect(readFileSync(join(r.folder, 'house.yaml'), 'utf8')).toBe(before);
    expect(readFileSync(join(r.folder, 'assets/models/c.glb'))).toEqual(Buffer.from([1, 2, 3]));
    expect(existsSync(join(r.folder, 'alts/a.yaml'))).toBe(true);
    expect(readFileSync(p.housePath, 'utf8')).toBe(changed);   // never overwritten
    expect(() => restoreSnapshot(p.housePath, e.id, { to: r.folder })).toThrow(/not empty/);
    expect(() => restoreSnapshot(p.housePath, e.id, { to: join(p.root, 'sub') })).toThrow(/inside the current project/);
    expect(readdirSync(dir).filter((n) => n.includes('.restore-'))).toEqual([]);
  });

  test('unchanged assets are stored once', async () => {
    const p = await project();
    createSnapshot(p.housePath, { name: 'one', now: new Date('2026-12-24T09:00:00Z') });
    createSnapshot(p.housePath, { name: 'two', now: new Date('2026-12-24T09:01:00Z') });
    expect(readdirSync(join(p.paths.history, 'objects')).length).toBe(3);   // house, alt, asset
  });

  test('a loose house keeps snapshots beside it and restores to a project folder', () => {
    const house = join(dir, 'my.yaml');
    writeFileSync(house, HOUSE.replace('assets/models/', 'models/'));
    mkdirSync(join(dir, 'models')); writeFileSync(join(dir, 'models/c.glb'), 'glb');
    const e = createSnapshot(house, { reason: 'before-import' });
    expect(existsSync(join(dir, 'my.history', 'index.json'))).toBe(true);
    const r = restoreSnapshot(house, e.id, { to: join(dir, 'out.hstudio') });
    expect(readFileSync(join(r.folder, 'assets/models/c.glb'), 'utf8')).toBe('glb');
    expect(readFileSync(join(r.folder, 'house.yaml'), 'utf8')).toContain('assets/models/c.glb');
  });

  test('auto snapshots are throttled; a damaged snapshot fails before writing', async () => {
    const p = await project(), t = new Date('2026-12-24T09:00:00Z');
    expect(autoSnapshot(p.housePath, 'before-agent', { now: t }).entry).toBeTruthy();
    expect(autoSnapshot(p.housePath, 'before-agent', { now: new Date(t.getTime() + 60_000) }).skipped).toBe('recent');
    expect(autoSnapshot(p.housePath, 'before-agent', { now: new Date(t.getTime() + 11 * 60_000) }).entry).toBeTruthy();
    const [s] = listSnapshots(p.housePath);
    for (const f of readdirSync(join(p.paths.history, 'objects'))) writeFileSync(join(p.paths.history, 'objects', f), 'bad');
    const to = join(dir, 'x.hstudio');
    expect(() => restoreSnapshot(p.housePath, s.id, { to })).toThrow(/damaged/);
    expect(existsSync(to)).toBe(false);
  });

  test('prune keeps the newest N and every named one', async () => {
    const p = await project();
    createSnapshot(p.housePath, { name: 'keep me', now: new Date('2026-12-24T08:00:00Z') });
    for (let i = 1; i <= 3; i++) createSnapshot(p.housePath, { reason: 'before-agent', now: new Date(`2026-12-24T09:0${i}:00Z`) });
    const r = pruneSnapshots(p.housePath, 1);
    expect(r.removed.length).toBe(2);
    expect(listSnapshots(p.housePath).map((s) => s.name).sort()).toEqual(['before-agent', 'keep me']);
  });

  test('pure helpers', () => {
    expect(snapshotId('2026-12-24T09:30:00.123Z', 'manual', ['2026-12-24T09-30-00Z-manual'])).toBe('2026-12-24T09-30-00Z-manual-2');
    expect(pruneSelect(emptyIndex(), 3)).toEqual([]);
    expect(throttled(emptyIndex(), 'manual', new Date(), 10)).toBe(false);
  });
});
