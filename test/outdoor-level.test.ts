// Furniture on a balcony (#925): a floor's own has a place there, a garden thing with `level` and no `z` stands on that
// floor, up in a building too, and `health` leaves out what inspect.ignore names.
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { elevation } from '../src/app/elevation.ts';
import { build } from '../src/build.ts';
import { healthOf } from '../src/cli/health.ts';
import { violationsOf } from '../src/cli/query.ts';
import { heightOverGarden } from '../src/core/belongs.ts';
import { loadHouse } from '../src/core/index.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';

const ring = (y = 0) => `      - {from: [0, ${y}], to: [8, ${y}], outer: true}
      - {from: [8, ${y}], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, ${y}], outer: true}
`;
const floor = (id: string, z: number, more = '') => `  - id: ${id}
    z: ${z}
    height: 2.4
    walls:
${ring()}    rooms:
      - {key: ${id}, name: Room ${id}, rects: [[0, 0, 8, 6]]}
${more}`;
const balcony = `    balconies: [{rect: [2, -1.65, 6, -0.15], against: n}]
    furniture:
      - {id: chair, type: box, name: Chair, at: [3, -0.8], size: [0.5, 0.5, 0.8]}
      - {id: lost, type: box, name: Lost, at: [12, -0.8], size: [0.5, 0.5, 0.8]}
`;
const outdoor = `  outdoor:
    - {id: stool, type: box, at: [5, -0.8], size: [0.4, 0.4, 0.45], level: LEVEL}
    - {id: high, type: box, at: [5, -0.8], z: 1.25, size: [0.4, 0.4, 0.45], level: LEVEL}
    - {id: below, type: box, at: [5, -0.8], size: [0.4, 0.4, 0.45]}
`;
const villa = (ignore = '', site = '') => `house: Villa
${ignore}site:
  grade: -0.3
${site}${outdoor.replaceAll('LEVEL', 'upper')}floors:
${floor('ground', 0)}${floor('upper', 2.7, balcony)}`;
const flat = (on: number) => `house: Flat
site:
  plot: [-20, -20, 30, 30]
  within: {outline: [[-6, 0], [16, 0], [16, 12], [-6, 12]], floors: 6, on_floor: ${on}, floor_height: 3}
${outdoor.replaceAll('LEVEL', 'home')}floors:
${floor('home', 0, balcony)}`;
const load = (text: string) => { const l = loadHouse(text); if (l.problems.length) throw new Error(l.problems.join('\n')); return l; };

/** The heights things are built at, by id. */
async function heights(text: string) {
  const r = await build(load(text).house, { modelOnly: true, readFile: async (p) => { throw new Error(p); } }), out = new Map<string, number>();
  const walk = (n: any) => { if (n.extras?.uid && n.loc) out.set(n.extras.uid, n.loc[2]); (n.children ?? []).forEach(walk); };
  r.nodes.forEach(walk);
  return out;
}

test('a garden thing with a level and no z is built on that floor; a z that is written counts from the ground, as before', async () => {
  const h = await heights(villa());
  expect(h.get('stool')).toBeCloseTo(2.7, 3);
  expect(h.get('high')).toBeCloseTo(0.95, 3);
  expect(h.get('below')).toBeCloseTo(-0.3, 3);
  expect(h.get('chair')).toBeCloseTo(2.7, 3);
});

test('the slope of the ground under it does not lift it', async () => {
  const h = await heights(villa('', '  plot: [-10, -10, 20, 20]\n  terrain: {points: [{at: [-10, -10], h: -3}, {at: [20, -10], h: -3}, {at: [-10, 20], h: 1}, {at: [20, 20], h: 1}]}\n'));
  expect(h.get('stool')).toBeCloseTo(2.7, 3);
  expect(Math.abs(h.get('below')! + 0.3)).toBeGreaterThan(0.1);
});

test('up in its building it is the home\'s floor, whichever floor of the building that is', async () => {
  for (const on of [1, 4]) {
    const h = await heights(flat(on)), grade = load(flat(on)).house.site.grade;
    expect(grade).toBeLessThan(-2);
    expect(h.get('stool')).toBeCloseTo(0, 3);
    expect(h.get('high')).toBeCloseTo(grade + 1.25, 3);
    expect(h.get('below')).toBeCloseTo(grade, 3);
  }
});

test('the editor\'s height field and a floor that goes away read the same height', () => {
  const l = load(villa()), site = l.house.site;
  expect(elevation(l.document, ['site', 'outdoor', 0], site)?.base).toBeCloseTo(3, 3);
  expect(elevation(l.document, ['site', 'outdoor', 1], site)?.base).toBe(1.25);
  expect(heightOverGarden({}, l.house, 0)).toBeCloseTo(3, 3);
  expect(heightOverGarden({}, l.house, 1)).toBeNull();      // its own z stays as it is written
});

test('a floor\'s furniture on its balcony is not outside every room; furniture beside it is', () => {
  for (const text of [villa(), flat(3)]) {
    const l = load(text);
    expect(violationsOf(l).flatMap((m: any) => m.outside.map((o: any) => o.id))).toEqual(['lost']);
    expect(inspectHouse(l.house).findings.filter((f) => f.key.endsWith(':outside')).map((f) => f.ref)).toEqual(['lost']);
  }
});

test('health leaves out a thing outside every room that inspect.ignore names, and counts it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'outdoor-level-')), file = join(dir, 'house.yaml');
  const of = async (ignore: string) => { writeFileSync(file, villa(ignore)); return (await healthOf({ file })).json; };
  try {
    const outside = (r: Awaited<ReturnType<typeof of>>) => r.issues.filter((i) => i.code === 'outside-rooms').flatMap((i) => i.ids);
    const all = await of('');
    expect(outside(all)).toEqual(['lost']);
    for (const name of ['lost', 'placement', 'placement:lost:outside']) {
      const r = await of(`inspect: {ignore: ["${name}"]}\n`);
      expect(outside(r)).toEqual([]);
      expect(r.setAside).toBeGreaterThan(all.setAside);
    }
    expect(outside(await of('inspect: {ignore: [other]}\n'))).toEqual(['lost']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
