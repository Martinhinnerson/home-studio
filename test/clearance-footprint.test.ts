// #529 · library models (GLB, `lib:<id>`) have a floor footprint in the library's metadata, so the synchronous clipping,
// door, walkway, seat and appliance checks see a U-shaped sofa as a U, not as its bounding box.
import { expect, test } from 'bun:test';
import type { Item } from '../src/core/spec.ts';
import { Mesh } from '../src/geom/mesh.ts';
import { writeGlb } from '../src/export/glb.ts';
import { bodyOf, comparePair, type Body } from '../src/geom/clearance.ts';
import { kitFootprint, libraryFootprint, meshFootprint, type ModelFootprint } from '../src/geom/footprint.ts';
import { footprintOfGlb } from '../tools/library/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { assess } from '../src/core/feasibility-checks.ts';

const M = { key: 'm', name: 'Fabric', color: '#888888', rough: 1, metal: 0, alpha: 1, extras: {} };
/** A 3 x 2 m U-shaped sofa as a model file draws it (facing s, the glTF way): arms 0.7 m wide, its back along +y. */
function uSofa(): Mesh {
  const m = new Mesh();
  m.box(0, 0, 0.7, 2, 0, 0.8, M);
  m.box(2.3, 0, 3, 2, 0, 0.8, M);
  m.box(0.7, 1.4, 2.3, 2, 0, 0.8, M);
  m.box(0.2, 0.2, 2.8, 1.8, 1.5, 1.6, M);      // a shelf high above: not in the way
  return m;
}
const glbFootprint = footprintOfGlb(writeGlb([{ name: 'u', mesh: uSofa() }], { generator: 'test' }), 'u')!;
const fps = (facing = 's'): ((model: string) => ModelFootprint | undefined) => (model) => (model === 'lib:u' ? { boxes: glbFootprint, facing } : undefined);
const item = (o: Record<string, unknown>) => ({ uid: String(o.id), src: 'main.furniture[0]', type: 'box', ...o }) as unknown as Item;
const body = (o: Record<string, unknown>, facing?: string): Body => bodyOf(item(o), 'furniture', 'main', { footprints: fps(facing) })!;
const SOFA = { id: 'sofa', type: 'sofa', model: 'lib:u', at: [0, 0], size: [3, 2, 0.8] };

test('a GLB model\'s footprint: its plan below 1.2 m, as a few boxes; a plain box has none', () => {
  expect(glbFootprint.length).toBeGreaterThanOrEqual(3);
  expect(glbFootprint.length).toBeLessThanOrEqual(4);
  const area = glbFootprint.reduce((t, [x0, y0, x1, y1]) => t + (x1 - x0) * (y1 - y0), 0);
  expect(Math.abs(area * 6 - (1.4 * 2 + 1.6 * 0.6))).toBeLessThan(0.3);      // the U's area, within the 10 cm grid
  const box = new Mesh();
  box.box(0, 0, 2, 1, 0, 0.8, M);
  expect(meshFootprint(box)).toBeNull();
  // the same mesh always gives the same boxes
  expect(footprintOfGlb(writeGlb([{ name: 'u', mesh: uSofa() }], { generator: 'test' }), 'u')).toEqual(glbFootprint);
});

test('a table inside a U-shaped GLB sofa does not clip; one on its arm does', () => {
  const sofa = body(SOFA);
  expect(sofa.parts?.length).toBe(glbFootprint.length);
  // facing s: turned half round, so the back is south (y -1..-0.4) and the opening north; the arms at x ±(0.8..1.5)
  const inside = body({ id: 'table', type: 'table', at: [0, 0.3], size: [1, 0.8, 0.45] });
  expect(comparePair(sofa, inside)).toBeNull();
  const onArm = body({ id: 'table', type: 'table', at: [1.2, 0.3], size: [0.5, 0.5, 0.45] });
  expect(comparePair(sofa, onArm)?.kind).toBe('collision');
  const onBack = body({ id: 'table', type: 'table', at: [0, -0.8], size: [0.5, 0.3, 0.45] });
  expect(comparePair(sofa, onBack)?.kind).toBe('collision');
  // a model facing n is not turned: its back is north, so that table stands in the open side
  expect(comparePair(body(SOFA, 'n'), onBack)).toBeNull();
  // turned a quarter (rot 90): the arms run east-west at y ±(0.8..1.5)
  const turned = body({ ...SOFA, rot: 90 });
  expect(comparePair(turned, body({ id: 't', type: 'table', at: [-0.3, 0], size: [0.6, 0.8, 0.45] }))).toBeNull();
  expect(comparePair(turned, body({ id: 't', type: 'table', at: [0, 1.2], size: [0.4, 0.4, 0.45] }))?.kind).toBe('collision');
});

// a 6 x 4 m room, the library's own corner sofa (lib:sofa-jattebo, 3.03 x 2.27 m, its chaise open to the north)
const room = (furniture: string) => {
  const l = loadHouse(`house: Footprints
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 6, 4]]}
    furniture:
      - {id: sofa, type: sofa, name: Sofa, model: "lib:sofa-jattebo", at: [3, 1.5]}
${furniture}`, { lenient: true });
  expect(l.problems).toEqual([]);
  return l.house;
};

test('the library index carries the corner sofa\'s footprint and size, and the inspect tour uses them', () => {
  expect(libraryFootprint('lib:sofa-jattebo')?.boxes.length).toBeGreaterThan(1);
  expect(libraryFootprint('lib:armchair-oak')?.boxes).toEqual([]);
  const clips = (furniture: string) => inspectHouse(room(furniture)).findings.filter(f => f.detector === 'clipping' && f.ids.includes('table'));
  // the open corner of the sofa: x 2.17..3.54, y 1.35..2.64
  expect(clips('      - {id: table, type: table, name: Table, at: [2.85, 2.0], size: [0.8, 0.6, 0.45]}\n')).toEqual([]);
  expect(clips('      - {id: table, type: table, name: Table, at: [4.0, 2.0], size: [0.6, 0.6, 0.45]}\n')).toHaveLength(1);
});

test('an appliance door opening into the sofa\'s open corner is free; over its arm it is not', () => {
  const blocked = (x: number) => assess(room(`      - {id: washer, type: washer, at: [${x}, 2.95], size: [0.6, 0.6, 0.85], rot: 180}\n`)).appliances.filter(a => a.item === 'washer');
  expect(blocked(2.85)).toEqual([]);
  expect(blocked(4.0).map(a => a.by.map(h => h.id))).toEqual([['sofa']]);
});

// #530 · the Kenney kit's models: library/kenney/footprints.json is what the kit's files give, and clearance uses it.
test('the kit footprints in library/kenney/footprints.json are what the .glb files give (run bun run library:build)', async () => {
  const { kenneyFootprints, kenneyJson, KENNEY } = await import('../tools/library/build.ts');
  const now = await kenneyFootprints();
  expect(await Bun.file(`${KENNEY}/footprints.json`).text()).toBe(kenneyJson(now));
  expect(Object.keys(now)).toContain('loungeDesignSofaCorner');
  for (const [name, m] of Object.entries(now)) expect([name, kitFootprint(name)?.boxes]).toEqual([name, m.footprint]);
  expect(kitFootprint('table')).toBeUndefined();                       // a table top fills its box: the box stands
});

test('a kit corner sofa is an L: something in its notch does not collide, the same in its arm does', () => {
  const sofa = { id: 'k', type: 'sofa', model: 'loungeDesignSofaCorner', at: [0, 0], size: [2, 2, 0.8] };
  const kit = bodyOf(item(sofa), 'furniture', 'main')!;
  expect(kit.parts?.length).toBe(2);
  const small = (id: string, at: number[]) => bodyOf(item({ id, type: 'box', at, size: [0.4, 0.4, 0.5] }), 'furniture', 'main')!;
  expect(comparePair(kit, small('a', [0.7, 0.7]))).toBeNull();           // the notch (+x, +y: the kit turns its models half round)
  expect(comparePair(kit, small('b', [-0.7, -0.7]))?.kind).toBe('collision');
  expect(comparePair(kit, small('c', [-0.7, 0.7]))?.kind).toBe('collision');
  // a kit model with a full box (the default sofa) stays its box; `facing` does not turn kit models
  expect(bodyOf(item({ id: 'p', type: 'sofa', model: 'loungeDesignSofa', at: [0, 0], size: [2, 1, 0.8] }), 'furniture', 'main')!.parts).toBeUndefined();
  expect(bodyOf(item({ ...sofa, facing: 'e' }), 'furniture', 'main')!.parts).toEqual(kit.parts);
});
