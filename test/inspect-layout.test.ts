// #498 · the tour's layout detectors on a small fictional flat: doors blocked by furniture, door swings into a
// wall or into each other, a covered window, no free walkway from a door, things outside the rooms or through a wall.
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { assess } from '../src/core/feasibility-checks.ts';
import { layoutFindings } from '../src/core/inspect/layout.ts';

// 6 x 6 m: a living room (south, 0..4) and a hall (north, 4..6); the front door in the north wall opens into the
// hall, the hall door in the wall between opens into the living room, a window in the living room's east wall.
const flat = (furniture: string, o: { hallDoor?: string; walls?: string; west?: string } = {}) => `house: Layout
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true, thickness: 0.2}
      - {from: [6, 0], to: [6, 6], outer: true, thickness: 0.2, openings: [{type: window, offset: 1.5, width: 1, sill: 0.9}]}
      - {from: [6, 6], to: [0, 6], outer: true, thickness: 0.2, openings: [{type: door, offset: 1, width: 0.9, door: {name: Front door, hinge: start, opens: s}}]}
      - {from: [0, 6], to: [0, 0], outer: true, thickness: 0.2${o.west ? `, openings: [${o.west}]` : ''}}
      - {from: [0, 4], to: [6, 4], openings: [${o.hallDoor ?? '{type: door, offset: 2.5, width: 0.8, door: {name: Hall door, hinge: start, opens: s}}'}]}
${o.walls ?? ''}    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 6, 4]]}
      - {key: hall, name: Hall, rects: [[0, 4, 6, 6]]}
    furniture:
${furniture}`;
const load = (text: string) => { const l = loadHouse(text, { lenient: true }); expect(l.problems).toEqual([]); return l.house; };
const run = (furniture = '      []\n', o?: Parameters<typeof flat>[1]) => layoutFindings(load(flat(furniture, o)));
const of = (fs: ReturnType<typeof run>, d: string) => fs.filter(f => f.detector === d);

test('the empty flat has no layout finding', () => {
  expect(run()).toEqual([]);
});

test('furniture in a door\'s swing or way through: medium, an entrance door high; a rug is no obstacle', () => {
  // the hall door at x 2.5..3.3 opens into the living room (south); a bookcase right in front of it
  const fs = of(run('      - {id: shelf, type: bookcase, name: Shelf, at: [2.9, 3.6], size: [1, 0.4, 1.8]}\n'), 'doors');
  expect(fs).toHaveLength(1);
  expect(fs[0]).toMatchObject({ severity: 'medium', ref: 'main.walls[4].openings[0]', ids: ['main.walls[4].openings[0]', 'shelf'] });
  expect(fs[0].reason).toContain('The hall door is blocked: the shelf stands');
  // the front door (x 4.1..5, opening into the hall) with a cabinet on its outside step: high
  const front = of(run('      - {id: crate, type: box, name: Crate, at: [4.55, 6.5], size: [0.6, 0.6, 0.6]}\n'), 'doors');
  expect(front).toMatchObject([{ severity: 'high', ref: 'main.walls[2].openings[0]' }]);
  // a rug under the swing is not
  expect(run('      - {id: rug, type: rug, at: [2.9, 3.4], size: [1.6, 1]}\n')).toEqual([]);
});

test('an open door against its own wall is fine; a leaf that swings into another wall is not', () => {
  // a 180° hall door lies back against the wall it is in
  expect(run('      []\n', { hallDoor: '{type: door, offset: 2.5, width: 0.8, door: {name: Hall door, hinge: start, opens: s, swing: 180}}' })).toEqual([]);
  // a door hinged in the corner opens flat against the side wall: no finding
  expect(run('      []\n', { hallDoor: '{type: door, offset: 0.1, width: 0.8, door: {name: Hall door, hinge: start, opens: s}}' })).toEqual([]);
  // a short wall 0.5 m in front of the hall door's hinge: the leaf hits it
  const fs = of(run('      []\n', { walls: '      - {from: [2.0, 3.5], to: [3.0, 3.5], thickness: 0.1}\n' }), 'doors');
  expect(fs.some(f => f.key.endsWith(':wall') && f.severity === 'medium' && f.reason.includes('hits a wall when it opens'))).toBe(true);
});

test('two door swings that collide are one finding naming both doors', () => {
  // the hall door moved to the west end of its wall, and a garden door in the west wall right below it: their arcs meet
  const fs = of(run('      []\n', { hallDoor: '{type: door, offset: 0.3, width: 0.8, door: {name: Hall door, hinge: start, opens: s}}',
    west: '{type: door, offset: 2.3, width: 0.8, door: {name: Garden door, hinge: start, opens: e}}' }), 'doors');
  const swings = fs.filter(f => f.key.includes(':swing:'));
  expect(swings).toHaveLength(1);
  expect([...swings[0].ids].sort()).toEqual(['main.walls[3].openings[0]', 'main.walls[4].openings[0]']);
  expect(swings[0].reason).toContain('hit each other');
});

test('tall furniture in front of a window is low; a low sideboard under its sill is not', () => {
  const fs = of(run('      - {id: robe, type: wardrobe, name: Wardrobe, at: [5.7, 2], rot: 90, size: [1.2, 0.6, 2]}\n'), 'windows');
  expect(fs).toMatchObject([{ severity: 'low', ids: ['main.walls[1]:window@1.5', 'robe'] }]);
  expect(fs[0].reason).toContain('in front of a window in the Living room');
  expect(of(run('      - {id: low, type: sideboard, at: [5.75, 2], rot: 90, size: [1.2, 0.4, 0.6]}\n'), 'windows')).toEqual([]);
});

test('walkway: a row of furniture that leaves less than 60 cm cuts the room off from its door', () => {
  // across the living room at y 2.6..3.0, wall to wall but for a gap at x 4.0..g
  const row = (gap: number) => `      - {id: sofa, type: sofa, name: Sofa, at: [2, 2.8], size: [4, 0.4, 0.8]}\n      - {id: shelf, type: bookcase, name: Shelf, at: [${(4 + gap + 6) / 2}, 2.8], size: [${2 - gap}, 0.4, 1]}\n`;
  const fs = of(run(row(0.4)), 'walkway');
  expect(fs).toHaveLength(1);
  expect(fs[0]).toMatchObject({ severity: 'medium', ref: 'main.walls[4].openings[0]' });
  expect(fs[0].reason).toMatch(/^From the hall door there is no 60 cm wide way to the rest of the Living room: the (sofa and the shelf|shelf and the sofa) are in the way$/);
  expect(of(run(row(0.8)), 'walkway')).toEqual([]);
  // rugs never block a way
  expect(of(run('      - {id: rug, type: rug, at: [3, 2.8], size: [6, 0.6]}\n'), 'walkway')).toEqual([]);
});

test('placement: a thing outside every room, and one through a wall (not also reported as clipping)', () => {
  const text = flat('      - {id: bench, type: box, name: Bench, at: [8, 2], size: [1, 0.5, 0.5]}\n      - {id: chest, type: box, name: Chest, at: [4.6, 4.1], size: [1, 0.6, 0.6]}\n');
  const fs = of(layoutFindings(load(text)), 'placement');
  expect(fs.find(f => f.ref === 'bench')?.reason).toBe('The bench stands outside every room on the Main floor');
  const through = fs.find(f => f.ref === 'chest')!;
  expect(through).toMatchObject({ ids: ['chest', 'main.walls[4]'] });
  expect(through.reason).toMatch(/^The chest in the (Living room|Hall) goes through the wall into the (Hall|Living room): \d+% of it is on the other side$/);
  const tour = inspectHouse(load(text));
  expect(tour.findings.filter(f => f.detector === 'clipping' && f.ids.includes('chest') && f.ids.includes('main.walls[4]'))).toEqual([]);
  // a thing that only touches the wall is fine
  expect(of(run('      - {id: chest, type: box, at: [4.6, 3.66], size: [1, 0.6, 0.6]}\n'), 'placement')).toEqual([]);
});

test('check prints the layout findings as warnings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'layout-'));
  try {
    const file = join(dir, 'house.yaml');
    writeFileSync(file, flat('      - {id: shelf, type: bookcase, name: Shelf, at: [2.9, 3.6], size: [1, 0.4, 1.8]}\n'));
    const r = Bun.spawnSync([process.execPath, resolve(import.meta.dir, '../src/cli/main.ts'), 'check', file]);
    const out = r.stdout.toString();
    expect(r.exitCode).toBe(0);
    expect(out).toContain('warning: The hall door is blocked: the shelf stands');
    expect(out).toMatch(/1 warning\(s\)/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// #551 · an overhead garage door has no swing, and the lift device that drives it is not an obstacle
const garage = (style: string, extra = '') => `house: Garage
site: {ground: false}
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true, openings: [{type: door, offset: 1.75, width: 2.5, style: ${style}, door: {name: Garage door, opens: s}}]}
      - {from: [6, 0], to: [6, 5], outer: true}
      - {from: [6, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms: [{key: garage, rects: [[0, 0, 6, 5]]}]
    devices:
      - {type: box, kind: lift, name: Garage panel, entity: cover.garage, at: [3, 0.3], size: [2.4, 0.05, 2.1], lift: 2.0}
    furniture:
${extra || '      []\n'}`;

test('overhead garage door: its lift device and a thing in its swing area are no findings, a thing in the way through is', () => {
  const doors = (style: string, extra?: string) => of(layoutFindings(load(garage(style, extra))), 'doors');
  expect(doors('sectional')).toEqual([]);
  expect(doors('sectional', '      - {id: shelf, type: bookcase, name: Shelf, at: [3, 2.4], size: [1, 0.4, 1.8]}\n')).toEqual([]);
  expect(doors('sectional', '      - {id: shelf, type: bookcase, name: Shelf, at: [3, 0.6], size: [1, 0.3, 1.8]}\n')).toHaveLength(1);
  // a hinged door still swings: the same bookcase in its swing is found
  expect(doors('panel', '      - {id: shelf, type: bookcase, name: Shelf, at: [3, 2.4], size: [1, 0.4, 1.8]}\n').length).toBeGreaterThan(0);
});

test('the feasibility check (and so health) agrees: an overhead door has no swing and no lift obstacle', () => {
  expect(assess(load(garage('sectional'))).doors).toEqual([]);
  expect(assess(load(garage('panel'))).doors.length).toBeGreaterThan(0);
});

test('walkway: a passage inside one room is worded as a passage within it, not "from the X into the X" (#560)', () => {
  const one = flat('      - {id: sofa, type: sofa, name: Sofa, at: [2, 2.8], size: [4, 0.4, 0.8]}\n      - {id: shelf, type: bookcase, name: Shelf, at: [5.2, 2.8], size: [1.6, 0.4, 1]}\n',
    { hallDoor: '{type: open, offset: 2.5, width: 0.8}' })
    .replace("rects: [[0, 0, 6, 4]]}\n      - {key: hall, name: Hall, rects: [[0, 4, 6, 6]]}", "rects: [[0, 0, 6, 4], [0, 4, 6, 6]]}");
  const fs = of(layoutFindings(load(one)), 'walkway').filter(f => f.ref === 'main.walls[4].openings[0]');
  expect(fs.length).toBeGreaterThan(0);
  for (const f of fs) { expect(f.reason).toContain('passage within the Living room'); expect(f.reason).not.toMatch(/from the Living room.*into the Living room|opening from the Living room/); }
});

test('a thing on a deck at the floor\'s height has a place; one beside it, or on a deck far below, has not (#659)', () => {
  const house = (top: number) => load(flat('      - {id: bench, type: box, name: Bench, at: [8, 2], size: [1, 0.5, 0.5]}\n      - {id: crate, type: box, name: Crate, at: [12, 2], size: [0.5, 0.5, 0.5]}\n')
    .replace('site: {ground: false}', `site: {ground: false, grade: 0, features: [{type: deck, name: Deck, points: [[7, 0], [10, 0], [10, 4], [7, 4]], z: ${top}}]}`));
  const out = (top: number) => of(layoutFindings(house(top)), 'placement').map((f) => f.ref).sort();
  expect(out(0.05)).toEqual(['crate']);
  expect(out(-1.5)).toEqual(['bench', 'crate']);
});
