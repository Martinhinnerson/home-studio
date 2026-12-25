// H10 (#269) · the inspection tour's detectors, ranking, folding of repeats and ignore lists (no Chrome: the
// thumbnails are tested in test/browser/inspect-tour.ts).
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { loadHouse } from '../src/core/index.ts';
import { houseIgnore, inspectHouse } from '../src/core/inspect/index.ts';
import { runTour } from '../src/cli/tour.ts';

const fx = (name: string) => resolve(import.meta.dir, 'fixtures/inspect', name);
const load = (file: string, text = readFileSync(file, 'utf8')) => {
  const l = loadHouse(text, { lenient: true });
  expect(l.problems).toEqual([]);
  return l.house;
};

test('each seeded defect is found exactly once, with the right reference', () => {
  const r = inspectHouse(load(fx('defects.yaml')));
  const by = (d: string) => r.findings.filter(f => f.detector === d).map(f => f.ref);
  expect(by('floating')).toEqual(['stool']);
  expect(by('clipping')).toEqual(['crate-a']);
  expect(by('stairs')).toEqual(['ground.stairs[0]']);
  expect(by('terrain')).toEqual(['upper/annex']);
  expect(by('surfaces')).toEqual(['ground/hall']);
  expect(r.findings.length).toBe(5);
  const clip = r.findings.find(f => f.detector === 'clipping')!;
  expect(clip.ids).toEqual(['crate-a', 'crate-b']);
  expect(clip.place).toBe('ground.furniture[1]');
  for (const f of r.findings) {
    expect(f.severity).toBe('high');
    expect(f.reason).not.toContain('\n');
    expect(f.box[3]).toBeGreaterThanOrEqual(f.box[0]);
    expect(f.box[5]).toBeGreaterThan(f.box[2]);
  }
  // ranked: severity x size, worst first
  expect(r.findings.map(f => f.score)).toEqual([...r.findings.map(f => f.score)].sort((a, b) => b - a));
});

test('a clean example house has no high-severity finding', () => {
  const r = inspectHouse(load(resolve(import.meta.dir, '../examples/hillside-house/house.yaml')));
  expect(r.findings.filter(f => f.severity === 'high')).toEqual([]);
});

test('six identical floating chairs fold into one finding', () => {
  const r = inspectHouse(load(fx('chairs.yaml')));
  expect(r.findings.length).toBe(1);
  expect(r.findings[0]).toMatchObject({ detector: 'floating', similar: { count: 5 } });
  expect(r.findings[0].reason).toContain('and 5 similar');
  expect([r.findings[0].ref, ...r.findings[0].similar!.refs].sort()).toEqual(['chair-1', 'chair-2', 'chair-3', 'chair-4', 'chair-5', 'chair-6']);
  expect(r.counts.folded).toBe(5);
});

test('ignore lists: by ref, by detector and the house\'s own inspect: {ignore}', () => {
  const house = load(fx('defects.yaml'));
  const r = inspectHouse(house, { ignore: ['stool', 'stairs', 'crate-b'] });
  expect(r.findings.map(f => f.detector).sort()).toEqual(['surfaces', 'terrain']);
  expect(r.counts.ignored).toBe(3);
  const text = readFileSync(fx('chairs.yaml'), 'utf8') + 'inspect: {ignore: [floating]}\n';
  expect(houseIgnore(parse(text))).toEqual(['floating']);
  expect(inspectHouse(load('', text), { ignore: houseIgnore(parse(text)) }).findings).toEqual([]);
});

test('the CLI text run: ranked lines, --max, exit 2 on a high finding', async () => {
  const lines: string[] = [];
  const log = console.log;
  console.log = (s: string) => lines.push(s);
  try {
    expect(await runTour([fx('defects.yaml'), '--no-images', '--json', '--max', '2'])).toBe(2);
    expect(await runTour([fx('chairs.yaml'), '--ignore', 'chair-1,chair-2,chair-3,chair-4,chair-5,chair-6'])).toBe(0);
  } finally { console.log = log; }
  const j = JSON.parse(lines[0]);
  expect(j.findings.length).toBe(2);
  expect(j.truncated).toBe(3);
  expect(lines[1]).toStartWith('0 finding(s)');
});

test('things hung from the ceiling are not floating (#525)', () => {
  const house = load(fx('chairs.yaml'));
  const f = house.floors[0] as any;
  f.furniture = [
    { ...f.furniture[0], id: 'rail', uid: 'u-rail', type: 'spot_rail', size: [1.5, 0.05, 0.1], z: f.height - 0.1 },
    { ...f.furniture[0], id: 'fan', uid: 'u-fan', type: 'ceiling_fan', at: [3, 2.5], size: [1, 1, 0.3], z: 1 },
    { ...f.furniture[0], id: 'hung', uid: 'u-hung', type: 'box', at: [5, 2.5], size: [0.3, 0.3, 0.3], z: 1, mount: 'ceiling' },
    { ...f.furniture[0], id: 'real', uid: 'u-real', type: 'chair', at: [6.5, 1], size: [0.4, 0.4, 0.9], z: 0.4 },
  ];
  const r = inspectHouse(house);
  expect(r.findings.filter(x => x.detector === 'floating').map(x => x.ref)).toEqual(['real']);
});

test('a table inside a U-shaped sofa made of parts does not clip it (#526)', () => {
  const part = (at: number[], size: number[]) => ({ shape: 'box', material: 'a', at, size });
  const models = { usofa: { name: 'U sofa', category: 'Living', size: [3, 3, 0.8], materials: { a: { color: '#336699', role: 'fabric' } },
    parts: [part([0, -1.25, 0], [3, 0.5, 0.8]), part([-1.25, 0.25, 0], [0.5, 2.5, 0.8]), part([1.25, 0.25, 0], [0.5, 2.5, 0.8])] } };
  const house = load(fx('chairs.yaml'));
  const f = house.floors[0] as any;
  const base = { ...f.furniture[0], z: 0 };
  f.furniture = [
    { ...base, id: 'sofa', uid: 'u-sofa', type: 'sofa', model: 'house:usofa', at: [4, 2.5], size: [3, 3, 0.8] },
    { ...base, id: 'table', uid: 'u-table', type: 'table', at: [4, 3], size: [1, 1, 0.4] },
    { ...base, id: 'bump', uid: 'u-bump', type: 'table', at: [2.6, 2.5], size: [0.6, 0.6, 0.4] },
  ];
  (house as any).models = models;
  const plain = structuredClone(house) as any;
  delete plain.models;
  const clips = inspectHouse(house).findings.filter(x => x.detector === 'clipping').map(x => x.ids.sort().join('+'));
  expect(clips).toEqual(['bump+sofa']);
  expect(inspectHouse(plain).counts.folded).toBe(1);   // the table clips the plain box too (folded with the bump)
});

test('a plant on an island with no height given is supported, in inspectHouse and the tour alike (#519)', async () => {
  // the island builds 0.91 m high (its nominal size); read as 0.5 m the plant on it floated 41 cm
  const text = readFileSync(fx('chairs.yaml'), 'utf8').replace(/      - \{id: chair-[\s\S]*$/, `      - {id: island, type: island, at: [4, 2.5], size: [2.0, 0.85]}\n      - {id: herbs, type: plant, at: [4, 2.5], size: [0.3, 0.3, 0.4], z: 0.91}\n`);
  expect(inspectHouse(load('island.yaml', text)).findings.filter(f => f.detector === 'floating')).toEqual([]);
  const dir = mkdtempSync(join(tmpdir(), 'tour-519-')), file = join(dir, 'island.yaml');
  writeFileSync(file, text);
  const log = console.log, lines: string[] = [];
  console.log = (s: string) => lines.push(s);
  try { expect(await runTour([file, '--no-images', '--json'])).toBe(0); } finally { console.log = log; }
  expect(JSON.parse(lines[0]).findings.filter((f: { detector: string }) => f.detector === 'floating')).toEqual([]);
});

test('a room edge along a floor void is no hole in the envelope (#515)', () => {
  const text = (voids: string) => `house: T
floors:
  - id: upper
    z: 2.7
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [3, 4], outer: true}
      - {from: [0, 0], to: [0, 4], outer: true}
${voids}    rooms:
      - {key: gallery, name: Gallery, points: [[0, 0], [6, 0], [6, 4], [3, 4], [3, 3], [0, 3]]}
`;
  const edges = (t: string) => inspectHouse(load('', t), {}).findings.filter((f: any) => String(f.reason).includes('edge has no wall'));
  expect(edges(text('')).length).toBeGreaterThan(0);                                    // without the void, the open side is a hole
  expect(edges(text('    voids:\n      - {rect: [0, 3, 3, 4]}\n'))).toEqual([]);          // along the void: fine, with or without a railing
  expect(edges(text('    voids:\n      - {rect: [0, 3, 3, 4], guard: false}\n'))).toEqual([]);
});

test('a door standing in the hollow of a U-shaped sofa are not blocked (#526)', () => {
  const part = (at: number[], size: number[]) => ({ shape: 'box', material: 'a', at, size });
  const models = { usofa: { name: 'U sofa', category: 'Living', size: [3, 3, 0.8], materials: { a: { color: '#336699', role: 'fabric' } },
    parts: [part([0, -1.25, 0], [3, 0.5, 0.8]), part([-1.25, 0.25, 0], [0.5, 2.5, 0.8]), part([1.25, 0.25, 0], [0.5, 2.5, 0.8])] } };
  const house = load(fx('chairs.yaml')) as any;
  const f = house.floors[0];
  f.furniture = [{ ...f.furniture[0], id: 'sofa', uid: 'u-sofa', type: 'sofa', model: 'house:usofa', at: [4, 2.5], size: [3, 3, 0.8], z: 0 }];
  f.doors = [{ ...(f.doors[0] ?? {}), src: 'main.doors[0]', name: 'Door', hinge: [3.6, 3.6], free: [4.4, 3.6], opens: 'n', height: 2.1, swing: 80, uid: 'd1' }];
  const plain = structuredClone(house);
  house.models = models;
  const blocked = (h: any) => inspectHouse(h).findings.filter(x => x.detector === 'doors' && String(x.reason).includes('blocked')).length;
  expect(blocked(plain)).toBe(1);   // the plain box blocks the door
  expect(blocked(house)).toBe(0);
});

test('the seam between a room\'s own rects is no open edge (#536)', () => {
  const text = (rooms: string) => `house: T
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
${rooms}`;
  const edges = (t: string) => inspectHouse(load('', t), {}).findings.filter((f: any) => String(f.reason).includes('edge has no wall'));
  expect(edges(text('      - {key: hall, name: Hall, rects: [[0, 0, 3, 4], [3, 0, 6, 4]]}\n'))).toEqual([]);
});

test('a garden stair up to a deck at its top height reaches a floor (#539)', () => {
  const text = (deck: string) => `house: T
site:
  features:
${deck}floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms:
      - {key: hall, rects: [[0, 0, 6, 4]]}
    stairs:
      - {rect: [7, 0.5, 8, 3], up: s, rise: 1.0}
`;
  const reach = (t: string) => inspectHouse(load('', t), {}).findings.filter((f: any) => String(f.reason).includes('reaches no floor') || String(f.reason).includes('to no floor'));
  expect(reach(text('    - {type: deck, name: Porch, points: [[7, 3], [9, 3], [9, 5], [7, 5]], z: 0.8}\n')).length).toBe(0);
  expect(reach(text('    - {type: deck, name: Porch, points: [[7, 3], [9, 3], [9, 5], [7, 5]], z: 0.4}\n')).length).toBe(1);   // wrong height
});

test('a lamp standing on a shelf of a shelving unit is not clipping with it (#540)', () => {
  const text = (z: number) => `house: T
floors:
  - id: ground
    z: 0
    walls: [{from: [0, 0], to: [8, 0]}, {from: [8, 0], to: [8, 6]}, {from: [8, 6], to: [0, 6]}, {from: [0, 6], to: [0, 0]}]
    rooms: [{key: living, rects: [[0, 0, 8, 6]]}]
    furniture:
      - {id: shelves, type: box, model: bookshelf, at: [7.8, 2], size: [0.3, 1, 0.9]}
      - {id: lamp, type: box, model: table-lamp, name: Lamp, at: [7.8, 1.6], size: [0.3, 0.3, 0.4], z: ${z}}
`;
  const clips = (t: string) => inspectHouse(load('', t), {}).findings.filter((f: any) => f.detector === 'clipping');
  expect(clips(text(0.45))).toEqual([]);          // on a shelf inside the unit
  expect(clips(text(0)).length).toBe(1);          // on the floor inside it: really clipping
});

test('a roof without `floor:` sits on the house top floor even with a detached building listed after (#550)', () => {
  const text = `house: Roof default
site: {grade: 0, plot: [-6, -6, 20, 12], ground: grass, roofs: [{name: Roof, type: flat, pitch: 0}]}
floors:
  - id: ground
    z: 0
    height: 3.0
    walls: [{from: [0, 0], to: [8, 0], outer: true}, {from: [8, 0], to: [8, 6], outer: true}, {from: [8, 6], to: [0, 6], outer: true}, {from: [0, 6], to: [0, 0], outer: true}]
    rooms: [{key: hall, name: Hall, rects: [[0, 0, 8, 6]], floor: wood_floor}]
  - id: upper
    z: 3.2
    height: 2.6
    walls: [{from: [0, 0], to: [8, 0], outer: true}, {from: [8, 0], to: [8, 6], outer: true}, {from: [8, 6], to: [0, 6], outer: true}, {from: [0, 6], to: [0, 0], outer: true}]
    rooms: [{key: loft, name: Loft, rects: [[0, 0, 8, 6]], floor: wood_floor}]
  - id: shed
    building: Shed
    z: 0
    height: 2.4
    walls: [{from: [12, 0], to: [16, 0], outer: true}, {from: [16, 0], to: [16, 4], outer: true}, {from: [16, 4], to: [12, 4], outer: true}, {from: [12, 4], to: [12, 0], outer: true}]
    rooms: [{key: shedroom, name: Shed, rects: [[12, 0, 16, 4]], floor: concrete}]
`;
  const r = inspectHouse(load('x.yaml', text));
  expect(r.findings.filter(f => f.detector === 'surfaces' && /Loft is open to the sky/.test(f.reason))).toEqual([]);
});
