// O7 (#322): saved dynamic collections. Fictional house; temp copies are written, the fixture never is.
import { describe, expect, test, beforeEach } from 'bun:test';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { collectionsOf, effectiveTargets, findCollection, previewCollection } from '../src/core/collections.ts';
import { runFilter } from '../src/core/spatial-filter.ts';
import { collection } from '../src/cli/collection.ts';

const SRC = resolve(import.meta.dir, 'fixtures/collections/house.yaml');
let file: string;
beforeEach(() => { file = join(mkdtempSync(join(tmpdir(), 'coll-')), 'house.yaml'); copyFileSync(SRC, file); });
const load = () => { const l = loadHouse(readFileSync(file, 'utf8'), { lenient: true }); return { house: l.house, raw: l.document.raw() }; };
const run = async (...a: string[]) => (await collection([file, ...a])).envelope.result as any;

describe('collections', () => {
  test('outdoor lights leave decorations out, unless asked', async () => {
    const { house, raw } = load();
    const ids = (f: any) => runFilter(f, house, raw).rows.map((r) => r.id).sort();
    const f = { kind: ['lamp'], place: 'outside' as const };
    expect(ids(f)).toEqual(['ground:lamp:path-posts', 'ground:lamp:porch-lantern']);   // festoon (kind string) and fairy posts (decoration: true) are out
    expect(ids({ ...f, decorative: true })).toEqual(['ground:lamp:fairy-posts', 'ground:lamp:festoon']);
    expect(ids({ ...f, decorative: undefined, kind: ['lamp'], place: 'inside' })).toEqual(['ground:lamp:hall-lamp', 'ground:lamp:kitchen-spots', 'ground:lamp:living-lamp', 'upper:lamp:bedroom-3-lamp']);
    expect(runFilter(f, house, raw).notes.join(' ')).toContain('2 decorative lights left out');
  });

  test('save "outdoor lights": phrase parsed, members snapshotted, written to the file', async () => {
    const r = await run('save', 'outdoor', 'outdoor lights');
    expect(r.saved.filter).toEqual({ place: 'outside', kind: ['lamp'] });
    expect([...r.saved.members].sort()).toEqual(['ground:lamp:path-posts', 'ground:lamp:porch-lantern']);
    expect(readFileSync(file, 'utf8')).toContain('collections:');
    const c = findCollection(load().raw, 'outdoor');
    expect(c.text).toBe('outdoor lights');
    expect((await run('list')).collections.map((x: any) => x.id)).toEqual(['outdoor']);
    expect((await run('show', 'outdoor')).collection.members.length).toBe(2);
  });

  test('a new lamp is pending and an authorized collection does not grow until confirm; a removed one drops out', async () => {
    await run('save', 'outdoor', 'outdoor lights', '--authorized');
    expect((await run('preview', 'outdoor'))).toMatchObject({ added: [], removed: [], authorized: true });
    // add a lamp
    writeFileSync(file, readFileSync(file, 'utf8').replace("      - {entity: light.festoon,", "      - {entity: light.new, kind: spot, at: [9, -2], name: New spike}\n      - {entity: light.festoon,"));
    let p = await run('preview', 'outdoor');
    expect(p.added.map((a: any) => a.id)).toEqual(['ground:lamp:new-spike']);
    expect(p.added[0].why[0]).toContain('new match');
    expect(p.effective.sort()).toEqual(['ground:lamp:path-posts', 'ground:lamp:porch-lantern']);   // unchanged
    expect(p.notes.join(' ')).toContain('pending, confirm to include: ground:lamp:new-spike');
    const { house, raw } = load();
    expect(effectiveTargets(findCollection(raw, 'outdoor'), house, raw).sort()).toEqual(p.effective.sort());
    // confirm includes it
    await run('confirm', 'outdoor');
    p = await run('preview', 'outdoor');
    expect(p.added).toEqual([]);
    expect(p.effective).toContain('ground:lamp:new-spike');
    // remove the porch lantern: it drops out of the target and is listed as removed
    writeFileSync(file, readFileSync(file, 'utf8').replace(/      - \{entity: light\.porch, kind: lantern.*\n/, ''));
    p = await run('preview', 'outdoor');
    expect(p.removed).toEqual([{ id: 'ground:lamp:porch-lantern', why: ['no longer in the house'] }]);
    expect(p.effective).not.toContain('ground:lamp:porch-lantern');
  });

  test('an unauthorized collection stays dynamic; an unconfirmed authorized one targets nothing', async () => {
    await run('save', 'outdoor', 'outdoor lights');
    writeFileSync(file, readFileSync(file, 'utf8').replace("      - {entity: light.festoon,", "      - {entity: light.new, kind: spot, at: [9, -2], name: New spike}\n      - {entity: light.festoon,"));
    expect((await run('preview', 'outdoor')).effective).toContain('ground:lamp:new-spike');
    const { house, raw } = load();
    const c = { ...findCollection(raw, 'outdoor'), authorized: true, members: undefined };
    expect(previewCollection(c, house, raw).effective).toEqual([]);
    await run('authorize', 'outdoor');
    expect(findCollection(load().raw, 'outdoor').authorized).toBe(true);
    await run('authorize', 'outdoor', '--off');
    expect(findCollection(load().raw, 'outdoor').authorized).toBeUndefined();
  });

  test('bad input: unknown phrase, unknown id, bad collection entries', async () => {
    await expect(run('save', 'x', 'frobnicated lights')).rejects.toThrow('cannot save');
    await expect(run('show', 'nope')).rejects.toThrow('no collection');
    await run('save', 'x', '--filter', '{"kind":["window"]}');
    expect(collectionsOf(load().raw)[0].filter).toEqual({ kind: ['window'] });
    expect(() => collectionsOf({ collections: [{ id: 'a', filter: { bogus: 1 } }] })).toThrow('unknown');
    expect(() => collectionsOf({ collections: [{ id: 'a', filter: {} }, { id: 'a', filter: {} }] })).toThrow('twice');
  });
});
