import { describe, expect, test } from 'bun:test';
import { parse } from 'yaml';
import { convertHouse3d, convertHouse3dText } from '../src/migrate/house3d.ts';
import { debake, boxesOf } from '../src/migrate/debake.ts';
import { importEntries, inventoryOf } from '../src/migrate/inventory.ts';
import { parseGlb, nodePrims, worldMatrices } from '../src/migrate/gltf.ts';
import { writeGlb } from '../src/export/glb.ts';
import { readGlb } from '../src/io/glb-read.ts';
import { normalize } from '../src/core/normalize.ts';
import { Mesh } from '../src/geom/mesh.ts';
import type { Material } from '../src/geom/materials.ts';

const mat = (name: string, color: string, extras: Record<string, string | number> = {}): Material =>
  ({ key: name, name, color, rough: 0.5, metal: 0, alpha: 1, extras });

const wall = (x0: number, y0: number, x1: number, y1: number) => ({ from: [x0, y0], to: [x1, y1], outer: true });

/** A made-up house with one imported model: a sofa, a floor of two boxes, a lamp's fitting, a chair and a junk box. */
function fixture() {
  const fabric = mat('Fabric', '#7d8fa3');
  const oak = mat('Oak', '#d2a878');
  const tile = mat('Tile', '#d7dcdf');
  const glow = mat('Glow light.hall', '#fff4dd', { entity_id: 'light.hall' });
  const sofa = new Mesh();
  sofa.box(2, 1, 4, 2, 0, 0.4, fabric);
  sofa.box(2, 1.8, 4, 2, 0.4, 0.8, fabric);
  const floor = new Mesh();
  floor.box(0, 0, 6, 4, -0.1, 0, oak);
  floor.box(4, 0, 6, 2, 0, 0.004, tile);
  const lamp = new Mesh();
  lamp.cyl(3, 3, 0.2, 2.3, 2.36, glow);
  const chair = new Mesh();
  chair.box(-0.2, -0.2, 0.2, 0.2, 0, 0.9, oak);
  const junk = new Mesh();
  junk.box(5, 3, 5.5, 3.5, 0, 0.5, oak);
  const glb = writeGlb([
    { name: 'Sofa', mesh: sofa },
    { name: 'Floor', mesh: floor },
    { name: 'Lamp Hall', mesh: lamp, extras: { entity_id: 'light.hall' } },
    { name: 'Chair', mesh: chair, loc: [1, 3, 0], rot: 90, extras: { entity_id: 'media_player.x', kind: 'speaker' } },
    { name: 'Junk', mesh: junk },
  ]);
  const house = `# yaml-language-server: $schema=../ha-house3d/schema/house.schema.json
house: Test
site:
  card:
    footprint: [0, 0, 6, 4]
    center: [3, 2]
  roof: {type: gable, pitch: 30}
floors:
- id: ground
  walls:
  - {from: [0, 0], to: [6, 0], outer: true}
  - {from: [6, 0], to: [6, 4], outer: true}
  - {from: [6, 4], to: [0, 4], outer: true}
  - {from: [0, 4], to: [0, 0], outer: true}
  lamps:
  - {entity: light.hall, mesh: false, light: POINT, points: [[3, 3, 2.2]]}
  furniture:
  - type: import
    model: models/things.glb
    place:
      # the sofa went 0.5 m east
      Sofa: {move: [0.5, 0]}
      Chair: {rot: 90}
    drop: [Junk]
twin: {mower: {dock: [1, 1, 0]}}
`;
  return { glb, house };
}

describe('convertHouse3d', () => {
  test('format 1, roofs, no card, twin kept', () => {
    const out = convertHouse3d({ house: 'X', site: { roof: { type: 'hip' }, card: { center: [1, 2], footprint: [0, 0, 1, 1], lift: 3 } },
                                 floors: [{ id: 'g', walls: [wall(0, 0, 4, 0)] }], twin: { a: 1 } });
    expect(out.format).toBe(1);
    expect(out.site.roofs).toEqual([{ type: 'hip' }]);
    expect(out.site.roof).toBeUndefined();
    expect(out.site.card).toBeUndefined();
    expect(out.site.center).toEqual([1, 2]);
    expect(out.site.lift).toBe(3);
    expect(out.twin).toEqual({ a: 1 });
  });

  test('keeps comments, points the schema at home-studio, says what went', () => {
    const { house } = fixture();
    const { text, notes } = convertHouse3dText(house);
    expect(text.startsWith('# yaml-language-server: $schema=../home-studio/schema/house.schema.json')).toBe(true);
    expect(text).toContain('# the sofa went 0.5 m east');
    expect(notes.some((n) => n.includes('footprint'))).toBe(true);
    const raw = parse(text);
    expect(raw.site.roofs[0].type).toBe('gable');
    expect(() => normalize(raw)).not.toThrow();
  });
});

describe('inventory', () => {
  test('place: moves and turns as ha-house3d applies them, drop: marked', () => {
    const { glb, house } = fixture();
    const raw = parse(house);
    const [imp] = importEntries(raw);
    expect(imp.uid).toBe('ground:import:import');
    const objs = inventoryOf(imp, glb);
    expect(objs.map((o) => o.name)).toEqual(['Sofa', 'Floor', 'Lamp Hall', 'Chair', 'Junk']);
    const sofa = objs[0];
    expect(sofa.uid).toBe('ground:import:import/sofa');
    expect(sofa.pose!.at).toEqual([3.5, 1.5]);
    expect(sofa.pose!.size).toEqual([2, 1, 0.8]);
    const chair = objs[3];
    expect(chair.pose!.rot).toBe(180);                 // its own 90 and the place's 90
    expect(chair.pose!.at).toEqual([1, 3]);            // turned about its own middle
    expect(objs[4].dropped).toBe(true);
  });

  test('world matrices turn glTF y-up into house z-up', () => {
    const { glb } = fixture();
    const g = parseGlb(glb);
    const prims = nodePrims(g, 0, worldMatrices(g).get(0)!);
    expect(prims[0].pos.length).toBeGreaterThan(0);
    const zs = Array.from(prims[0].pos).filter((_, i) => i % 3 === 2);
    expect(Math.max(...zs)).toBeCloseTo(0.8, 5);
  });
});

describe('debake', () => {
  const run = async (objects: Record<string, any>) => {
    const { glb, house } = fixture();
    return debake(house, { objects }, async (p) => {
      if (p !== 'models/things.glb') throw new Error('no file ' + p);
      return glb;
    });
  };

  test('default: every object its own model, in its own frame, placed where it was', async () => {
    const res = await run({});
    expect(res.rows.length).toBe(5);
    expect(res.rows.find((r) => r.name === 'Junk')!.decision).toBe('dropped');
    const raw = parse(res.text);
    const items = raw.floors[0].furniture;
    expect(items.some((i: any) => i.type === 'import')).toBe(false);
    const sofa = items.find((i: any) => i.name === 'Sofa');
    expect(sofa.id).toBe('ground:import:import/sofa');
    expect(sofa.model).toBe('models/sofa.glb');
    expect(sofa.at).toEqual([3.5, 1.5]);
    // the file keeps the object's own frame: its node's origin (moved 0.5 m east with it by place:) is the file's
    const m = readGlb(res.models.get('models/sofa.glb')!);
    const b = m.nodes[0].mesh.bounds()!;
    expect(b.min[0]).toBeCloseTo(2, 4);
    expect(b.max[1]).toBeCloseTo(2, 4);
    expect(b.min[2]).toBeCloseTo(0, 4);
    expect(m.materials[0].name).toBe('Fabric');
    // the lamp's fitting keeps its glow material and is no device
    const lamp = items.find((i: any) => i.name === 'Lamp Hall');
    expect(lamp.lamp).toBe('light.hall');
    expect(lamp.entity).toBeUndefined();
    expect(readGlb(res.models.get('models/lamp-hall.glb')!).materials[0].name).toBe('Glow light.hall');
    // the place: comment goes with the sofa's new entry
    expect(res.text).toMatch(/# the sofa went 0\.5 m east\n\s*- (\{ ?)?type: box,? ?\n?\s*name: Sofa|# the sofa went 0\.5 m east\n- \{type: box, name: Sofa/);
    expect(() => normalize(raw)).not.toThrow();
  });

  test('items, parts, lamps, covered; materials from the model', async () => {
    const res = await run({
      'ground:import:import/sofa': { as: 'item', entry: { type: 'sofa', material: 'glb:Fabric' } },
      'ground:import:import/floor': { as: 'parts' },
      'ground:import:import/lamp-hall': { as: 'lamp', lamp: { kind: 'ceiling', at: [3, 3] } },
      'ground:import:import/chair': { as: 'item', entry: { type: 'speaker' } },
    });
    const raw = parse(res.text);
    const items = raw.floors[0].furniture;
    const sofa = items.find((i: any) => i.name === 'Sofa');
    expect(sofa).toMatchObject({ type: 'sofa', at: [3.5, 1.5], size: [2, 1, 0.8], material: 'fabric' });
    expect(raw.materials.fabric).toMatchObject({ name: 'Fabric', color: '#7d8fa3' });
    const floor = items.find((i: any) => i.name === 'Floor');
    expect(floor.type).toBe('parts');
    expect(floor.parts).toEqual([
      { box: [0, 0, 6, 4, -0.1, 0], material: 'oak' },
      { box: [4, 0, 6, 2, 0, 0.004], material: 'tile' },
    ]);
    const lamp = raw.floors[0].lamps[0];
    expect(lamp).toMatchObject({ entity: 'light.hall', kind: 'ceiling', at: [3, 3] });
    expect(lamp.mesh).toBeUndefined();
    expect(lamp.points).toBeUndefined();
    const chair = items.find((i: any) => i.name === 'Chair');
    expect(chair).toMatchObject({ type: 'speaker', entity: 'media_player.x', kind: 'speaker', rot: 180 });
    expect(res.models.size).toBe(0);
    const h = normalize(raw);
    expect(h.floors[0].furniture.map((i) => i.uid).sort()).toEqual(['ground:import:import/chair', 'ground:import:import/floor', 'ground:import:import/sofa']);
  });

  test('split, roofs, walls, outdoor', async () => {
    const res = await run({
      'ground:import:import/floor': {
        as: 'split',
        parts: [{ name: 'tiles', materials: ['Tile'], as: 'walls', walls: [{ from: [1, 1], to: [2, 1] }] }],
        rest: { as: 'roof', roof: { type: 'flat', floor: 'ground', eave: 2.5 } },
      },
      'ground:import:import/sofa': { as: 'model', to: 'outdoor' },
      'ground:import:import/lamp-hall': { as: 'covered', by: 'nothing' },
    });
    const raw = parse(res.text);
    expect(raw.floors[0].walls.length).toBe(5);
    expect(raw.site.roofs.map((r: any) => r.type)).toEqual(['gable', 'flat']);
    expect(raw.site.outdoor[0]).toMatchObject({ name: 'Sofa', model: 'models/sofa.glb' });
    expect(res.rows.find((r) => r.name === 'Floor')!.result).toContain('tiles → ground.walls');
    expect(() => normalize(raw)).not.toThrow();
  });

  test('a map naming an object that is not there is an error', async () => {
    await expect(run({ 'ground:import:import/nope': { as: 'model' } })).rejects.toThrow(/no object/);
  });
});

test('boxesOf refuses what is not boxes', () => {
  const m = new Mesh();
  m.ball(0, 0, 0, 1, mat('X', '#ffffff'));
  const g = parseGlb(writeGlb([{ name: 'Ball', mesh: m }]));
  expect(() => boxesOf(nodePrims(g, 0, worldMatrices(g).get(0)!))).toThrow();
});
