import { describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { adoptAlt, compareCli, createAlt, listAlts, loadAlt, planAdopt } from '../src/cli/alt.ts';

const HOUSE = `house: T
floors:
  - id: main
    z: 0
    walls:
      - {id: w-s, from: [0, 0], to: [6, 0]}
      - {id: w-e, from: [6, 0], to: [6, 4]}
      - {id: w-n, from: [6, 4], to: [0, 4]}
      - {id: w-w, from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: cabinet, type: box, name: Cabinet, at: [3, 2], size: [1, 0.6, 0.8]} # keep
      - {id: closet1, type: closet, name: Closet, at: [1, 1], size: [1, 0.6, 2]}
`;
function tmp() {
  const dir = mkdtempSync(join(tmpdir(), 'alts-'));
  const house = join(dir, 'house.yaml'); writeFileSync(house, HOUSE);
  return { dir, house };
}
const shift = (dx: number) => [{ op: 'wall.move', wall: 'w-e', by: [dx, 0] }, { op: 'room.reshape', room: 'studio', rects: [[0, 0, 6 + dx, 4]] }];
const row = (c: any, m: string) => c.comparison.rows.find((r: any) => r.metric === m);

describe('design alternatives', () => {
  test('two alternatives differing in a wall position give area deltas', async () => {
    const { house } = tmp();
    await createAlt(house, 'wide', { ops: shift(2) });
    await createAlt(house, 'narrow', { ops: shift(-1) });
    const c = await compareCli(house, ['wide', 'narrow']);
    // inside the 0.12 m walls (#712): 5.88, 7.88 and 4.88 m by 3.88 m
    expect(row(c, 'area m2').values).toEqual([22.814, 30.574, 18.934]);
    expect(row(c, 'area m2').deltas).toEqual([null, 7.76, -3.88]);
    expect(row(c, 'storage volume m3').values[0]).toBe(1.2);
    expect(c.comparison.rooms[0].deltas).toEqual([null, 7.76, -3.88]);
    const costed = await compareCli(house, ['wide'], undefined);
    expect(costed.metrics.base.cost).toBeUndefined();
    expect((await listAlts(house)).alternatives.map((a) => a.name)).toEqual(['narrow', 'wide']);
  });

  test('adopt with unchanged base writes and keeps the original', async () => {
    const { house } = tmp();
    await createAlt(house, 'wide', { ops: shift(2) });
    const r = await adoptAlt(house, 'wide');
    expect(r.mode).toBe('direct'); expect(r.written).toBe(true);
    expect(readFileSync(house, 'utf8')).toContain('8');
    expect(readFileSync(house, 'utf8')).toContain('# keep');
    expect(r.original).toMatch(/^original-\d{4}-\d{2}-\d{2}/);
    const back = await compareCli(house, [r.original!]);
    expect(row(back, 'area m2').values).toEqual([30.574, 22.814]);
    const undo = await adoptAlt(house, r.original!);
    expect(undo.written).toBe(true);
    expect(readFileSync(house, 'utf8')).toBe(HOUSE);
  });

  test('a conflicting base edit is reported and nothing is written', async () => {
    const { house } = tmp();
    await createAlt(house, 'wide', { ops: shift(2) });
    const edited = HOUSE.replace('[[0, 0, 6, 4]]', '[[0, 0, 7, 4]]');
    writeFileSync(house, edited);
    const r = await adoptAlt(house, 'wide');
    expect(r.mode).toBe('conflict'); expect(r.written).toBe(false);
    expect(r.conflicts.map((c) => c.key)).toEqual(['main/rooms/studio']);
    expect(readFileSync(house, 'utf8')).toBe(edited);
    expect(readdirSync(join(house, '..', 'house.alts'))).toEqual(['wide.yaml']);
  });

  test('a non-conflicting base edit rebases', async () => {
    const { house } = tmp();
    await createAlt(house, 'wide', { ops: shift(2) });
    const edited = HOUSE.replace('at: [3, 2]', 'at: [3, 3]');
    writeFileSync(house, edited);
    expect((await planAdopt(house, 'wide')).merge.mode).toBe('rebased');
    const r = await adoptAlt(house, 'wide');
    expect(r.mode).toBe('rebased'); expect(r.written).toBe(true);
    const text = readFileSync(house, 'utf8');
    expect(text).toContain('at: [3, 3]'); expect(text).toContain('# keep');
    expect(text).toContain('8');
    expect(existsSync(join(house, '..', 'house.alts', r.original + '.yaml'))).toBe(true);
  });

  test('stale --from is refused; costs add up', async () => {
    const { house, dir } = tmp();
    await expect(createAlt(house, 'x', { from: 'nope' })).rejects.toThrow(/current revision/);
    writeFileSync(join(dir, 'costs.yaml'), 'floor_m2: 100\nwall_m: 10\nopening: 50\ncurrency: SEK\n');
    const c = await compareCli(house, [], join(dir, 'costs.yaml'));
    expect(c.metrics.base.cost!.total).toBe(22.814 * 100 + 20 * 10);
  });

  const BARE = `house: T
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], openings: [{type: door, offset: 1, width: 0.9}]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
    furniture:
      - {type: sofa, name: Sofa, at: [3, 2]}
      - {type: closet, name: Closet, at: [1, 1]}
`;
  const bare = () => { const dir = mkdtempSync(join(tmpdir(), 'alts-')), house = join(dir, 'house.yaml'); writeFileSync(house, BARE); return { dir, house }; };
  const widerText = BARE.replace('from: [6, 0], to: [6, 4]', 'from: [8, 0], to: [8, 4]').replace('from: [6, 4], to: [0, 4]', 'from: [8, 4], to: [0, 4]').replace('[[0, 0, 6, 4]]', '[[0, 0, 8, 4]]');

  test('create stamps ids on walls, openings and items (house and alternative) so a delete-then-adopt merges', async () => {
    const { house, dir } = bare(), changed = join(dir, 'changed.yaml');
    writeFileSync(changed, widerText);
    const r = await createAlt(house, 'wider', { text: readFileSync(changed, 'utf8') });
    expect(r.stampedIds).toBe(true);
    const h = parse(readFileSync(house, 'utf8'));
    expect(h.floors[0].walls.every((w: any) => /^w-/.test(w.id))).toBe(true);
    expect(h.floors[0].walls[0].openings[0].id).toMatch(/^o-/);
    expect(h.floors[0].furniture.every((f: any) => typeof f.id === 'string')).toBe(true);
    const a = parse((await loadAlt(house, 'wider')).text!);
    expect(a.floors[0].walls.map((w: any) => w.id)).toEqual(h.floors[0].walls.map((w: any) => w.id));
    expect(a.floors[0].walls[0].openings[0].id).toBe(h.floors[0].walls[0].openings[0].id);
    // delete the first wall in the house since: positions shift, ids do not
    h.floors[0].walls.splice(0, 1);
    const { stringify } = await import('yaml');
    writeFileSync(house, stringify(h, { lineWidth: 0 }));
    const p = await planAdopt(house, 'wider');
    expect(p.merge.mode).toBe('rebased');
    const done = await adoptAlt(house, 'wider');
    expect(done.written).toBe(true);
    const after = parse(readFileSync(house, 'utf8'));
    expect(after.floors[0].walls.length).toBe(3);                  // the deleted wall stays deleted
    expect(JSON.stringify(after.floors[0].rooms[0].rects)).toBe('[[0,0,8,4]]');
  });

  test('--only adopts the named elements (with the wall of an opening) and keeps the rest', async () => {
    const { house } = tmp();
    const text = HOUSE.replace('at: [3, 2]', 'at: [4, 2]').replace('[[0, 0, 6, 4]]', '[[0, 0, 7, 4]]')
      .replace("- {id: w-n,", "- {id: w-x, from: [1, 1], to: [3, 1], openings: [{id: o-x, type: door, offset: 0.5, width: 0.9}]}\n      - {id: w-n,");
    await createAlt(house, 'mix', { text });
    await expect(adoptAlt(house, 'mix', true, { only: ['nope'] })).rejects.toThrow(/no element with that id/);
    const pre = await adoptAlt(house, 'mix', false, { only: ['o-x', 'cabinet'] });
    expect(pre.changes.map((c) => c.key).sort()).toEqual(['main/furniture/cabinet', 'main/walls/w-x', 'main/walls/w-x/o/o-x']);
    expect(pre.remaining!.map((c) => c.key)).toEqual(['main/rooms/studio']);
    const r = await adoptAlt(house, 'mix', true, { only: ['o-x', 'cabinet'] });
    expect(r.mode).toBe('partial'); expect(r.written).toBe(true);
    const h = parse(readFileSync(house, 'utf8'));
    expect(h.floors[0].walls.find((w: any) => w.id === 'w-x').openings[0].id).toBe('o-x');
    expect(h.floors[0].furniture[0].at).toEqual([4, 2]);
    expect(h.floors[0].rooms[0].rects).toEqual([[0, 0, 6, 4]]);          // the room is not taken yet
    expect(readFileSync(house, 'utf8')).toContain('# keep');
    const rest = await loadAlt(house, 'mix');
    expect(rest.partial!.adopted).toEqual(['o-x', 'cabinet']); expect(rest.adopted).toBeUndefined();
    const p = await planAdopt(house, 'mix');
    expect(p.merge.changes.map((c) => c.key)).toEqual(['main/rooms/studio']);   // only the room is left
    await adoptAlt(house, 'mix');
    expect(parse(readFileSync(house, 'utf8')).floors[0].rooms[0].rects).toEqual([[0, 0, 7, 4]]);
  });

  test('--from git:<rev> branches from an older commit; a plain old revision is refused', async () => {
    const { house, dir } = tmp();
    const git = (...a: string[]) => { const r = Bun.spawnSync(['git', '-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a]); if (r.exitCode) throw new Error(r.stderr.toString()); return r.stdout.toString().trim(); };
    git('init', '-q'); git('add', 'house.yaml'); git('commit', '-qm', 'one');
    const first = git('rev-parse', 'HEAD');
    const later = HOUSE.replace('at: [3, 2]', 'at: [3, 3]'); writeFileSync(house, later);
    git('commit', '-qam', 'two');
    await expect(createAlt(house, 'old', { from: 'abc123' })).rejects.toThrow(/--from git:<rev>/);
    await expect(createAlt(house, 'bad', { from: 'git:nonexistent' })).rejects.toThrow(/cannot read house\.yaml/);
    const r = await createAlt(house, 'old', { from: 'git:' + first, ops: shift(2) });
    expect(r.fromGit).toBe(first);
    const a = await loadAlt(house, 'old');
    expect(a.base.text).toBe(HOUSE);                                    // its base is the old file
    expect(readFileSync(house, 'utf8')).toBe(later);                    // the house is untouched
    expect((await planAdopt(house, 'old')).merge.mode).toBe('rebased'); // the later edit to the cabinet is kept
    const done = await adoptAlt(house, 'old');
    expect(done.written).toBe(true);
    const text = readFileSync(house, 'utf8');
    expect(text).toContain('at: [3, 3]'); expect(parse(text).floors[0].rooms[0].rects).toEqual([[0, 0, 8, 4]]);
  });

  test('storage volume from the catalogue size, cost by finish', async () => {
    const { house, dir } = tmp();
    const text = `house: T
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {id: w-s, from: [0, 0], to: [4, 0], finish: {n: [plaster, {material: tile, z: [0, 1]}], s: paint}}
      - {id: w-e, from: [4, 0], to: [4, 3]}
    rooms:
      - {key: r, name: R, rects: [[0, 0, 4, 3]], floor: oak}
    furniture:
      - {id: c1, type: closet, name: Closet, at: [1, 1]}
`;
    writeFileSync(house, text);
    writeFileSync(join(dir, 'costs.yaml'), 'finishes: {oak: 100, plaster: 10, paint: 20, tile: 200}\ncurrency: SEK\n');
    const c = await compareCli(house, [], join(dir, 'costs.yaml'));
    const m = c.metrics.base;
    expect(m.storage.volume).toBeCloseTo(2.4 * 0.6 * 2.4, 3);           // the library's closet size, no `size:` given
    expect(m.finishes).toEqual({ oak: 11.584, tile: 4, plaster: 6, paint: 10 });
    expect(m.cost!.parts['finish tile']).toBe(800);
    expect(m.cost!.total).toBeCloseTo(11.584 * 100 + 4 * 200 + 6 * 10 + 10 * 20, 6);
  });

  test('adopt runs the certainty guard: a confirmed wall length is refused unless unlocked', async () => {
    const { house } = tmp();
    const marked = HOUSE.replace('{id: w-s, from: [0, 0], to: [6, 0]}', '{id: w-s, from: [0, 0], to: [6, 0], confirmed: [length]}');
    writeFileSync(house, marked);
    await createAlt(house, 'longer', { text: marked.replace('to: [6, 0], confirmed', 'to: [7, 0], confirmed') });
    await expect(adoptAlt(house, 'longer')).rejects.toThrow(/Wall w-s length is confirmed/);
    const pre = await adoptAlt(house, 'longer', false);
    expect(pre.refused).toMatch(/alt adopt --unlock w-s:length/);
    expect(readFileSync(house, 'utf8')).toBe(marked);
    const r = await adoptAlt(house, 'longer', true, { unlock: ['w-s:length'] });
    expect(r.written).toBe(true);
    const w = parse(readFileSync(house, 'utf8')).floors[0].walls[0];
    expect(w.to).toEqual([7, 0]); expect(w.confirmed).toBeUndefined();   // unlocked: no longer confirmed
    const { house: h2 } = tmp();
    writeFileSync(h2, marked);
    await createAlt(h2, 'longer', { text: marked.replace('to: [6, 0], confirmed', 'to: [7, 0], confirmed') });
    await adoptAlt(h2, 'longer', true, { unlock: ['w-s:length'], reconfirm: true });
    expect(parse(readFileSync(h2, 'utf8')).floors[0].walls[0].confirmed).toEqual(['length']);
  });

  test('multi-floor: a new floor with walls in an alternative rebases after an unrelated base edit', async () => {
    const { house } = tmp();
    const upper = `  - id: upper
    z: 2.6
    walls:
      - {id: u-s, from: [0, 0], to: [6, 0]}
      - {id: u-e, from: [6, 0], to: [6, 4]}
    rooms:
      - {key: loft, name: Loft, rects: [[0, 0, 6, 4]]}
`;
    await createAlt(house, 'two-floors', { text: HOUSE + upper });
    expect((await planAdopt(house, 'two-floors')).merge.mode).toBe('direct');
    writeFileSync(house, readFileSync(house, 'utf8').replace('at: [3, 2]', 'at: [3, 3]'));
    const p = await planAdopt(house, 'two-floors');
    expect(p.merge.mode).toBe('rebased');
    expect(p.merge.changes.some((c) => c.key === 'upper/floor' && c.op === 'add')).toBe(true);
    const r = await adoptAlt(house, 'two-floors');
    expect(r.written).toBe(true);
    const h = parse(readFileSync(house, 'utf8'));
    expect(h.floors.map((f: any) => f.id)).toEqual(['main', 'upper']);
    expect(h.floors[1].walls.map((w: any) => w.id)).toEqual(['u-s', 'u-e']);
    expect(h.floors[1].rooms[0].key).toBe('loft');
    expect(h.floors[0].furniture[0].at).toEqual([3, 3]);
    const only = (await adoptAlt(house, 'two-floors', false)).note;
    expect(only).toMatch(/nothing to adopt/);
  });
});
