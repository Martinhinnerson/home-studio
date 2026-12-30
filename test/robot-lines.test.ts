// A robot's lines as bands (#949), its tag, and the made-up round it drives in Live's simulation. Made-up houses only.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { loadHouse } from '../src/core/index.ts';
import type { P2 } from '../src/core/spec.ts';
import { latestPart, linesLength, type RobotTrack } from '../src/core/robot-track.ts';
import { robotTag } from '../src/core/robot-words.ts';
import { robotPlanMarkup } from '../src/core/robot-plan.ts';
import { bands, coverage, hatch, sameLines } from '../src/viewer/robot-lines.ts';
import { floorGround, gardenGround, robotWay } from '../src/geom/robot-cover.ts';
import { SimRound, simRobots } from '../src/app/sim-robots.ts';

const flat = () => 0;
const tr = (s: string, v?: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k]));

describe('bands', () => {
  test('a straight line is one band: x east, -z north, sideways across, metres along', () => {
    const b = bands([[[0, 0], [2, 0]]], () => 0.5);
    expect([b.vertices, b.indices]).toEqual([4, 6]);
    expect([...b.position.slice(0, 12)]).toEqual([0, 0.5, -0, 0, 0.5, -0, 2, 0.5, -0, 2, 0.5, -0]);
    expect([...b.side.slice(0, 4)].map((x) => x + 0)).toEqual([0, 1, 0, -1]);
    expect([...b.along.slice(0, 8)]).toEqual([-1, 0, 1, 0, -1, 2, 1, 2]);
  });
  test('on a slope it is cut up and follows the ground', () => {
    const b = bands([[[0, 0], [4, 0]]], (x) => x * 0.25, 0.5);
    expect(b.vertices).toBeGreaterThanOrEqual(16);
    for (let v = 0; v < b.vertices; v++) expect(b.position[v * 3 + 1]).toBeCloseTo(b.position[v * 3]! * 0.25, 5);
  });
  test('separate runs are not joined, and one point draws nothing', () => {
    const b = bands([[[0, 0], [1, 0]], [[5, 5]], [[5, 0], [6, 0]]], flat);
    expect([b.vertices, b.indices]).toEqual([8, 12]);
  });
  test('a bend shares its corner; the turn at the end of a stripe starts again', () => {
    expect(bands([[[0, 0], [1, 0], [2, 0.3]]], flat).vertices).toBe(6);
    expect(bands([[[0, 0], [1, 0], [0, 0.1]]], flat).vertices).toBe(8);
  });
  test('the arrays are filled again while there is room', () => {
    const a = bands([[[0, 0], [1, 0], [2, 0]]], flat), b = bands([[[0, 0], [1, 0]]], flat, 0, a);
    expect(b).toBe(a);
    expect(b.indices).toBe(6);
  });
  test('some thousand points are quick', () => {
    const l: P2[] = Array.from({ length: 5000 }, (_, i) => [i % 40 * 0.2, Math.floor(i / 40) * 0.2]);
    let best = Infinity;
    for (let i = 0; i < 8; i++) { const t = performance.now(); bands([l], (x, y) => x * 0.1 + y * 0.05, 0.4); best = Math.min(best, performance.now() - t); }
    expect(best).toBeLessThan(40);
  });
  test('same lines are known without being the same arrays', () => {
    expect(sameLines([[[0, 0], [1, 1]]], [[[0, 0], [1, 1]]])).toBe(true);
    expect(sameLines([[[0, 0], [1, 1]]], [[[0, 0], [1, 2]]])).toBe(false);
  });
  test('a hatch stays within its area', () => {
    const lines = hatch([[0, 0], [4, 0], [4, 2], [0, 2]]);
    expect(lines.length).toBeGreaterThan(4);
    for (const p of lines.flat()) { expect(p[0]).toBeGreaterThan(-1e-6); expect(p[0]).toBeLessThan(4 + 1e-6); expect(p[1]).toBeGreaterThan(-1e-6); expect(p[1]).toBeLessThan(2 + 1e-6); }
  });
});

describe('what is finished', () => {
  test('a strip as wide as the robot works; crossing it again makes it no stronger', () => {
    const at = (c: NonNullable<ReturnType<typeof coverage>>, x: number, y: number) => c.data[Math.floor((y - c.y0) / c.cell) * c.w + Math.floor((x - c.x0) / c.cell)] ?? 0;
    const one = coverage([[[0, 0], [4, 0]]], 0.2)!, two = coverage([[[0, 0], [4, 0], [0, 0]], [[2, -2], [2, 2]]], 0.2)!;
    expect([at(one, 2, 0), at(one, 2, 0.1), at(one, 2, 0.35)]).toEqual([255, 255, 0]);
    expect([at(two, 2, 0), at(two, 2, 1.5), at(two, 1, 1.5)]).toEqual([255, 255, 0]);
    expect(coverage([[[1, 1]]], 0.2)).toBeNull();
  });
  test('a slanting stretch has the same width, and a large lawn stays a small picture', () => {
    const c = coverage([[[0, 0], [30, 30]]], 0.2)!, sum = c.data.reduce((n, v) => n + v / 255, 0) * c.cell ** 2;
    expect(sum).toBeCloseTo(0.4 * Math.hypot(30, 30) + Math.PI * 0.04, 0);
    const big = coverage([[[0, 0], [400, 90]]], 0.2)!;
    expect(Math.max(big.w, big.h)).toBeLessThanOrEqual(1024);
  });
  test('4000 points of narrow stripes are quick', () => {
    const l: P2[] = Array.from({ length: 4000 }, (_, i) => [i % 80 < 40 ? i % 40 * 0.2 : 8 - i % 40 * 0.2, Math.floor(i / 40) * 0.15]);
    let best = Infinity;
    for (let i = 0; i < 6; i++) { const t = performance.now(); coverage([l], 0.175); best = Math.min(best, performance.now() - t); }
    expect(best).toBeLessThan(40);
  });
  test('the latest stretch, over a gap, and no longer than asked', () => {
    expect(latestPart([[[0, 0], [10, 0]], [[20, 0], [23, 0]]], 5)).toEqual([[[8, 0], [10, 0]], [[20, 0], [23, 0]]]);
    expect(linesLength(latestPart([Array.from({ length: 100 }, (_, i): P2 => [i, 0])]))).toBeCloseTo(25, 9);
    expect(latestPart([])).toEqual([]);
  });
});

describe('the tag', () => {
  const now = Date.parse('2030-06-01T12:00:00Z');
  const t = (ago: number, over: Partial<RobotTrack> = {}): RobotTrack => ({ id: 'm', kind: 'mower', name: 'Mower', frame: 'site', trail: [], route: [], done: [], areas: [], activity: 'working', progress: 0.42, updated: new Date(now - ago * 1000).toISOString(), freshness: 'ok', source: 'test', ...over });
  test('what it does, how far, and when it was heard', () => expect(robotTag(t(8), now, tr)).toEqual({ title: 'Mowing 42 %', seen: 'seen 5 s ago', old: false }));
  test('old: its name and its age, not what it may be doing', () => expect(robotTag(t(20 * 60), now, tr)).toEqual({ title: 'Mower', seen: 'seen 20 min ago', old: true }));
  test('never heard from', () => expect(robotTag(t(0, { updated: '' }), now, tr)).toMatchObject({ seen: 'not heard from', old: true }));
});

describe('on the plan', () => {
  const now = Date.parse('2030-06-01T12:00:00Z'), project = (p: P2): P2 => [p[0] * 50, 400 - p[1] * 50];
  const t: RobotTrack = { id: 'site:m', kind: 'mower', name: '<Mower>', frame: 'site', position: { x: 2, y: 1, heading: 90 }, trail: [[[0, 0], [2, 0], [2, 1]]], route: [[[2, 1], [2, 5]]], done: [], dock: [0, 0],
    areas: [{ id: 'a', kind: 'no-go', outline: [[3, 3], [4, 3], [4, 4]] }], activity: 'working', updated: new Date(now).toISOString(), freshness: 'ok', source: 'test' };
  test('driven, planned, no-go, dock and robot, in px', () => {
    const m = robotPlanMarkup([t], project, now, tr);
    expect(m).toContain('<path class="rb-driven" d="M0.0 400.0L100.0 400.0L100.0 350.0"');
    expect(m).toContain('<path class="rb-planned" d="M100.0 350.0L100.0 150.0"');
    expect(m).toContain('class="rb-mown" d="M0.0 400.0L100.0 400.0L100.0 350.0" style="stroke-width:17.50"');   // 0.35 m
    const width = (m: string) => Number(/rb-planned"[^>]*stroke-width:([\d.]+)/.exec(m)![1]);
    expect(width(robotPlanMarkup([t], (p) => [p[0] * 12, -p[1] * 12], now, tr))).toBeLessThan(width(m) / 2);      // zoomed out: thinner
    expect(m).toContain('class="rb-no-go" d="M150.0 250.0L200.0 250.0L200.0 200.0Z"');
    expect(m).toContain('rotate(0.0)');                    // north is up
    expect(m).toContain('rb-dock');
    expect(m).not.toContain('rb-old');
  });
  test('old is marked, and a name is never markup', () => {
    const m = robotPlanMarkup([{ ...t, freshness: 'stale' }], project, now, tr);
    expect(m).toContain('class="rb rb-old"');
    expect(m).toContain('&lt;Mower&gt;');
  });
});

describe('the made-up round', () => {
  const house = loadHouse(readFileSync(join(import.meta.dir, 'fixtures/robots/house.yaml'), 'utf8')).house;
  const robots = simRobots(house), of = (kind: string) => robots.find((r) => r.kind === kind)!;
  test('the mower is on the site, the vacuum on its floor', () => expect(robots.map((r) => [r.kind, r.floor, r.followed])).toEqual([['vacuum', 'ground', true], ['mower', 'site', true]]));
  for (const kind of ['mower', 'vacuum']) test(`${kind}: every stretch is over free ground`, () => {
    const r = of(kind), way = robotWay(house, r), g = kind === 'mower' ? gardenGround(house, r.at) : floorGround(house, 'ground', r.id)!;
    expect(way.length).toBeGreaterThan(40);
    let off = 0, all = 0;
    for (let i = 1; i < way.length; i++) for (let k = 0; k <= 10; k++) { all++; if (!g.free([way[i - 1]![0] + (way[i]![0] - way[i - 1]![0]) * k / 10, way[i - 1]![1] + (way[i]![1] - way[i - 1]![1]) * k / 10])) off++; }
    expect(off / all).toBeLessThan(0.02);                 // a cell's width at a corner
  });
  test('the vacuum comes into every room', () => {
    const way = robotWay(house, of('vacuum'));
    for (const r of house.floors[0]!.rooms) { const [a, b, c, d] = r.rects[0]!; expect(way.some((p) => p[0] > a && p[0] < c && p[1] > b && p[1] < d)).toBe(true); }
  });
  test('driven and planned meet at the robot, and it gets on', () => {
    const r = new SimRound(of('vacuum'), robotWay(house, of('vacuum'))), a = r.track(0);
    expect(a.trail[0]!.at(-1)).toEqual(a.route[0]![0]!);
    r.step(10);
    expect(r.track(0).progress!).toBeGreaterThan(a.progress!);
    r.lost = 0; r.step(10);
    const c = r.track(1000);
    r.step(10);
    expect(r.track(2000)).toEqual(c);                     // out of touch: nothing more is known
  });
});
