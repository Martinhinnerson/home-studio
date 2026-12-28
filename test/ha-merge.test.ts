// ha draft merge (#811): the house here and Home Assistant's draft, both changed, combined thing by thing. Against the
// fake Home Assistant only (a fake token, a temporary folder). And the list of changes in words it prints.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changeGroups, changeLine, changeList } from '../src/app/change-list.ts';
import { draftPull, draftPush, draftStatus, runHaDraft } from '../src/cli/ha-draft.ts';
import { draftMerge, type MergeOpts } from '../src/cli/ha-merge.ts';
import { HaTarget } from '../src/io/publish-target.ts';
import { listSnapshots, readObject } from '../src/io/snapshots.ts';
import { FAKE_TOKEN, startFakeHa, type FakeHa } from './ha-fake.ts';

const HOUSE = `# made up
house: Merge test
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - {id: w1, from: [0, 0], to: [8, 0], confirmed: [length]}
      - {id: w2, from: [8, 0], to: [8, 5]}
      - {id: w3, from: [8, 5], to: [0, 5], openings: [{id: d1, type: door, offset: 2, width: 0.9}]}
      - {id: w4, from: [0, 5], to: [0, 0]}
      - {id: w5, from: [5, 0], to: [5, 5]}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 5, 5]], floor: wood_floor}   # oak
      - {key: kitchen, name: Kitchen, rects: [[5, 0, 8, 5]], floor: floor_tiles}
    lamps:
      - {id: ceiling, entity: light.ceiling, kind: ceiling, at: [2.5, 2.5]}
    furniture:
      - {id: sofa, type: sofa, name: Sofa, at: [1, 4]}   # the blue one
      - {id: table, type: table, name: Table, at: [6, 2], size: [1.2, 0.8, 0.75]}
`;
let ha: FakeHa, dir: string, house: string, target: HaTarget;
const dirs: string[] = [];
beforeEach(async () => {
  ha?.stop();
  ha = startFakeHa(FAKE_TOKEN, { studio: true });
  target = new HaTarget({ url: ha.url, token: FAKE_TOKEN });
  dirs.push(dir = mkdtempSync(join(tmpdir(), 'hs-ha-merge-')));
  house = join(dir, 'house.yaml');
  writeFileSync(house, HOUSE);
  await draftPush(house, { target });
});
afterAll(() => { ha.stop(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const local = () => readFileSync(house, 'utf8');
const swap = (s: string, a: string, b: string) => { expect(s).toContain(a); return s.replace(a, b); };
const edit = (a: string, b: string) => writeFileSync(house, swap(local(), a, b));
const haEdit = (a: string, b: string) => { ha.studio.draft = { text: swap(ha.studio.draft.text!, a, b), revision: ha.studio.draft.revision + 1 }; };
const merge = (o: MergeOpts = {}) => draftMerge(house, { target, ...o });
const run = async (...args: string[]) => { const out: string[] = []; const code = await runHaDraft([house, ...args], { target, log: (s) => out.push(s), err: (s) => out.push(s) }); return { code, text: out.join('\n') }; };

describe('ha draft merge', () => {
  test('different things: a dry run first, then both in the house here, comments kept, a version first, not sent', async () => {
    edit('name: Table, at: [6, 2]', 'name: Table, at: [6.5, 2]');
    haEdit('name: Living room', 'name: Lounge');
    haEdit('kind: ceiling, at: [2.5, 2.5]}', 'kind: ceiling, at: [2.5, 2.5]}\n      - {id: spot, name: Spot, entity: light.spot, kind: spots, points: [[6, 1]]}');
    const mine = local(), theirs = ha.studio.draft.text!, versions = listSnapshots(house).length;
    const dry = await run('merge');
    expect(dry.code).toBe(0);
    expect(local()).toBe(mine);
    expect(listSnapshots(house).length).toBe(versions);
    for (const w of ['would combine both; nothing changed yet', 'Renamed Lounge: Name Living room → Lounge · Ground floor', 'Added Spot', 'Moved Table: 0.50 m · Kitchen, Ground floor', '--write']) expect(dry.text).toContain(w);

    const r = await merge({ write: true });
    expect(r.done).toBe('written');
    const text = local();
    for (const w of ['# made up', '# oak', '# the blue one', 'name: Lounge', 'at: [6.5, 2]', 'light.spot', 'id: w5']) expect(text).toContain(w);
    const kept = listSnapshots(house)[0]!;
    expect([kept.id, kept.reason]).toEqual([r.snapshot!, 'before-ha-pull']);
    expect(ha.studio.draft.text).toBe(theirs);                              // sending is a separate step
    expect(ha.studio.active).toBeNull();
    expect((await draftStatus(house, { target })).state).toBe('local-changed');
    expect((await draftPush(house, { target })).done).toBe('saved');
    expect(ha.studio.draft.text).toBe(text);
    expect((await merge()).done).toBe('nothing');
  });

  test('the same thing changed in both: asked with both sides in words, and nothing written until chosen', async () => {
    edit('name: Sofa, at: [1, 4]', 'name: Sofa, at: [1.4, 4]');
    edit('name: Kitchen', 'name: Cook room');
    haEdit('name: Sofa', 'name: Red sofa');
    haEdit('name: Table', 'name: Ash table');
    const mine = local(), q = await run('merge', '--write');
    expect(q.code).toBe(2);
    expect(local()).toBe(mine);
    for (const w of ['ground/furniture/sofa', 'Moved Sofa: 0.40 m · Living room, Ground floor', 'Renamed Red sofa: Name Sofa → Red sofa', '--mine ground/furniture/sofa', '--take theirs']) expect(q.text).toContain(w);
    expect((await merge()).questions.map((x) => x.key)).toEqual(['ground/furniture/sofa']);
    for (const [o, has, not] of [[{ mine: ['ground/furniture/sofa'] }, 'name: Sofa, at: [1.4, 4]', 'Red sofa'], [{ take: 'theirs' }, 'name: Red sofa, at: [1, 4]', '1.4'], [{ take: 'theirs', mine: ['ground/furniture/sofa'] }, 'at: [1.4, 4]', 'Red sofa']] as const) {
      writeFileSync(house, mine);
      await draftPull(house, { target, force: true });                      // the base again: HA's text, then both sides' edits
      writeFileSync(house, mine);
      const base = join(dir, 'house.ha-draft.base.txt'), sync = join(dir, 'house.ha-draft.json');
      writeFileSync(base, HOUSE);
      writeFileSync(sync, JSON.stringify({ ...JSON.parse(readFileSync(sync, 'utf8')), hash: new Bun.CryptoHasher('sha256').update(HOUSE).digest('hex'), revision: 1 }));
      const r = await merge({ ...o as MergeOpts, write: true });
      expect([r.done, r.settled.length]).toEqual(['written', 1]);
      for (const w of [has, 'name: Cook room', 'name: Ash table']) expect(local()).toContain(w);
      expect(local()).not.toContain(not);
    }
    for (const o of [{ mine: ['ground/furniture/table'] }, { mine: ['x'], theirs: ['x'] }]) expect((await merge(o)).done).not.toBe('written');
  });

  test('removed there and changed here is asked; removed there only is taken', async () => {
    edit('name: Sofa, at: [1, 4]', 'name: Sofa, at: [1.4, 4]');
    haEdit('      - {id: sofa, type: sofa, name: Sofa, at: [1, 4]}   # the blue one\n', '');
    haEdit('      - {id: table, type: table, name: Table, at: [6, 2], size: [1.2, 0.8, 0.75]}\n', '      - {id: chair, type: chair, name: Chair, at: [7, 4]}\n');
    const r = await merge();
    expect(r.questions).toEqual([{ key: 'ground/furniture/sofa', mine: ['Moved Sofa: 0.40 m · Living room, Ground floor'], theirs: ['Removed Sofa · Living room, Ground floor'] }]);
    const s = await merge({ take: 'mine' });
    expect(s.incoming!.changes.map((c) => c.words).sort()).toEqual(['Added Chair', 'Removed Table']);
  });

  test('a confirmed measurement is never changed without a word: refused until --unlock', async () => {
    haEdit('to: [8, 0], confirmed: [length]', 'to: [8.2, 0]');
    haEdit('from: [8, 0], to: [8, 5]', 'from: [8.2, 0], to: [8, 5]');
    edit('name: Kitchen', 'name: Cook room');
    const mine = local(), r = await merge({ write: true });
    expect([r.done, r.locked, local() === mine]).toEqual(['refused', ['w1:length'], true]);
    expect(r.refused).toContain('8.00 m → 8.20 m');
    const q = await run('merge', '--unlock', 'w1:length', '--write');
    expect(q.code).toBe(0);
    expect(local()).toContain('to: [8.2, 0]');
    expect(local()).not.toContain('confirmed');
    expect(local()).toContain('name: Cook room');
  });
  test('measured anew in Home Assistant: with --unlock the new value stays confirmed; and what is confirmed there holds here', async () => {
    haEdit('to: [8, 0], confirmed', 'to: [8.2, 0], confirmed');
    edit('name: Kitchen', 'name: Cook room');
    expect((await merge()).locked).toEqual(['w1:length']);
    expect((await merge({ unlock: ['w1:length'], write: true })).done).toBe('written');
    expect(local()).toContain('to: [8.2, 0], confirmed: [length]');
    await draftPush(house, { target });
    haEdit('{id: w2, ', '{id: w2, confirmed: [height], ');                  // its height comes from the floor, changed here
    edit('height: 2.5', 'height: 2.6');
    expect((await merge()).locked).toEqual(['w2:height']);
  });
  test('a pull that changes a confirmed measurement says which', async () => {
    haEdit('to: [8, 0], confirmed: [length]', 'to: [8.2, 0]');
    expect((await draftPull(house, { target, dryRun: true })).warnings.join()).toContain('w1 length 8.00 m → 8.20 m');
  });

  test('without the text of the last sync nothing is guessed; a version in History with that text is as good', async () => {
    edit('name: Kitchen', 'name: Cook room');
    haEdit('name: Sofa', 'name: Red sofa');
    const base = join(dir, 'house.ha-draft.base.txt'), mine = local();
    for (const damage of [() => writeFileSync(base, HOUSE.replace('Table', 'Desk')), () => rmSync(base)]) {
      damage();
      const r = await run('merge', '--write', '--take', 'mine');
      expect([r.code, local() === mine]).toEqual([2, true]);
      expect(r.text).toContain('text of the last sync is not kept');
      expect((await draftStatus(house, { target })).canCombine).toBe(false);
    }
    writeFileSync(house, HOUSE);
    await draftPull(house, { target, force: true });                        // keeps HOUSE as a version, and the new base
    const v = listSnapshots(house)[0]!, manifest = JSON.parse(readFileSync(join(dir, 'house.history', `${v.id}.json`), 'utf8'));
    expect(readObject(house, manifest.house).toString()).toBe(HOUSE);
    const sync = join(dir, 'house.ha-draft.json');
    writeFileSync(sync, JSON.stringify({ ...JSON.parse(readFileSync(sync, 'utf8')), hash: manifest.house }));
    writeFileSync(house, mine);
    rmSync(base);
    expect((await merge({ write: true })).done).toBe('written');
    for (const w of ['Cook room', 'Red sofa']) expect(local()).toContain(w);
  });

  test('only one side changed, never synced, another instance, nothing there', async () => {
    edit('name: Kitchen', 'name: Cook room');
    expect(await merge()).toMatchObject({ done: 'nothing', next: 'push' });
    writeFileSync(house, HOUSE);
    haEdit('name: Sofa', 'name: Red sofa');
    expect(await merge()).toMatchObject({ done: 'nothing', next: 'pull' });
    edit('name: Kitchen', 'name: Cook room');
    const two = startFakeHa(FAKE_TOKEN, { studio: true });
    try {
      two.studio.draft = { text: ha.studio.draft.text, revision: 9 };
      const other = await draftMerge(house, { target: new HaTarget({ url: two.url, token: FAKE_TOKEN }) });
      expect([other.done, other.refused!.includes(ha.url)]).toEqual(['refused', true]);
    } finally { two.stop(); }
    ha.studio.draft = { text: 'floors: [oh', revision: 5 };
    expect((await merge({ take: 'mine', write: true })).refused).toContain('cannot be combined');
    ha.studio.draft = { text: null, revision: 0 };
    expect((await merge()).done).toBe('refused');
  });

  test('changed between reading and writing or sending: refused, nothing replaced', async () => {
    edit('name: Kitchen', 'name: Cook room');
    haEdit('name: Sofa', 'name: Red sofa');
    const s = await merge(), shown = { localHash: s.localHash, haRevision: s.haRevision };
    haEdit('name: Table', 'name: Desk');
    await expect(merge({ write: true, expect: shown })).rejects.toThrow('changed since it was shown');
    ha.studio.draft.revision = shown.haRevision;
    edit('house: Merge test', 'house: Other');
    for (const f of [() => merge({ write: true, expect: shown }), () => draftPush(house, { target, force: true, expect: shown }), () => draftPull(house, { target, force: true, expect: shown })]) await expect(f()).rejects.toThrow('the house here changed');
    // saved in Home Assistant after this push read the draft: it answers "stale", and its draft stays
    const real = target.draft.bind(target);
    target.draft = async () => { const d = await real(); haEdit('name: Desk', 'name: Bench'); return d; };
    const r = await draftPush(house, { target, force: true });
    expect([r.done, ha.studio.draft.text!.includes('Bench')]).toEqual(['refused', true]);
    // the house here saved while the merge was made
    target.draft = async () => { const d = await real(); edit('house: Other', 'house: Late'); return d; };
    await expect(merge({ write: true })).rejects.toThrow('source changed');
    expect(local()).toContain('house: Late');
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.endsWith('.lock'))).toEqual([]);
  });

  test('an instance that does not answer, and bad options', async () => {
    edit('name: Kitchen', 'name: Cook room');
    const mine = local();
    for (const url of ['http://127.0.0.1:1']) {
      const code = await runHaDraft([house, 'merge', '--write'], { target: new HaTarget({ url, token: FAKE_TOKEN }), log: () => {}, err: () => {} });
      expect([code, local() === mine]).toEqual([1, true]);
    }
    for (const a of [['--take', 'both'], ['--take'], ['--force'], ['--write', '--dry-run'], ['more']]) expect((await run('merge', ...a)).code).toBe(2);
    expect(local()).toBe(mine);
  });
});

describe('changes in words', () => {
  const lines = (a: string, b: string) => changeList(a, b).changes.map(changeLine);
  test('each kind of change, with units, the room and the floor', () => {
    const one = (a: string, b: string) => lines(HOUSE, swap(HOUSE, a, b));
    expect(one('name: Sofa, at: [1, 4]', 'name: Bed, at: [1.4, 4]')).toEqual(['Changed Bed: moved 0.40 m, Name Sofa → Bed · Living room, Ground floor']);
    expect(one('width: 0.9', 'width: 1.0')).toEqual(['Resized Door: Width 0.90 m → 1.00 m · Kitchen, Ground floor']);
    expect(one('offset: 2,', 'offset: 5,')).toEqual(['Moved Door: 3.00 m · Living room, Ground floor']);
    expect(one('from: [5, 0], to: [5, 5]', 'from: [5, 0], to: [5, 4]')).toEqual(['Resized Wall: Length 5.00 m → 4.00 m · Living room / Kitchen, Ground floor'].map((s) => expect.stringMatching(new RegExp(s.replace('Living room / Kitchen', '(Living room / Kitchen|Kitchen / Living room)')))));
    expect(one('rects: [[5, 0, 8, 5]]', 'rects: [[5, 0, 8, 4]]')[0]).toContain('Area 15.00 m² → 12.00 m²');
    expect(one('size: [1.2, 0.8, 0.75]', 'size: [1.4, 0.8, 0.75]')).toEqual(['Resized Table: Size 1.20 m × 0.80 m × 0.75 m → 1.40 m × 0.80 m × 0.75 m · Kitchen, Ground floor']);
    expect(one('entity: light.ceiling', 'entity: light.new')[0]).toContain('Entity light.ceiling → light.new');
    expect(one('height: 2.5', 'height: 2.6')).toEqual(['Settings of the floor “Ground floor”: Height 2.50 m → 2.60 m']);
    expect(one('house: Merge test', 'house: Else')).toEqual(['The name of the house']);
    expect(one('floor: wood_floor', 'floor: tiles')).toEqual(['Changed the material of Living room: Floor finish wood_floor → tiles · Ground floor']);
    expect(one('confirmed: [length]', 'guessed: [length]')[0]).toContain('Which measurements are confirmed');
  });
  test('an id is no change; groups hold only what there is', () => {
    const was = HOUSE.replace('{id: sofa, ', '{');
    expect(changeList(was, HOUSE)).toEqual({ changes: [], ids: 1 });
    expect(changeGroups(changeList(HOUSE, HOUSE.replace('name: Sofa', 'name: Bed')))).toEqual([{ title: 'Changed', op: 'changed', lines: ['Renamed Bed: Name Sofa → Bed · Living room, Ground floor'] }]);
  });
});
