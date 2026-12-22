import { expect, test, describe } from 'bun:test';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { loadHouse } from '../src/core/index.ts';
import { floorScene } from '../src/geom/clearance.ts';
import { roomGeometry } from '../src/geom/room-geometry.ts';
import { facesInRoom, footprintBounds, freeWallSpans, roomAdjacency, validPlacements } from '../src/geom/spatial.ts';

const fixture = join(import.meta.dir, 'fixtures/spatial/house.yaml');
const cmd = join(import.meta.dir, '../src/cli/main.ts');
const run = (...args: string[]) => { const p = Bun.spawnSync([process.execPath, cmd, 'query', fixture, ...args]); return { status: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }; };
const json = (...args: string[]) => { const r = run(...args, '--json'); return { status: r.status, body: JSON.parse(r.out) }; };
const house = loadHouse(readFileSync(fixture, 'utf8'), { dir: import.meta.dir, lenient: true }).house;
const floor = (id: string) => house.floors.find(f => f.id === id)!;
const room = (f: string, key: string) => roomGeometry(floor(f).rooms.find(x => x.key === key)!);
const where = (f: string, key: string) => { const r = room(f, key); return { contains: (p: [number, number]) => r.contains(p), bounds: r.bounds }; };

describe('free wall spans', () => {
  test('axis wall: items and other walls block; a wall-hung shelf does not', () => {
    const f = floor('main');
    const left = freeWallSpans(f, floorScene(f), 2, { width: 0.6 }).find(s => s.side === 'left')!;   // (6,4) -> (0,4)
    // the 1.0 m cabinet at x 3.75..4.75 is offsets 1.25..2.25; the partition at x=3 stops 2.94..3.06
    expect(left.spans.map(s => [s.from, s.to])).toEqual([[0.06, 1.25], [2.25, 2.94], [3.06, 5.94]]);
    expect(left.spans.map(s => s.fits)).toEqual([1, 1, 4]);
  });
  test('openings block: the door span and an open passage', () => {
    const f = floor('main'), sc = floorScene(f);
    const l0 = freeWallSpans(f, sc, 0)[0];
    expect(l0.blockers.some(b => b.kind === 'opening' && b.from === 2 && b.to === 2.9)).toBe(true);
    expect(l0.spans.every(s => s.to <= 2 + 1e-9 || s.from >= 2.9 - 1e-9)).toBe(true);
    expect(freeWallSpans(f, sc, 4)[0].blockers.some(b => b.kind === 'opening')).toBe(true);
  });
  test('rotated walls: spans run along the tilted wall and the turned chest blocks its projection', () => {
    const f = floor('angled');
    const near = freeWallSpans(f, floorScene(f), 2, { width: 0.6 }).find(s => s.side === 'left')!;   // reversed wall
    expect(near.spans.map(s => [s.from, s.to])).toEqual([[0.06, 1], [2, 4.94]]);
    const s0 = near.spans[0];
    expect(Math.hypot(s0.end[0] - s0.start[0], s0.end[1] - s0.start[1])).toBeCloseTo(s0.width, 2);
    expect(Math.abs(s0.end[0] - s0.start[0])).toBeGreaterThan(0.1);
    expect(Math.abs(s0.end[1] - s0.start[1])).toBeGreaterThan(0.1);
  });
  test('within a room a shared wall is split', () => {
    const f = floor('main'), west = room('main', 'west');
    expect(facesInRoom(f, west).map(x => x.wall).sort()).toEqual([0, 2, 3, 4]);
    const l0 = freeWallSpans(f, floorScene(f), 0, { width: 0.6, within: west }).find(s => s.side === 'left')!;
    expect(l0.spans.map(s => [s.from, s.to])).toEqual([[0.06, 2]]);
  });
});

describe('room adjacency', () => {
  test('two rooms joined by a partition with an open passage', () => {
    const f = floor('main');
    const pairs = roomAdjacency(f, f.rooms.map(r => ({ key: r.key, geom: roomGeometry(r) })));
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ a: 'east', b: 'west', walls: ['main.walls[4]'] });
    expect(pairs[0].shared).toBeCloseTo(4, 1);
    expect(pairs[0].doors).toEqual([{ wall: 'main.walls[4]', kind: 'open', offset: 1.5, width: 1 }]);
  });
  test('a lone tilted room has none', () => {
    const f = floor('angled');
    expect(roomAdjacency(f, f.rooms.map(r => ({ key: r.key, geom: roomGeometry(r) })))).toEqual([]);
  });
});

describe('placements and footprints', () => {
  test('a footprint fits where it is clear of walls and the passage', () => {
    const f = floor('main');
    const res = validPlacements(f, floorScene(f), where('main', 'west'), { size: [0.6, 0.6] });
    expect(res.byRot).toHaveLength(1);   // a square needs one turn
    expect(res.byRot[0].min).toEqual([0.4, 0.4]);
    expect(res.byRot[0].max![0]).toBeCloseTo(2.6, 5);
    expect(res.placements.every(p => !(p.at[0] > 2.45 && p.at[1] > 1.2 && p.at[1] < 2.8))).toBe(true);
  });
  test('rotated room: aligned fits more than unaligned, a margin shrinks it, the chest is avoided', () => {
    const f = floor('angled'), sc = floorScene(f), at = where('angled', 'tilted');
    const base = validPlacements(f, sc, at, { size: [1, 0.6], rots: [30] });
    expect(base.count).toBeGreaterThan(0);
    expect(validPlacements(f, sc, at, { size: [1, 0.6], rots: [30], clear: 0.3 }).count).toBeLessThan(base.count);
    expect(validPlacements(f, sc, at, { size: [1, 0.6], rots: [0] }).count).toBeLessThan(base.count);
    const chest = sc.bodies.find(b => b.id === 'chest')!;
    expect(base.placements.every(p => Math.hypot(p.at[0] - chest.at[0], p.at[1] - chest.at[1]) > 0.3)).toBe(true);
  });
  test('too big fits nowhere', () => {
    const f = floor('main');
    expect(validPlacements(f, floorScene(f), where('main', 'west'), { size: [5, 5] }).count).toBe(0);
  });
  test('footprint min/max of a turned item', () => {
    const b = footprintBounds(floorScene(floor('angled')).bodies.find(x => x.id === 'chest')!.shape);
    expect(b.size[0]).toBeCloseTo(Math.cos(Math.PI / 6) + 0.3, 2);
    expect(b.size[1]).toBeCloseTo(0.5 + 0.6 * Math.cos(Math.PI / 6), 2);
  });
});

describe('query subcommands', () => {
  test('spans: --fields and --limit bound the output', () => {
    const { status, body } = json('spans', 'main/west', '--width', '0.6', '--limit', '2', '--fields', 'from,width');
    expect(status).toBe(0);
    const r = body.result;
    expect(r.faces).toHaveLength(2);
    expect(r.total).toBe(4);
    expect(r.truncated).toBe(true);
    for (const f of r.faces) for (const s of f.spans) expect(Object.keys(s).sort()).toEqual(['from', 'width']);
  });
  test('spans: a wall id, and an unknown target', () => {
    expect(json('spans', 'angled.walls[0]').body.result.faces).toHaveLength(2);
    const bad = json('spans', 'nothing');
    expect(bad.status).toBe(4);
    expect(bad.body.error.code).toBe('not_found');
  });
  test('adjacent, place and footprint', () => {
    expect(json('adjacent').body.result.pairs[0]).toMatchObject({ a: 'east', b: 'west', connected: true });
    expect(json('adjacent', 'angled/tilted').body.result.total).toBe(0);
    const place = json('place', 'angled/tilted', '--size', '1,0.6', '--rot', '30', '--limit', '3', '--fields', 'at,rot').body.result.matches[0];
    expect(place.placements).toHaveLength(3);
    expect(place.truncated).toBe(true);
    expect(Object.keys(place.placements[0]).sort()).toEqual(['at', 'rot']);
    expect(json('footprint', 'chest').body.result.footprints[0]).toMatchObject({ id: 'chest', rot: 30 });
    expect(json('footprint', 'main/east').body.result.footprints[0]).toMatchObject({ kind: 'room', min: [3, 0], max: [6, 4] });
  });
  test('invalid input exits 2', () => {
    expect(run('place', 'main/west').status).toBe(2);
    expect(run('place', 'main/west', '--size', '0,1').status).toBe(2);
    expect(run('place', 'main/west', '--size', '1,1', '--grid', '0.001').status).toBe(2);
    expect(run('spans', 'main/west', '--limit', '0').status).toBe(2);
    expect(run('adjacent', '--fail').status).toBe(2);
  });
  test('text output is compact', () => {
    expect(run('adjacent').out).toContain('main: east | west');
    expect(run('footprint', 'main/west').out).toContain('min 0,0 max 3,4');
  });
});
