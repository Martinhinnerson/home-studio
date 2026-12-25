// The inspection tour's garden checks (#651, core/inspect/garden.ts): for each, something that must be found and
// something ordinary that must not.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { gardenFindings } from '../src/core/inspect/garden.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';

const HOUSE = (outdoor: string, { site = '', floor = '' } = {}) => `house: Garden test
site:
  grade: 0
  plot: [-20, -20, 30, 30]
${site}  outdoor:
${outdoor || '    []\n'}floors:
  - id: ground
    z: 0
    height: 2.6
    walls:
      - {from: [0, 0], to: [10, 0], thickness: 0.3, outer: true, openings: [{type: door, offset: 4, width: 1, door: {name: Front door, hinge: start, opens: n}}]}
      - {from: [10, 0], to: [10, 8], thickness: 0.3, outer: true}
      - {from: [10, 8], to: [0, 8], thickness: 0.3, outer: true}
      - {from: [0, 8], to: [0, 0], thickness: 0.3, outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0.15, 0.15, 9.85, 7.85]]}
${floor}`;

function load(outdoor: string, o?: Parameters<typeof HOUSE>[1]) {
  const l = loadHouse(HOUSE(outdoor, o), { lenient: true });
  expect(l.problems).toEqual([]);
  return l.house;
}
const run = (things: string[], o?: Parameters<typeof HOUSE>[1]) => gardenFindings(load(things.map(t => `    - ${t}\n`).join(''), o));
const keys = (things: string[], o?: Parameters<typeof HOUSE>[1]) => run(things, o).map(f => f.key);
const features = (...fs: string[]) => ({ site: `  features:\n${fs.map(f => `    - ${f}\n`).join('')}` });

test('a thing in an outer wall or inside the house; a crown, planting and a bench beside the wall are not', () => {
  const shed = run(['{id: shed, type: shed, at: [11, 4], size: [2.4, 2, 2.1]}']);
  expect(shed).toMatchObject([{ detector: 'clipping', severity: 'high', floor: 'site', ids: ['shed', 'ground.walls[1]'] }]);
  expect(keys(['{id: oak, type: tree, at: [5, 4]}'])).toEqual(['clipping:oak:building']);
  // the crown over the roof, a shrub planted against the wall, a bench along it, a car indoors (a garage)
  expect(keys([
    '{type: tree, at: [11, 4], r: 2.5}',
    '{type: bush, at: [-0.5, 4], r: 0.6}',
    '{type: table, at: [-0.85, 6], size: [1.4, 0.5, 0.5]}',
    '{type: car, at: [5, 4]}',
  ])).toEqual([]);
  // passing over the house is no collision
  expect(keys(['{type: box, at: [10, 4], z: 3.5, size: [1, 1, 0.3]}'])).toEqual([]);
});

test('a hedge that runs into the house is found, one that ends against it is not', () => {
  expect(keys([], features('{id: through, type: hedge, points: [[-3, 4], [3, 4]], width: 0.5, height: 1.2}'))).toEqual(['clipping:through:wall:ground']);
  expect(keys([], features('{id: ends, type: hedge, points: [[-3, 4], [0, 4]], width: 0.5, height: 1.2}'))).toEqual([]);
});

test('a detached building\'s walls count too', () => {
  const barn = { floor: `  - id: barn
    building: barn
    z: 0
    height: 2.5
    walls:
      - {from: [14, 0], to: [18, 0], thickness: 0.2, outer: true}
      - {from: [18, 0], to: [18, 4], thickness: 0.2, outer: true}
` };
  expect(run(['{id: box1, type: box, at: [18, 2], size: [1, 1, 1]}'], barn)).toMatchObject([{ ids: ['box1', 'barn.walls[1]'] }]);
  expect(keys(['{type: box, at: [19, 2], size: [1, 1, 1]}'], barn)).toEqual([]);
});

test('two things in each other; the ordinary ones are left out', () => {
  expect(run(['{id: shed, type: shed, at: [-6, 4]}', '{id: jump, type: trampoline, at: [-5, 4]}'])).toMatchObject([
    { detector: 'clipping', severity: 'high', ids: ['shed', 'jump'] }]);
  // a trunk through a table; two trunks in one place
  expect(keys(['{id: oak, type: tree, at: [-6, 4]}', '{id: tbl, type: table, at: [-6, 4]}'])).toEqual(['clipping:oak:tbl']);
  expect(keys(['{id: a, type: tree, at: [-6, 4]}', '{id: b, type: tree, at: [-6.05, 4]}'])).toEqual(['clipping:a:b']);
  expect(keys([
    '{type: paving, rect: [-9, 1, -3, 7]}', '{type: flowerbed, rect: [-9, 1, -3, 7]}', '{type: water, at: [-12, 4]}',
    '{type: table, at: [-6, 4], size: [1.6, 0.9, 0.74]}', '{type: chair, at: [-6, 4.4]}', '{type: parasol, at: [-6, 4]}',
    '{type: pergola, at: [-6, 4]}', '{type: planter, at: [-8, 2], size: [1, 1, 0.5]}', '{type: bush, at: [-8, 2], z: 0.5, r: 0.4}',
    '{type: box, at: [-6, 4], z: 0.74, size: [0.3, 0.3, 0.2]}',   // on the table
    '{type: tree, at: [-6, -5], r: 2}', '{type: bush, at: [-6, -5]}', '{type: bush, at: [-5.6, -5]}',
    '{type: table, at: [-4.5, -5], size: [1, 1, 0.7]}',   // under the crown
    '{type: hedge, at: [-12, -3], size: [4, 0.6, 1.2]}', '{type: hedge, at: [-10.2, -1.5], size: [0.6, 3, 1.2]}',
  ])).toEqual([]);
  // one over the other
  expect(keys(['{type: box, at: [-6, 4], size: [1, 1, 0.5]}', '{type: box, at: [-6.5, 4], z: 0.6, size: [1, 1, 0.5]}'])).toEqual([]);
});

test('something solid in front of an outer door; beside it, a step or a mat are fine', () => {
  const door = 'ground.walls[0].openings[0]';
  expect(run(['{id: crate, type: box, at: [4.5, -0.7], size: [0.8, 0.6, 0.6]}'])).toMatchObject([
    { detector: 'doors', severity: 'high', ref: door, ids: [door, 'crate'] }]);
  expect(keys([
    '{type: box, at: [2.6, -0.7], size: [0.8, 0.6, 0.6]}', '{type: box, at: [4.5, -2], size: [0.8, 0.6, 0.6]}',
    '{type: paving, rect: [4, -1, 5, -0.15], h: 0.1}', '{type: box, at: [4.5, -0.6], size: [0.8, 0.6, 0.08]}',
    '{type: plant, at: [3.8, -0.35], r: 0.2}',
  ])).toEqual([]);
});

test('a gate with something in front of it, and one that is clear', () => {
  const fence = features('{id: fence, type: fence, name: Front fence, points: [[-8, -10], [8, -10]], height: 1, gates: [{at: 8, width: 1.2}]}');
  expect(run(['{id: bin, type: box, at: [0, -9.6], size: [0.8, 0.6, 1]}'], fence)).toMatchObject([
    { detector: 'doors', severity: 'medium', ref: 'fence', ids: ['fence', 'bin'], key: 'doors:fence:gate:0' }]);
  expect(keys(['{type: box, at: [3, -9.6], size: [0.8, 0.6, 1]}'], fence)).toEqual([]);
});

test('a path that cannot be passed; one with room beside the thing, or a car on the drive, can', () => {
  const path = features('{id: walk, type: path, points: [[-10, -4], [-10, -12]], width: 1.2}');
  expect(run(['{id: tub, type: planter, at: [-10, -8], size: [0.9, 0.9, 0.5]}'], path)).toMatchObject([
    { detector: 'walkway', severity: 'medium', ref: 'walk', ids: ['walk', 'tub'] }]);
  expect(keys(['{type: planter, at: [-10.5, -8], size: [0.5, 0.5, 0.5]}'], path)).toEqual([]);
  // a crown over it, and something that passes over
  expect(keys(['{type: tree, at: [-11, -8], r: 2}', '{type: box, at: [-10, -8], z: 2.2, size: [1.2, 0.2, 0.2]}'], path)).toEqual([]);
  expect(keys(['{type: car, at: [-10, -8]}'], features('{id: drive, type: driveway, points: [[-10, -4], [-10, -12]], width: 2.2}'))).toEqual([]);
  // a fence across it blocks it, unless it has a gate there
  const across = (gates: string) => features('{id: walk, type: path, points: [[-10, -4], [-10, -12]], width: 1.2}', `{id: f, type: fence, points: [[-12, -8], [-8, -8]], height: 1${gates}}`);
  expect(keys([], across(''))).toEqual(['walkway:walk:garden']);
  expect(keys([], across(', gates: [{at: 2, width: 1.2}]'))).toEqual([]);
});

test('outside the property outline, only when the house has one', () => {
  const things = ['{id: far, type: tree, at: [25, 4]}', '{type: tree, at: [-5, 4]}', '{type: mailbox, at: [-12, 4]}'];
  expect(keys(things)).toEqual([]);
  expect(run(things, { site: '  parcel: {outline: [[-10, -10], [20, -10], [20, 20], [-10, 20]]}\n' })).toMatchObject([
    { detector: 'placement', severity: 'medium', ref: 'far', key: 'placement:far:plot' }]);
});

test('the ground\'s height counts, and the house\'s ignore list and ids work as elsewhere', () => {
  // a box standing on a hill 2 m up clears a path at the foot of it
  const site = `  terrain:
    lines:
      - {name: Low, points: [[-20, -20], [-4, -20], [-4, 20], [-20, 20]], closed: true, flat: true, h: 0}
      - {name: High, points: [[0, -20], [30, -20], [30, -2], [0, -2]], closed: true, flat: true, h: 3}
`;
  const h = load('    - {id: a, type: box, at: [5, -10], size: [1, 1, 0.5]}\n    - {id: b, type: box, at: [5.5, -10], size: [1, 1, 0.5]}\n', { site });
  const found = gardenFindings(h).find(f => f.key === 'clipping:a:b')!;
  expect(found.box[2]).toBeCloseTo(3, 1);
  expect(inspectHouse(h).findings.some(f => f.key === 'clipping:a:b')).toBe(true);
  expect(inspectHouse(h, { ignore: ['b'] }).findings.some(f => f.key === 'clipping:a:b')).toBe(false);
});
