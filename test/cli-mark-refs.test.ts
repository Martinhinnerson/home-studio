import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadLegends, resolveBatch, resolveRef, type Loaded } from '../src/cli/mark-refs.ts';
import { MarkError, type Mark, type MarkLegend } from '../src/cli/marks.ts';

const cli = join(import.meta.dir, '../src/cli/main.ts');
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('base64url');
const HOUSE = `house: Refs
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], openings: [{type: window, offset: 1, width: 1}]}
      - {from: [6, 0], to: [6, 4]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: washer, type: dishwasher, name: Dishwasher, at: [1, 1]}
      - {type: table, at: [3, 2], size: [1.2, 0.8]}
`;
const WASHER: Mark = { n: 7, id: 'washer', kind: 'item', name: 'Dishwasher' };
const legend = (image: string, marks: Mark[] = [WASHER], revision = sha(HOUSE)): MarkLegend => ({ version: 1, view: 'plan', revision,
  floor: 'main', crop: [0, 0, 1, 1], image: { file: 'a.png', width: 1, height: 1, bytes: image.length, sha256: sha(image) }, marks });
const loaded = (...l: MarkLegend[]): Loaded[] => l.map((x, i) => ({ file: `${i}.json`, legend: x }));
const code = (f: () => unknown) => { try { f(); } catch (e) { return (e as MarkError).code ?? String(e); } return 'ok'; };

test('a reference is image scoped: ambiguous, mismatched, stale and unknown ones are refused', () => {
  const two = loaded(legend('one'), legend('two', [{ ...WASHER, id: 'table' }]));
  const rev = sha(HOUSE);
  expect(resolveRef('#7', loaded(legend('one')), rev).id).toBe('washer');
  expect(code(() => resolveRef('#7', two, rev))).toBe('ambiguous');
  expect(resolveRef(`#7@${sha('two').slice(0, 6)}`, two, rev).id).toBe('table');
  expect(code(() => resolveRef(`#7@${sha('three').slice(0, 8)}`, two, rev))).toBe('image');
  expect(code(() => resolveRef('#7@ab', two, rev))).toBe('invalid');
  expect(code(() => resolveRef('#7', [], rev))).toBe('invalid');
  expect(code(() => resolveRef('#8', loaded(legend('one')), rev))).toBe('unknown');
  expect(code(() => resolveRef('#7', loaded(legend('one')), 'later'))).toBe('stale');
});

test('only target fields are read as references, and kinds and renumbering are checked', () => {
  const marks: Mark[] = [WASHER, { n: 2, id: 'main.walls[1]', kind: 'wall', name: '' }, { n: 3, id: 'kitchen', kind: 'room', name: 'Kitchen' }];
  const l = loaded(legend('one', marks)), rev = sha(HOUSE);
  const r = resolveBatch([{ op: 'item.set', id: '#7', material: '#336699', name: '#2' }, { op: 'room.set', room: '#3', material: 'oak' }], l, rev);
  expect(r.commands).toEqual([{ op: 'item.set', id: 'washer', material: '#336699', name: '#2' }, { op: 'room.set', room: 'kitchen', floor: 'main', material: 'oak' }]);
  expect(r.resolved.map(x => x.n)).toEqual([7, 3]);
  expect(code(() => resolveBatch([{ op: 'wall.delete', wall: '#7' }], l, rev))).toBe('unknown');
  expect(code(() => resolveBatch([{ op: 'wall.delete', wall: 'main.walls[0]' }, { op: 'wall.delete', wall: '#2' }], l, rev))).toBe('ambiguous');
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'mark-refs-'));
  const house = join(dir, 'house.yaml'), image = join(dir, 'plan.png'), file = join(dir, 'plan.marks.json');
  writeFileSync(house, HOUSE);
  writeFileSync(image, 'picture');
  writeFileSync(file, JSON.stringify({ ...legend('picture'), image: { ...legend('picture').image, file: image } }));
  const run = (args: string[], ops?: object[]) => {
    const p = Bun.spawnSync([process.execPath, cli, ...args], { stdin: Buffer.from(JSON.stringify(ops ?? [])) });
    return { status: p.exitCode, body: JSON.parse(p.stdout.toString() || '{}') };
  };
  return { dir, house, image, file, run };
}
const MOVE = [{ op: 'move', id: '#7', at: [2, 1] }];

test('edit moves the dishwasher by its number: dry run, then write; a changed house is stale', () => {
  const { house, image, file, run } = setup();
  const dry = run(['edit', house, '--legend', file, '--image', image], MOVE);
  expect(dry.status).toBe(0);
  expect(dry.body.changes[0].id).toBe('washer');
  expect(dry.body.resolved).toMatchObject([{ ref: '#7', id: 'washer', floor: 'main', image: sha('picture').slice(0, 12) }]);
  expect(readFileSync(house, 'utf8')).toBe(HOUSE);
  const written = run(['edit', house, '--legend', file, '--write', '--expect', sha(HOUSE)], MOVE);
  expect(written.status).toBe(0);
  expect(readFileSync(house, 'utf8')).toContain('at: [2, 1]');
  const again = run(['edit', house, '--legend', file], MOVE);
  expect([again.status, again.body.error.code]).toEqual([3, 'mark_stale']);
});

test('edit refuses another image, a replaced one, two images and a missing legend, leaving the file', async () => {
  const { dir, house, image, file, run } = setup();
  const other = join(dir, 'other.png'), second = join(dir, 'second.json');
  writeFileSync(other, 'another picture');
  writeFileSync(second, JSON.stringify(legend('another picture')));
  const failed = (args: string[]) => { const r = run(['edit', house, ...args], MOVE); return [r.status, r.body.error?.code]; };
  expect(failed(['--legend', file, '--image', other])).toEqual([2, 'mark_image']);
  expect(failed(['--legend', file, '--legend', second])).toEqual([2, 'mark_ambiguous']);
  expect(failed([])).toEqual([2, 'mark_invalid']);
  writeFileSync(image, 'overwritten');
  expect(failed(['--legend', file])).toEqual([2, 'mark_image']);
  await expect(loadLegends([file])).rejects.toThrow(/Render the marked view again/);
  expect(readFileSync(house, 'utf8')).toBe(HOUSE);
});

test('a matched legend stands in for --expect on a dry run of a derived id, not on a write', () => {
  const { house, image, file, run } = setup();
  writeFileSync(file, JSON.stringify({ ...legend('picture', [{ n: 1, id: 'main:table:table', kind: 'item', name: 'table' }]), image: { ...legend('picture').image, file: image } }));
  const ops = [{ op: 'move', id: '#1', at: [2, 2] }];
  const dry = run(['edit', house, '--legend', file], ops);
  expect([dry.status, dry.body.changes?.[0].id]).toEqual([0, 'main:table:table']);
  expect(run(['edit', house, '--legend', file, '--write'], ops).status).toBe(2);
  expect(readFileSync(house, 'utf8')).toBe(HOUSE);
});

test('marks prints the compact lookup and says when it is stale', () => {
  const { house, file, run } = setup();
  const r = run(['marks', file, '--house', house, '7']);
  expect(r.status).toBe(0);
  expect(r.body.legends[0]).toMatchObject({ floor: 'main', stale: false, marks: { '7': ['washer', 'item', 'Dishwasher'] } });
  expect(run(['marks', file, '8']).body.error.code).toBe('mark_unknown');
  writeFileSync(house, HOUSE + '# edited\n');
  expect(run(['marks', file, '--house', house]).status).toBe(3);
});
