// Furniture from models: the Kenney kit, the model library (lib:<id> with model.json), a house's own
// .glb (facing), `type: import` with place and drop, and the built-in shapes.

import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Mesh } from '../src/geom/mesh.ts';
import { Materials, type Material } from '../src/geom/materials.ts';
import { buildThing, lampLink, LIB, TYPES, type ThingContext } from '../src/geom/furniture.ts';
import { roleOf } from '../src/geom/furniture-library.ts';
import { writeGlb } from '../src/export/glb.ts';
import type { House, Item } from '../src/core/spec.ts';
import { boundsOf, ROOT } from './site-ref.ts';

const mat = (name: string, color = '#808080'): Material => ({ key: 'm:' + name, name, color, rough: 0.5, metal: 0, alpha: 1, extras: {} });

/** A model 2 × 1 × 0.5 m whose front (a thin "glass" plate) faces -y, the glTF way. */
function frontModel(): Uint8Array {
  const m = new Mesh();
  m.box(-1, -0.5, 1, 0.5, 0, 0.5, mat('wood'));
  m.box(-0.5, -0.6, 0.5, -0.5, 0.1, 0.4, mat('glass'));
  return writeGlb([{ name: 'Thing', mesh: m }]);
}

/** A model whose file origin lies away from it (an object cut out of a bigger model, in its old frame). */
function offsetModel(): Uint8Array {
  const m = new Mesh();
  m.box(6, 2, 6.8, 2.041, 0.1, 0.86, mat('wood'));
  return writeGlb([{ name: 'Far', mesh: m }]);
}

function importModel(): Uint8Array {
  const a = new Mesh(); a.box(0, 0, 1, 1, 0, 1, mat('sofa_fabric'));
  const b = new Mesh(); b.box(0, 0, 0.5, 0.5, 0, 0.5, mat('oak'));
  const c = new Mesh(); c.box(0, 0, 0.2, 0.2, 0, 0.2, mat('oak'));
  return writeGlb([{ name: 'Sofa', mesh: a, loc: [2, 3, 0] }, { name: 'Table', mesh: b, loc: [5, 5, 0] }, { name: 'Speaker', mesh: c, loc: [0, 0, 1] }]);
}

const files: Record<string, Uint8Array> = {
  'own/front.glb': frontModel(),
  'own/far.glb': offsetModel(),
  'library:models/test-cabinet/model.glb': frontModel(),
  'library:models/test-cabinet/model.json': new TextEncoder().encode(JSON.stringify({ id: 'test-cabinet', size: [1.2, 0.5, 0.8], facing: 's', roles: { glass: 'fabric' }, default_materials: { frame: '#3355aa' } })),
  'things.glb': importModel(),
};
const readFile = async (p: string) => {
  if (files[p]) return files[p];
  if (p.startsWith('library:')) return new Uint8Array(await Bun.file(join(ROOT, 'library', p.slice(8))).arrayBuffer());
  throw new Error('no file ' + p);
};

const house = { defaults: { furniture: 'library' }, site: { grade: -0.3, roofs: [], outdoor: [] }, floors: [], materials: {} } as unknown as House;
const ctx = (over: Partial<ThingContext> = {}): ThingContext => ({ house, floor: null, z: 2.7, zBase: 0, ground: false, mats: new Materials(), readFile, ...over });
const item = (x: Partial<Item>): Item => ({ uid: 'ground:box:x', src: 'ground.furniture[0]', type: 'box', ...x });

describe('the Kenney kit', () => {
  test('is in library/kenney with its licence, one model per LIB type (or one of the library)', () => {
    expect(existsSync(join(ROOT, 'library/kenney/License.txt'))).toBe(true);
    for (const [, [model]] of Object.entries(LIB)) {
      const names = typeof model === 'string' ? [model] : [model(1.6, 2), model(0.9, 2)];
      // an appliance may be drawn from the model library (#880): `lib:<id>`
      for (const n of names) expect(existsSync(join(ROOT, n.startsWith('lib:') ? `library/models/${n.slice(4)}/model.glb` : `library/kenney/${n}.glb`))).toBe(true);
    }
  });

  test('a sofa is stretched to its size and painted by role', async () => {
    const { nodes } = await buildThing(item({ type: 'sofa', at: [1, 2], size: [2.4, 0.95], material: '#112233', rot: 90 }), ctx());
    const n = nodes[0];
    expect(n.name).toBe('Sofa');
    expect(n.extras).toEqual({ src: 'ground.furniture[0]', role: 'furniture', uid: 'ground:box:x' });
    const bb = n.mesh!.bounds()!;
    expect(bb.max[0] - bb.min[0]).toBeCloseTo(2.4, 5);
    expect(bb.max[1] - bb.min[1]).toBeCloseTo(0.95, 5);
    expect(bb.max[2] - bb.min[2]).toBeCloseTo(0.8, 5);
    expect([...n.mesh!.groups.keys()].map((m) => m.key)).toContain('#112233');
    const w = boundsOf(n);                                 // turned a quarter: the width runs north-south
    expect(w.max[1] - w.min[1]).toBeCloseTo(2.4, 5);
    expect(w.min[2]).toBeCloseTo(2.7, 5);
  });

  test('style simple keeps the built-in shape', async () => {
    const { nodes } = await buildThing(item({ type: 'sofa', style: 'simple' }), ctx());
    expect([...nodes[0].mesh!.groups.keys()].map((m) => m.key)).toContain('cushion');
  });

  test('material names give roles', () => {
    expect(roleOf('carpet.001', null)).toBe('fabric');
    expect(roleOf('woodDark', null)).toBe('frame_dark');
    expect(roleOf('plant', null)).toBe('plant');
    expect(roleOf('whatever', null)).toBe('frame');
    expect(roleOf('glass', { roles: { glass: 'fabric' } })).toBe('fabric');
  });
});

describe('models of the house and the library', () => {
  test('an own .glb: facing s is turned so its front faces north', async () => {
    const { nodes } = await buildThing(item({ model: 'own/front.glb', size: [2, 1, 0.5] }), ctx({ z: 0 }));
    const glass = [...nodes[0].mesh!.groups.values()].find((g) => g.material.key === 'glass')!;
    const ys = glass.pos.filter((_, i) => i % 3 === 1);
    expect(Math.min(...ys)).toBeGreaterThan(0.3);          // the front plate is on the north side now
    const { nodes: n2 } = await buildThing(item({ model: 'own/front.glb', size: [2, 1, 0.5], facing: 'n' }), ctx({ z: 0 }));
    const g2 = [...n2[0].mesh!.groups.values()].find((g) => g.material.key === 'glass')!;
    expect(Math.max(...g2.pos.filter((_, i) => i % 3 === 1))).toBeLessThan(-0.3);
  });

  test("an own .glb: the object's origin is the file's, its size rounded to the millimetre is its own", async () => {
    // the model's box is x 6..6.8, y 2..2.041, z 0.1..0.86 in the file; the house file has it rounded
    const { nodes } = await buildThing(item({ model: 'own/far.glb', facing: 'n', keep_materials: true, at: [6.4, 2.0205], size: [0.8, 0.041, 0.76], z: 0.1 }), ctx({ z: 0 }));
    const n = nodes[0];
    expect(n.loc![0]).toBeCloseTo(0, 3);                    // the file's origin, where it was
    expect(n.loc![1]).toBeCloseTo(0, 3);
    expect(n.loc![2]).toBeCloseTo(0, 3);
    const bb = n.mesh!.bounds()!;                              // the mesh in the file's own coordinates
    expect(bb.min[0]).toBeCloseTo(6, 3);
    expect(bb.min[1]).toBeCloseTo(2, 3);
    expect(bb.max[1]).toBeCloseTo(2.041, 4);
    expect(bb.min[2]).toBeCloseTo(0.1, 3);
    // turned: the origin turns with it
    const { nodes: t } = await buildThing(item({ model: 'own/far.glb', facing: 'n', keep_materials: true, at: [0, 0], size: [0.8, 0.041, 0.76], rot: 90 }), ctx({ z: 0 }));
    expect(t[0].loc![0]).toBeCloseTo(2.0205, 3);
    expect(t[0].loc![1]).toBeCloseTo(-6.4, 3);
  });

  test('viewer keys (role, upper, shell, ceiling) go into the object as they are', async () => {
    const { nodes } = await buildThing(item({ model: 'own/front.glb', role: 'stairs', upper: 2, shell: 1, stretch: 1.9 }), ctx({ z: 0 }));
    expect(nodes[0].extras).toMatchObject({ role: 'stairs', upper: 2, shell: 1, stretch: 1.9 });
    // a lamp's own fitting answers for its light; a sliding door keeps its slide
    const { nodes: f } = await buildThing(item({ model: 'own/front.glb', keep_materials: true, lamp: 'light.hall' }), ctx({ z: 0 }));
    expect(f[0].extras!.entity_id).toBe('light.hall');
    expect(f[0].extras!.kind).toBeUndefined();
    const { nodes: d } = await buildThing(item({ model: 'own/front.glb', entity: 'binary_sensor.door', kind: 'slide', slide: -0.9 }), ctx({ z: 0 }));
    expect(d[0].extras).toMatchObject({ kind: 'slide', slide: -0.9 });
    const { nodes: n2 } = await buildThing(item({ type: 'table' }), ctx({ z: 0 }));
    expect(n2[0].extras!.role).toBe('furniture');
    expect(n2[0].extras!.upper).toBeUndefined();
  });

  test('an item\'s `lamp:` is a light link when it is a light entity id, else the paint of the lamp role', async () => {
    const colours = (m: Mesh) => [...m.groups.keys()].map((k) => k.color).sort();
    const { nodes: link } = await buildThing(item({ model: 'lampRoundFloor', lamp: 'light.reading' }), ctx({ z: 0 }));   // a kit model, no keep_materials
    expect(link[0].extras!.entity_id).toBe('light.reading');
    const { nodes: paint } = await buildThing(item({ model: 'lampRoundFloor', lamp: '#ff0000' }), ctx({ z: 0 }));
    expect(paint[0].extras!.entity_id).toBeUndefined();
    const { nodes: named } = await buildThing(item({ model: 'lampRoundFloor', lamp: 'brass' }), ctx({ z: 0 }));
    expect(named[0].extras!.entity_id).toBeUndefined();
    expect(lampLink('light.hall')).toBe('light.hall');
    expect(lampLink('#ff0000')).toBeNull();
    expect(lampLink('porcelain')).toBeNull();
    expect(lampLink('switch.hall')).toBeNull();
    expect(lampLink(undefined)).toBeNull();
    // a link is not paint: the lamp role keeps its default, with or without it
    const { nodes: plain } = await buildThing(item({ model: 'lampRoundFloor' }), ctx({ z: 0 }));
    expect(JSON.stringify(colours(link[0].mesh!))).toBe(JSON.stringify(colours(plain[0].mesh!)));
    expect(JSON.stringify(colours(paint[0].mesh!))).not.toBe(JSON.stringify(colours(plain[0].mesh!)));
  });

  test('lib:<id> takes model.json size, roles and default materials', async () => {
    const { nodes } = await buildThing(item({ model: 'lib:test-cabinet', fabric: '#aa0000' }), ctx({ z: 0 }));
    const bb = nodes[0].mesh!.bounds()!;
    expect([bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]].map((v) => +v.toFixed(5))).toEqual([1.2, 0.5, 0.8]);
    const keys = [...nodes[0].mesh!.groups.keys()].map((m) => m.key).sort();
    expect(keys).toEqual(['#3355aa', '#aa0000']);          // wood -> frame (the model's default), glass -> fabric (the item's)
  });

  // #987: a size of two numbers gives width and depth; the height stays the model's, not the type's catalogue height
  test('lib:<id> with a size of two numbers keeps its model\'s height: a rug and a cabinet', async () => {
    const dims = async (x: Partial<Item>) => { const b = (await buildThing(item(x), ctx({ z: 0 }))).nodes[0].mesh!.bounds()!; return [0, 1, 2].map((k) => +(b.max[k] - b.min[k]).toFixed(3)); };
    expect(await dims({ type: 'rug', model: 'lib:rug-runner', size: [3, 0.9] })).toEqual([3, 0.9, 0.012]);
    expect(await dims({ type: 'rug', model: 'lib:rug-runner', size: [3, 0.9, 0.02] })).toEqual([3, 0.9, 0.02]);
    expect(await dims({ type: 'sideboard', model: 'lib:test-cabinet', size: [1.6, 0.45] })).toEqual([1.6, 0.45, 0.8]);
    expect(await dims({ type: 'sideboard', model: 'lib:test-cabinet', size: [1.6] })).toEqual([1.6, 0.5, 0.8]);
    expect(await dims({ type: 'sideboard', model: 'lib:test-cabinet' })).toEqual([1.2, 0.5, 0.8]);
    // what the checks measure says the same
    const { bodyOf } = await import('../src/geom/clearance.ts');
    const body = bodyOf(item({ type: 'rug', model: 'lib:rug-runner', at: [0, 0], size: [3, 0.9] }), 'furniture', 'main')!;
    expect(body.size).toEqual([3, 0.9, 0.012]);
  });

  test('a missing model file says which', async () => {
    await expect(buildThing(item({ model: 'nope.glb' }), ctx())).rejects.toThrow('nope.glb');
  });

  test('an unknown type says which', async () => {
    await expect(buildThing(item({ type: 'spaceship' }), ctx())).rejects.toThrow("unknown furniture type 'spaceship'");
  });
});

describe('type: import', () => {
  test('every object as it is, with uids and src, place and drop', async () => {
    const it = item({ uid: 'imp', src: 'ground.furniture[3]', type: 'import', model: 'things.glb', drop: ['Table'],
      place: { Sofa: { move: [1, 0], rot: 90, entity: 'media_player.tv', kind: 'tv' } } });
    const { nodes, exterior } = await buildThing(it, ctx({ z: 2.7 }));
    expect(exterior).toBeUndefined();
    expect(nodes.map((n) => n.name).sort()).toEqual(['Sofa', 'Speaker']);
    const sofa = nodes.find((n) => n.name === 'Sofa')!;
    expect(sofa.extras).toMatchObject({ src: 'ground.furniture[3] "Sofa"', uid: 'imp/sofa', entity_id: 'media_player.tv', kind: 'tv' });
    const bb = boundsOf(sofa);
    // the 1 × 1 box at (2..3, 3..4) turned about its middle (2.5, 3.5) and moved 1 m east
    expect(bb.min.map((v) => +v.toFixed(5))).toEqual([3, 3, 2.7]);
    expect(bb.max.map((v) => +v.toFixed(5))).toEqual([4, 4, 3.7]);
    const sp = boundsOf(nodes.find((n) => n.name === 'Speaker')!);
    expect(sp.min[2]).toBeCloseTo(3.7, 5);
  });

  test('a name that is not in the model is an error', async () => {
    await expect(buildThing(item({ type: 'import', model: 'things.glb', drop: ['Bed'] }), ctx())).rejects.toThrow('no object "Bed"');
  });

  test('exterior: true goes to the outside view', async () => {
    const r = await buildThing(item({ type: 'import', model: 'things.glb', exterior: true }), ctx());
    expect(r.nodes).toEqual([]);
    expect(r.exterior!.length).toBe(3);
  });
});

describe('built-in shapes', () => {
  test.each(Object.keys(TYPES))('%s builds', async (t) => {
    const extra: Partial<Item> = t === 'parts' ? { parts: [{ box: [0, 0, 1, 1, 0, 1] }, { cyl: [0, 0, 0.2, 0, 1] }, { ball: [0, 0, 1, 0.3] }] }
      : t === 'stones' ? { points: [[0, 0], [1, 1]] } : {};
    const r = await buildThing(item({ type: t, style: 'simple', at: [1, 1], ...extra }), ctx({ ground: true }));
    const n = [...r.nodes, ...(r.exterior ?? [])][0];
    expect(n.mesh!.empty).toBe(false);
    expect(n.extras!.role).toBe('ground_item');
    for (const g of n.mesh!.groups.values()) for (const v of g.pos) expect(Number.isFinite(v)).toBe(true);
  });

  test('pergolas go to the outside view unless exterior: false', async () => {
    expect((await buildThing(item({ type: 'pergola' }), ctx())).exterior!.length).toBe(1);
    expect((await buildThing(item({ type: 'pergola', exterior: false }), ctx())).nodes.length).toBe(1);
  });

  test('a device passes its entity and data on', async () => {
    const { nodes } = await buildThing(item({ type: 'washer', entity: 'binary_sensor.washer', remaining: 'sensor.left', other: 1 }), ctx());
    expect(nodes[0].extras).toEqual({ src: 'ground.furniture[0]', role: 'furniture', uid: 'ground:box:x', entity_id: 'binary_sensor.washer', kind: 'running', remaining: 'sensor.left' });
  });
});

describe('viewer keys and a type\'s own options', () => {
  test('a kitchen\'s `upper: true` (wall cabinets) is not the viewer\'s cut flag', async () => {
    for (const style of ['simple', 'library']) {
      for (const upper of [true, 1, 2]) {
        const { nodes } = await buildThing(item({ type: 'kitchen', size: [2.4, 0.6], upper, style }), ctx());
        for (const n of nodes) expect((n.extras ?? {}).upper).toBeUndefined();
      }
    }
  });
  test('the viewer key still passes on for other things', async () => {
    const { nodes } = await buildThing(item({ type: 'box', size: [1, 1, 1], upper: 1 }), ctx());
    expect(nodes[0].extras?.upper).toBe(1);
  });
});

describe('a .glb within 0.5 mm of its own size', () => {
  test('is taken as that size; 0.55 mm off is not', async () => {
    const own = async (extra: number) => {
      const { nodes } = await buildThing(item({ model: 'own/front.glb', size: [2 + extra, 1, 0.5] }), ctx({ z: 0 }));
      return boundsOf(nodes[0]);
    };
    const b0 = await own(0), b1 = await own(0.00055);
    expect(b1.max[0] - b1.min[0]).not.toBeCloseTo(b0.max[0] - b0.min[0], 6);
  });
});
