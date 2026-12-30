// #994: what Paint colours on each thing, and that the key it writes really changes the drawn thing.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { modelData, ownModelData, paintKeys, paintParts, wholePiece } from '../src/core/paint-parts.ts';
import { HouseDocument } from '../src/core/document.ts';
import { applyCommands } from '../src/app/commands.ts';
import { normalize } from '../src/core/normalize.ts';
import { paint } from '../src/core/ops/paint.ts';
import { unpaint } from '../src/core/piece-from-item.ts';
import { validate } from '../src/core/validate.ts';
import { FEATURE_TYPES } from '../src/core/site-features.ts';
import { buildFeature } from '../src/geom/site-features.ts';
import { buildThing, LIB, TYPES } from '../src/geom/furniture.ts';
import { load } from '../src/geom/furniture-library.ts';
import { Materials } from '../src/geom/materials.ts';
import modelIndex from '../library/models/index.json';
import { paintPartsJson } from '../tools/library/paint-parts.ts';

const ROOT = join(import.meta.dir, '..'), LIBRARY = join(ROOT, 'library'), RED = '#c0392b';
const readFile = async (p: string) => new Uint8Array(await Bun.file(join(LIBRARY, p.replace('library:', ''))).arrayBuffer());
const plain = { defaults: { furniture: 'library' }, site: { grade: 0, roofs: [], outdoor: [] }, floors: [], materials: {}, models: {} } as any;

/** The colours a thing is drawn with, each with how many corners. */
async function drawn(it: any, house: any = plain): Promise<Record<string, number>> {
  const mats = new Materials(house.materials);
  const r = await buildThing({ uid: 'g:a:b', src: 'g.furniture[0]', at: [0, 0], ...it }, { house, floor: null, z: 0, zBase: 0, ground: false, mats, readFile } as any);
  const out: Record<string, number> = {};
  for (const n of [...r.nodes, ...(r.exterior ?? [])]) for (const m of [n.mesh, ...(n.children ?? []).map((c) => c.mesh)]) for (const [mat, g] of m?.groups ?? []) out[mat.color] = (out[mat.color] ?? 0) + g.pos.length;
  return out;
}
async function changes(it: any, house: any = plain): Promise<boolean> {
  const main = paintParts(it, { models: house.models, style: house.defaults?.furniture })[0]!;
  const before = await drawn({ ...it, ...(main.also ?? {}) }, house), after = await drawn({ ...it, ...paintKeys(main, RED) }, house);
  return JSON.stringify(before) !== JSON.stringify(after) && Object.keys(after).some((c) => c === RED || !(c in before));
}

const EXTRA: Record<string, object> = { stones: { points: [[0, 0], [1, 1]] }, parts: { parts: [{ box: [0, 0, 1, 1, 0, 1] }] }, kitchen_unit: { unit: 'base_door' }, tree: { r: 1.3 } };
const NONE = ['tv', 'lamppost'];

describe('every type', () => {
  test('of the kit, and every built-in shape, changes colour with the key Paint writes', async () => {
    for (const style of ['library', 'simple']) {
      const house = { ...plain, defaults: { furniture: style } };
      for (const type of Object.keys(TYPES)) {
        const it = { type, ...EXTRA[type] }, parts = paintParts(it, { style });
        if (NONE.includes(type) || (type === 'plant' && style === 'simple')) { expect([type, parts]).toEqual([type, []]); continue; }
        expect([style, type, parts[0]?.key]).toEqual([style, type, 'material']);
        expect([style, type, await changes(it, house)]).toEqual([style, type, true]);
      }
    }
    expect(Object.keys(LIB).every((t) => t in TYPES)).toBe(true);
  }, 30_000);

  test('`now` is what the main part is drawn with, for every type', async () => {
    for (const style of ['library', 'simple']) for (const type of Object.keys(TYPES)) {
      const it = { type, ...EXTRA[type] }, main = paintParts(it, { style })[0];
      if (!main) continue;
      const house = { ...plain, defaults: { furniture: style } };
      expect([style, type, await drawn({ ...it, material: main.now }, house)]).toEqual([style, type, await drawn(it, house)]);
    }
  }, 30_000);

  test('a part key wins over `material`, so that key is written', async () => {
    const cases: [object, string][] = [
      [{ type: 'sofa', fabric: 'fabric_warm' }, 'fabric'], [{ type: 'bed', frame: 'walnut', bedding: 'white' }, 'frame'], [{ type: 'table', legs: 'black' }, 'legs'],
      [{ type: 'toilet', bedding: 'white' }, 'bedding'], [{ type: 'fridge', soft_metal: 'grey' }, 'soft_metal'], [{ type: 'sofa', metal: 'brass' }, 'material'],
      [{ type: 'box', model: 'pillowBlue' }, 'fabric'], [{ type: 'box', model: 'loungeDesignSofa' }, 'fabric'], [{ type: 'box', model: 'kitchenCabinetUpperDouble' }, 'material'],
      [{ type: 'box', model: 'kitchenCabinetUpperDouble', frame: 'black' }, 'frame'], [{ type: 'box', model: 'kitchenFridge' }, 'soft_metal'],
    ];
    for (const [it, key] of cases) {
      expect([it, paintParts(it as any)[0]!.key]).toEqual([it, key]);
      expect([it, await changes(it)]).toEqual([it, true]);
    }
  });

  test('parts and their words', () => {
    const say = (it: object) => paintParts(it as any).map((p) => `${p.label}: ${p.key} = ${p.now}`);
    expect(say({ type: 'box', model: 'kitchenCabinetUpperDouble', frame: 'kitchen_blue', metal: 'brass' })).toEqual(['Fronts: frame = kitchen_blue', 'Handles: metal = brass']);
    expect(say({ type: 'sofa' })).toEqual(['Fabric: material = fabric', 'Legs: metal = black']);
    expect(say({ type: 'sofa', legs: 'oak' })).toEqual(['Fabric: material = fabric', 'Legs: legs = oak']);
    expect(say({ type: 'bed' })).toEqual(['Frame: material = oak', 'Bedding: soft = bedding', 'Blanket: fabric = fabric_light', 'Metal: metal = steel']);
    expect(say({ type: 'kitchen_unit', unit: 'base_drawers' })).toEqual(['Fronts: material = cabinet', 'Worktop: worktop = worktop', 'Body: frame = cabinet', 'Handles: metal = steel']);
    expect(say({ type: 'kitchen_unit', unit: 'worktop' })).toEqual(['Worktop: worktop = worktop']);
    expect(say({ type: 'import', model: 'models/a.glb' })).toEqual([]);
    expect(say({ type: 'parts', parts: [{ box: [0, 0, 1, 1, 0, 1], material: 'oak' }] })).toEqual([]);
    expect(say({ type: 'bush', greens: ['hedge', 'leaves'] })).toEqual([]);
  });

  test('a lamp shade that names its light is left alone', () => {
    const it = { type: 'box', model: 'lampSquareTable' };
    expect(paintParts(it).map((p) => p.key)).toEqual(['metal', 'lamp']);
    expect(paintParts({ ...it, lamp: 'light.desk' }).map((p) => p.key)).toEqual(['metal']);
    expect(paintParts({ type: 'box', model: 'lib:lamp-tube', lamp: 'light.desk' })).toEqual([]);
  });
});

test('on what grows `plant` says which plant it is, on other things it is the leaves\' colour (#1014)', async () => {
  const model = 'lib:' + (modelIndex.models as unknown as { id: string; roles?: Record<string, string>; keep_materials?: boolean }[]).find((m) => !m.keep_materials && Object.values(m.roles ?? {}).includes('plant') && Object.values(m.roles!).some((r) => r !== 'plant'))!.id;
  const bush = { type: 'bush', model }, named = { ...bush, plant: 'syringa-vulgaris' }, box = { type: 'box', model };
  expect(await drawn(named)).toEqual(await drawn(bush));
  expect(paintParts(named)).toEqual(paintParts(bush));
  for (const keep of [undefined, true, false, 'painted']) expect([keep, paintParts({ ...named, keep_materials: keep }).filter((p) => p.key === 'plant' || p.unseen)]).toEqual([keep, []]);
  expect(paintParts(box).some((p) => p.key === 'plant' || p.part === 'plant')).toBe(true);
  expect(await drawn({ ...box, plant: RED })).not.toEqual(await drawn(box));
  const doc = HouseDocument.parse(`house: T\nfloors: [{id: g, z: 0, walls: [], furniture: [{type: box, id: pot, model: "${model}", at: [1, 1]}]}]\nsite: {outdoor: [{type: bush, id: lilac, model: "${model}", at: [5, 5], plant: syringa-vulgaris}]}\n`);
  const set = (id: string, plant: string) => applyCommands(doc, [{ op: 'item.set', id, plant }] as any);
  set('pot', '#3f7a3a');
  expect((doc.raw().floors[0].furniture[0] as any).plant).toBe('#3f7a3a');
  expect(() => set('pot', 'syringa-vulgaris')).toThrow(/plant is for a tree, bush/);
  expect(() => set('lilac', '#3f7a3a')).toThrow(/plant's id/);
  paint(doc, { target: 'lilac', material: RED });
  expect((doc.raw().site.outdoor[0] as any).plant).toBe('syringa-vulgaris');
  unpaint(doc, ['site', 'outdoor', 0]);
  expect((doc.raw().site.outdoor[0] as any).plant).toBe('syringa-vulgaris');
  expect(validate(doc.raw())).toEqual([]);
});

/** The parts of a thing that are offered but look the same whichever of two colours they get. */
async function without(it: any, house: any = plain): Promise<string[]> {
  const out: string[] = [];
  for (const p of paintParts(it, { models: house.models, style: house.defaults?.furniture })) {
    const [a, b] = [await drawn({ ...it, ...paintKeys(p, RED) }, house), await drawn({ ...it, ...paintKeys(p, '#2b6fc0') }, house)];
    if (JSON.stringify(a) === JSON.stringify(b)) out.push(p.part);
  }
  return out;
}

test('every part that is offered changes what is drawn, on every type', async () => {
  for (const style of ['library', 'simple']) for (const type of Object.keys(TYPES)) {
    const it = { type, ...EXTRA[type] };
    expect([style, type, await without(it, { ...plain, defaults: { furniture: style } })]).toEqual([style, type, []]);
  }
}, 60_000);

test('every part that is offered changes what is drawn, on every kit and library model, in its own colours or painted', async () => {
  for (const model of Object.keys(JSON.parse(readFileSync(join(LIBRARY, 'paint-parts.json'), 'utf8')))) for (const keep of [undefined, false, true, 'painted']) {
    const it = { type: 'box', model, ...(keep === undefined ? {} : { keep_materials: keep }) };
    expect([model, keep, await without(it)]).toEqual([model, keep, []]);
  }
  // painted all the same, a tap's hose is what its material's role says, not the key it has in the model's own colours
  expect(paintParts({ type: 'box', model: 'lib:garden-tap', keep_materials: false }).map((p) => p.key).sort()).toEqual(['metal', 'plant']);
}, 120_000);

describe('models', () => {
  test('the list of parts is what the models have (bun run library:build)', () => {
    expect(readFileSync(join(LIBRARY, 'paint-parts.json'), 'utf8')).toBe(paintPartsJson());
  }, 30_000);

  const kit = readdirSync(join(LIBRARY, 'kenney')).filter((f) => f.endsWith('.glb')).map((f) => f.slice(0, -4));
  const lib = readdirSync(join(LIBRARY, 'models')).filter((d) => existsSync(join(LIBRARY, 'models', d, 'model.glb'))).map((d) => 'lib:' + d);
  for (const [name, list] of [['kit', kit], ['library', lib]] as const) test(`every ${name} model changes colour`, async () => {
    expect(list.length).toBeGreaterThan(100);
    for (const model of list) {
      const parts = paintParts({ type: 'box', model });
      if (/lib:lamp-/.test(model) && !parts.length) continue;             // a lamp that is all glow (#995)
      expect([model, parts.length > 0]).toEqual([model, true]);
      expect([model, await changes({ type: 'box', model })]).toEqual([model, true]);
    }
  }, 60_000);

  test('a model that keeps its own materials gets the mark, and says its own colours', () => {
    const chair = paintParts({ type: 'armchair', model: 'lib:armchair-oak' });
    expect(chair[0]).toEqual({ part: 'fabric', label: 'Fabric', key: 'fabric', now: '#e2dbcc', also: { keep_materials: 'painted' } });
    expect(paintKeys(chair[0]!, RED)).toEqual({ fabric: RED, keep_materials: 'painted' });
    // a colour that never showed stays as it is; once marked, nothing more than the part's key is written
    expect(paintKeys(paintParts({ type: 'armchair', model: 'lib:armchair-oak', material: 'grey' })[0]!, RED)).toEqual({ fabric: RED, keep_materials: 'painted' });
    expect(paintKeys(paintParts({ type: 'armchair', model: 'lib:armchair-oak', fabric: 'grey', keep_materials: 'painted' })[0]!, RED)).toEqual({ fabric: RED });
    expect(paintKeys(paintParts({ type: 'armchair', model: 'lib:armchair-oak', keep_materials: false })[0]!, RED)).toEqual({ material: RED });
    expect(paintParts({ type: 'armchair', model: 'lib:armchair-wing' })[0]!.also).toBeUndefined();
  });

  test('a file of the house\'s own: one part until it is read', async () => {
    expect(paintKeys(paintParts({ type: 'box', model: 'models/a.glb' })[0]!, RED)).toEqual({ material: RED });
    expect(paintKeys(paintParts({ type: 'box', model: 'models/a.glb', keep_materials: true })[0]!, RED)).toEqual({ frame: RED, keep_materials: 'painted' });
    const data = ownModelData(await load('loungeDesignSofa', readFile));
    expect(paintParts({ type: 'box', model: 'models/a.glb', keep_materials: true }, { model: data }).map((p) => p.key)).toEqual(['fabric', 'metal']);
  });

  test('a house model: its own parts, and nothing when it is gone', async () => {
    const house = normalize({ house: 'T', floors: [{ id: 'g', z: 0, walls: [], rooms: [] }], models: { crate: { name: 'Crate', category: 'Storage', size: [1, 1, 1], materials: { side: { color: '#123456', role: 'fabric' }, rim: { color: '#abcdef', role: 'metal' } },
      parts: [{ shape: 'box', at: [0, 0, 0], size: [1, 1, 0.9], material: 'side' }, { shape: 'box', at: [0, 0, 0.9], size: [1, 1, 0.1], material: 'rim' }] } } } as any);
    const it = { type: 'box', model: 'house:crate' };
    expect(paintParts(it, { models: house.models }).map((p) => [p.part, p.key, p.now, p.also])).toEqual([['fabric', 'material', '#123456', undefined], ['metal', 'metal', '#abcdef', undefined]]);
    expect(await changes(it, house)).toBe(true);
    expect(paintParts({ ...it, model: 'house:gone' }, { models: house.models })).toEqual([]);
    expect(modelData('no-such-model')).toBeUndefined();
  });
});

describe('the example houses', () => {
  const files = readdirSync(join(ROOT, 'examples')).map((d) => join(ROOT, 'examples', d, 'house.yaml')).filter(existsSync);
  test('every component and every piece that uses one is painted on the piece, over the component', async () => {
    let n = 0;
    for (const f of files) {
      const raw = parse(readFileSync(f, 'utf8')), materials = raw.materials ?? {};
      const pieces: any[] = [...(raw.floors ?? []).flatMap((fl: any) => fl.furniture ?? []), ...(raw.site?.outdoor ?? [])];
      for (const [id, def] of Object.entries<any>(raw.components ?? {})) if (!['lamp', 'stair', 'railing'].includes(def.type) && !def.size?.includes(null)) pieces.push({ type: def.type ?? pieces.find((p) => p.component === id)?.type ?? 'box', component: id });
      for (const p of pieces) {
        if (!p.component) continue;
        const main = paintParts(wholePiece(p, raw))[0];
        if (!main) continue;
        const whole = wholePiece({ ...p, ...paintKeys(main, RED) }, raw), house = { ...plain, materials };
        expect([p.component, whole[main.key]]).toEqual([p.component, RED]);
        expect([p.component, await changes(wholePiece(p, raw), house)]).toEqual([p.component, true]);
        n++;
      }
    }
    expect(n).toBeGreaterThan(10);
  }, 60_000);

  test('the City apartment\'s wall cabinet, sofa and bed', () => {
    const raw = parse(readFileSync(join(ROOT, 'examples/city-apartment/house.yaml'), 'utf8'));
    const all = raw.floors.flatMap((f: any) => f.furniture ?? []), main = (p: any) => paintParts(wholePiece(p, raw))[0];
    expect(main(all.find((p: any) => p.component === 'wall_cabinet'))).toMatchObject({ label: 'Fronts', key: 'frame', now: 'kitchen_blue' });
    expect(main(all.find((p: any) => p.type === 'sofa'))!.key).toBe('fabric');
    expect(main(all.find((p: any) => p.type === 'bed'))!.key).toBe('frame');
  });
});

test('every garden feature changes colour with `material`; a deck has sides, a wall a cap', () => {
  for (const type of Object.keys(FEATURE_TYPES)) {
    const def = FEATURE_TYPES[type as 'path'], points = def.shape === 'line' ? [[0, 0], [5, 0]] : [[0, 0], [5, 0], [5, 4], [0, 4]];
    const colours = (extra: object) => {
      const house = normalize({ house: 'T', floors: [{ id: 'g', z: 0, walls: [], rooms: [] }], site: { features: [{ type, points, ...extra }] } } as any), mats = new Materials(house.materials);
      return buildFeature(house, house.site.features![0]!, mats).flatMap((n) => [...(n.mesh?.groups.keys() ?? [])].map((m) => m.color));
    };
    const parts = paintParts({ type }, { feature: true });
    expect([type, parts[0]!.key, parts[0]!.now]).toEqual([type, 'material', def.material]);
    for (const p of parts) expect([type, p.key, colours({ [p.key]: RED }).includes(RED)]).toEqual([type, p.key, true]);
  }
  expect(paintParts({ type: 'deck', material: 'oak' }, { feature: true }).map((p) => [p.key, p.now])).toEqual([['material', 'oak'], ['sides', 'oak']]);
});
