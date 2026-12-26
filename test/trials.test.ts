import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adoptAlt } from '../src/cli/alt.ts';
import { adoptTrial, compareTrialSet, discardTrials, listTrialSets, parseLayouts, proposeTrial, runTrial, runTrials } from '../src/cli/trial.ts';
import { changeKind, isStructural } from '../src/core/trials.ts';

const HOUSE = `house: T
floors:
  - id: main
    z: 0
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0], openings: [{id: d1, type: door, offset: 1.0, width: 0.9}]}
      - {id: w-e, from: [6, 0], to: [6, 4]}
      - {id: w-n, from: [6, 4], to: [0, 4]}
      - {id: w-w, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: cabinet, type: box, name: Cabinet, at: [4, 2], size: [1, 0.6, 0.8]} # keep
      - {id: closet1, type: closet, name: Closet, at: [4.5, 3.5], size: [1, 0.6, 2]}
`;
const digest = (s: string | Buffer) => createHash('sha256').update(s).digest('base64url');
function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'trials-'));
  const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
  return { dir, house, rev: digest(HOUSE) };
}
// three layouts: more storage, a cabinet in the door's way and on the closet, and a moved wall
const LAYOUTS = parseLayouts({
  storage: [{ op: 'item.add', floor: 'main', type: 'wardrobe', id: 'wardrobe1', at: [0.6, 3.5], size: [1, 0.6, 2], name: 'Wardrobe' }],
  crowded: [{ op: 'move', id: 'cabinet', at: [1.45, 0.5] }, { op: 'item.add', floor: 'main', type: 'bookcase', id: 'shelf1', at: [4.5, 3.5], size: [1, 0.4, 1.8], name: 'Shelf' }],
  wider: [{ op: 'wall.move', wall: 'w-e', by: [1, 0] }, { op: 'room.reshape', room: 'studio', rects: [[0, 0, 7, 4]] }],
});
const row = (r: any, name: string) => r.comparison.rows.find((x: any) => x.name === name);

describe('design trials (P3)', () => {
  test('three layouts from one revision are compared on clearance, collisions, storage and structure; the house is untouched', async () => {
    const { house, rev } = tmp();
    const mtime = statSync(house).mtimeMs;
    const r = await runTrials(house, 'kitchen', rev, LAYOUTS);
    expect(readFileSync(house, 'utf8')).toBe(HOUSE);
    expect(statSync(house).mtimeMs).toBe(mtime);
    expect(r.house).toEqual({ revision: rev, untouched: true });
    expect(r.stale).toBe(false);
    expect(r.comparison.base).toBe(rev);
    expect(r.comparison.rows.map((x) => x.name)).toEqual(['base', 'crowded', 'storage', 'wider']);
    const base = row(r, 'base'), storage = row(r, 'storage'), crowded = row(r, 'crowded'), wider = row(r, 'wider');
    expect(storage.storage.volume).toBeGreaterThan(base.storage.volume);
    expect(storage.storage.items).toBe(base.storage.items + 1);
    expect(storage.structural.count).toBe(0);
    expect(storage.collisions.new).toEqual([]);
    expect(crowded.clearance.new.some((x: string) => x.includes('cabinet'))).toBe(true);
    expect(crowded.collisions.new.some((x: string) => x.includes('closet1') && x.includes('shelf1'))).toBe(true);
    expect(wider.structural.keys).toContain('change main/walls/w-e');
    expect(wider.area).toBe(26.694);          // inside the 0.12 m walls (#712): 6.88 x 3.88
    expect(r.comparison.best.structural).toEqual(['crowded', 'storage']);
    expect(r.comparison.best.storage).toEqual(['storage']);   // the wardrobe (1.2 m3) outweighs the bookcase (0.72 m3)
    expect(r.comparison.best.clearance).not.toContain('crowded');
    expect((await compareTrialSet(house, 'kitchen')).comparison).toEqual(r.comparison);
    expect((await listTrialSets(house)).sets).toEqual([expect.objectContaining({ set: 'kitchen', base: rev, stale: false, layouts: ['crowded', 'storage', 'wider'] })]);
  });

  test('layouts are isolated: one never sees another', async () => {
    const { house, rev } = tmp();
    await runTrials(house, 's', rev, LAYOUTS);
    const c = await compareTrialSet(house, 's');
    expect(row(c, 'wider').storage).toEqual(row(c, 'base').storage);
    expect(row(c, 'storage').area).toBe(22.814);   // 5.88 x 3.88
    expect(row(c, 'wider').layoutChanges).toBe(1);   // the room only, no item from another layout
  });

  test('a stale revision is refused when running and when adopting; nothing is written', async () => {
    const { house, rev, dir } = tmp();
    await expect(runTrials(house, 's', 'nope', LAYOUTS)).rejects.toThrow(/current revision/);
    expect(readdirSync(dir)).toEqual(['house.yaml']);
    await runTrials(house, 's', rev, LAYOUTS);
    const edited = HOUSE.replace('Closet', 'Linen closet');   // an edit that does not conflict: alt adopt would rebase it
    writeFileSync(house, edited);
    expect((await listTrialSets(house)).sets[0].stale).toBe(true);
    await expect(adoptTrial(house, 's', 'storage')).rejects.toThrow(/nothing was written/);
    await expect(adoptAlt(house, 's.storage')).rejects.toThrow(/nothing was written/);
    await expect(proposeTrial(house, 's', 'storage')).rejects.toThrow(/source changed/);
    expect(readFileSync(house, 'utf8')).toBe(edited);
    expect((await compareTrialSet(house, 's')).stale).toBe(true);
  });

  test('adopting one layout writes it; its siblings are stale after that', async () => {
    const { house, rev } = tmp();
    await runTrials(house, 's', rev, LAYOUTS);
    const r = await adoptTrial(house, 's', 'wider');
    expect(r.written).toBe(true);
    const text = readFileSync(house, 'utf8');
    expect(text).toContain('# keep'); expect(text).toContain('[7, 0]');
    await expect(adoptTrial(house, 's', 'storage')).rejects.toThrow(/stale|nothing was written/);
    expect(readFileSync(house, 'utf8')).toBe(text);
    expect((await listTrialSets(house)).sets.find((s) => s.set === 's')!.adopted).toBe('wider');
  });

  test('a layout becomes a D4 proposal bound to the trial revision', async () => {
    const { house, rev } = tmp();
    await runTrials(house, 's', rev, LAYOUTS);
    const p = await proposeTrial(house, 's', 'storage');
    expect(p.revision).toBe(rev);
    expect(p.groups[0].ops).toBe(1);
    expect(readFileSync(house, 'utf8')).toBe(HOUSE);
  });

  test('discarding removes the trials and proves the house bytes unchanged', async () => {
    const { house, rev, dir } = tmp();
    await runTrials(house, 's', rev, LAYOUTS);
    const one = await discardTrials(house, 's', 'crowded');
    expect(one.removed).toEqual(['crowded']);
    const all = await discardTrials(house, 's');
    expect(all.removed).toEqual(['storage', 'wider']);
    expect(all.house).toEqual({ before: rev, after: rev, untouched: true, atBase: true });
    expect(readFileSync(house, 'utf8')).toBe(HOUSE);
    expect(readdirSync(join(dir, 'house.alts'))).toEqual([]);
    await expect(discardTrials(house, 's')).rejects.toThrow(/no trial set/);
  });

  test('input is checked before anything is stored', async () => {
    const { house, rev, dir } = tmp();
    await expect(runTrials(house, 's', rev, LAYOUTS.slice(0, 1))).rejects.toThrow(/2 to 12 layouts/);
    await expect(runTrials(house, 's', rev, [...LAYOUTS.slice(0, 2), { name: 'bad', ops: [{ op: 'move', id: 'nothing', at: [1, 1] }] }])).rejects.toThrow(/layout bad/);
    await expect(runTrials(house, 'a.b', rev, LAYOUTS)).rejects.toThrow(/not a trial set name/);
    expect(readdirSync(dir)).toEqual(['house.yaml']);
    await runTrials(house, 's', rev, LAYOUTS);
    await expect(runTrials(house, 's', rev, LAYOUTS)).rejects.toThrow(/exists/);
    expect(() => parseLayouts([{ name: 'x' }])).toThrow(/ops or text/);
  });

  test('CLI: exit codes and JSON', async () => {
    const { house, rev, dir } = tmp();
    writeFileSync(join(dir, 'layouts.json'), JSON.stringify(Object.fromEntries(LAYOUTS.map((l) => [l.name, l.ops]))));
    const logs: string[] = [], log = console.log, err = console.error;
    console.log = (s: string) => logs.push(s); console.error = (s: string) => logs.push(s);
    try {
      expect(await runTrial(['run', house, 's', '--from', rev, '--layouts', join(dir, 'layouts.json')])).toBe(0);
      expect(logs.join('\n')).toMatch(/clearance blocked/);
      expect(await runTrial(['compare', house, 's', '--json'])).toBe(0);
      expect(JSON.parse(logs.at(-1)!).house.untouched).toBe(true);
      writeFileSync(house, HOUSE + '# edited\n');
      expect(await runTrial(['adopt', house, 's', 'storage', '--json'])).toBe(3);
      expect(JSON.parse(logs.at(-1)!).error.code).toBe('stale');
      expect(await runTrial(['compare', house, 'nope'])).toBe(4);
      expect(await runTrial(['discard', house, 's'])).toBe(0);
      expect(logs.at(-1)).toMatch(/house untouched/);
    } finally { console.log = log; console.error = err; }
  });

  test('structural changes are walls, openings, floor settings and the like', () => {
    expect(isStructural('main/walls/w-e')).toBe(true);
    expect(isStructural('main/walls/w-s/o/d1')).toBe(true);
    expect(changeKind('main/walls/w-s/o/d1')).toBe('openings');
    expect(isStructural('main/floor')).toBe(true);
    expect(isStructural('main/furniture/cabinet')).toBe(false);
    expect(isStructural('main/rooms/studio')).toBe(false);
    expect(isStructural('top/roofs')).toBe(true);
    expect(isStructural('top/house')).toBe(false);
  });
});
