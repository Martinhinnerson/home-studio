// ha draft changes (#815): what changed in Home Assistant's draft since the last sync, as an edit batch. Against the fake
// Home Assistant only (a fake token, a temporary folder). The batches themselves: test/house-batch.test.ts.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { batchOf, editHouse } from '../src/cli/edit.ts';
import { draftPush, runHaDraft } from '../src/cli/ha-draft.ts';
import { asData } from '../src/core/house-batch.ts';
import { HaTarget } from '../src/io/publish-target.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const HOUSE = `# made up
house: Changes test
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: w1, from: [0, 0], to: [8, 0]}
      - {id: w2, from: [8, 0], to: [8, 5]}
      - {id: w3, from: [8, 5], to: [0, 5], openings: [{id: d1, type: door, offset: 2, width: 0.9, confirmed: [width]}]}
      - {id: w4, from: [0, 5], to: [0, 0]}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 8, 5]]}   # oak
    furniture:
      - {id: sofa, type: sofa, name: Sofa, at: [1, 4]}
      - {id: table, type: table, name: Table, at: [6, 2], size: [1.2, 0.8, 0.75]}
`;
let ha: FakeHa, dir: string, house: string, target: HaTarget;
const dirs: string[] = [];
beforeEach(async () => {
  ha?.stop();
  ha = startFakeHa(FAKE_TOKEN, { studio: true });
  target = new HaTarget({ url: ha.url, token: FAKE_TOKEN });
  dirs.push(dir = mkdtempSync(join(tmpdir(), 'hs-ha-changes-')));
  house = join(dir, 'house.yaml');
  writeFileSync(house, HOUSE);
  await draftPush(house, { target });
});
afterAll(() => { ha.stop(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const haEdit = (a: string, b: string) => { const was = ha.studio.draft.text!; expect(was).toContain(a); ha.studio.draft = { text: was.replace(a, b), revision: ha.studio.draft.revision + 1 }; };
const run = async (...args: string[]) => { const out: string[] = []; const code = await runHaDraft([house, 'changes', ...args], { target, log: (s) => out.push(s), err: (s) => out.push(s) }); return { code, text: out.join('\n') }; };
const all = () => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => [join(e.parentPath, e.name), readFileSync(join(e.parentPath, e.name), 'utf8')]));
const REVISION = async () => (await editHouse({ file: house, batch: async () => [{ op: 'house.set', name: 'x' }] })).revision;

describe('ha draft changes', () => {
  test('a batch that gives Home Assistant\'s house; nothing here or there is changed', async () => {
    haEdit('at: [1, 4]', 'at: [2, 4]');
    haEdit('name: Living room', 'name: Lounge');
    const before = all(), draft = { ...ha.studio.draft }, out = join(dir, 'batch.json'), r = await run('--out', out);
    expect(r.code).toBe(0);
    expect(r.text).toMatch(/Checked: replayed/);
    expect(r.text).toContain('Comments and formatting are not part');
    expect(r.text).toMatch(/--expect REV --preview preview\.png < [\s\S]*--write --expect REV/);
    expect(Object.fromEntries(Object.entries(all()).filter(([f]) => f !== out))).toEqual(before);
    expect(ha.studio.draft).toEqual(draft);
    await editHouse({ file: house, expected: await REVISION(), write: true, batch: async () => batchOf(readFileSync(out, 'utf8')) });
    expect(asData(parse(readFileSync(house, 'utf8')))).toEqual(asData(parse(ha.studio.draft.text!)));
    expect(readFileSync(house, 'utf8')).toContain('# oak');
  });
  test('YAML out is read by edit as well; a file that is there is not written over', async () => {
    haEdit('at: [1, 4]', 'at: [2, 4]');
    const out = join(dir, 'batch.yaml');
    expect((await run('--out', out)).code).toBe(0);
    expect(batchOf(readFileSync(out, 'utf8'))).toEqual([expect.objectContaining({ id: 'sofa', at: [2, 4] })]);
    const again = await run('--out', out);
    expect([again.code, again.text]).toEqual([2, expect.stringContaining('is there already')]);
    expect((await run('--out', join(dir, 'batch.txt'))).code).toBe(2);
  });
  test('not everything has an operation: exit 5, named, and no file; with --partial a file that edit refuses without a yes', async () => {
    haEdit('at: [1, 4]', 'at: [2, 4]');
    haEdit('house: Changes test', 'house: Changes test\nheat: {indoor: 20}');
    const out = join(dir, 'batch.json'), r = await run('--out', out);
    expect(r.code).toBe(5);
    expect(r.text).toContain('top/heat');
    expect(r.text).toContain('No batch was written');
    expect(existsSync(out)).toBe(false);
    expect(JSON.parse((await run('--json')).text)).not.toHaveProperty('batches');
    for (const file of [out, join(dir, 'batch.yaml')]) {
      const p = await run('--out', file, '--partial'), text = readFileSync(file, 'utf8');
      expect([p.code, p.text]).toEqual([5, expect.stringContaining('--partial')]);
      expect(() => batchOf(text)).toThrow(/partial: 1 change is not in it \(top\/heat\)/);
      expect(batchOf(text, true)).toHaveLength(1);
    }
  });
  test('a confirmed measurement is listed with the unlock, which the batch does not hold', async () => {
    haEdit('width: 0.9', 'width: 0.8');
    const out = join(dir, 'batch.json'), r = await run('--out', out);
    expect(r.code).toBe(0);
    expect(r.text).toContain('--unlock d1:width --reconfirm');
    const batch = async () => batchOf(readFileSync(out, 'utf8'));
    await expect(editHouse({ file: house, batch })).rejects.toThrow(/confirmed/);
    await editHouse({ file: house, expected: await REVISION(), batch, unlock: ['d1:width'], reconfirm: true });
  });
  test('nothing changed, or only a comment', async () => {
    expect(await run()).toMatchObject({ code: 0, text: expect.stringContaining('nothing changed') });
    haEdit('# oak', '# ash');
    expect(await run()).toMatchObject({ code: 0, text: expect.stringContaining('only comments') });
  });
  test('a picture that the change names is listed, not fetched', async () => {
    haEdit('height: 2.5', 'height: 2.5\n    underlay: {image: pictures/plan.png, width: 8}');
    const r = await run();
    expect(r.text).toContain('pictures/plan.png');
    expect(existsSync(join(dir, 'pictures'))).toBe(false);
  });
  test('another Home Assistant, no sync before, and no kept text: refused, with what to do', async () => {
    haEdit('at: [1, 4]', 'at: [2, 4]');
    const base = Object.keys(all()).find((f) => f.endsWith('.base.txt'))!, sync = Object.keys(all()).find((f) => /ha-draft\.json$/.test(f))!;
    rmSync(base); rmSync(join(dir, `${'house.yaml'}.history`), { recursive: true, force: true });
    for (const f of Object.keys(all()).filter((f) => f !== house && f !== sync)) rmSync(f);
    expect(await run()).toMatchObject({ code: 2, text: expect.stringMatching(/not kept[\s\S]*pull/) });
    ha.studio.instance = { id: 'f'.repeat(32), name: 'Another home' };
    expect(await run()).toMatchObject({ code: 2, text: expect.stringMatching(/another Home Assistant/) });
    rmSync(sync);
    expect(await run()).toMatchObject({ code: 2, text: expect.stringMatching(/never in step/) });
  });
  test('wrong use', async () => {
    expect((await run('--force')).code).toBe(2);
    expect((await run('--out')).code).toBe(2);
  });
});
