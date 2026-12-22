// #146: a sliding closet's `sensor_doors` are parts of their own that an entity slides open (kind slide, as a `slide` device).
import { describe, expect, test } from 'bun:test';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/app/document.ts';
import { HouseError } from '../src/core/normalize.ts';
import { buildThing, type ThingContext } from '../src/geom/furniture.ts';
import { Materials } from '../src/geom/materials.ts';
import { closetSensorDoors } from '../src/geom/furniture-built-in.ts';
import type { House, Item } from '../src/core/spec.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const house = { defaults: { furniture: 'library' }, site: { grade: -0.3, roofs: [], outdoor: [] }, floors: [], materials: {} } as unknown as House;
const ctx = (): ThingContext => ({ house, floor: null, z: 0, zBase: 0, ground: false, mats: new Materials(), readFile: async () => { throw new Error('no files'); } });
const closet = (x: Partial<Item> = {}): Item => ({ uid: 'main:closet:w', src: 'main.furniture[0]', type: 'closet', at: [3, 2], size: [2.4, 0.6, 2.2], doors: 3, name: 'Wardrobe', ...x });
const ENTITY = 'binary_sensor.wardrobe_door';
const extent = (n: SceneNode) => { const b = n.mesh!.bounds()!; return [b.min[0], b.max[0]]; };

describe('a closet with sensor doors', () => {
  test('draws them as slide parts with the entity, one pitch to the left neighbour (the first one to the right)', async () => {
    const { nodes } = await buildThing(closet({ entity: ENTITY, sensor_doors: [2, 3] }), ctx());
    const c = nodes[0];
    expect(c.extras!.entity_id).toBeUndefined();               // the closet itself is no device
    expect(c.extras!.kind).toBeUndefined();
    const doors = c.children!;
    expect(doors.map((d) => d.name)).toEqual(['Wardrobe door 3', 'Wardrobe door 2']);
    for (const d of doors) expect(d.extras).toMatchObject({ entity_id: ENTITY, kind: 'slide' });
    const pitch = (2.4 - 0.04) / 3;
    expect(doors.map((d) => d.extras!.slide)).toEqual([Math.round(pitch * 1000) / 1000, Math.round(pitch * 1000) / 1000]);
    // door 3 is the closet's -x end, door 2 the middle; each lies in its own part, door 1 stays in the closet
    expect(extent(doors[0])[0]).toBeCloseTo(-1.2 + 0.02, 3);
    expect(extent(doors[1])[1]).toBeGreaterThan(extent(doors[0])[1] - 1e-9);
    expect(c.mesh!.bounds()!.max[0]).toBeCloseTo(1.2, 3);
    const first = await buildThing(closet({ entity: ENTITY, sensor_doors: [1] }), ctx());
    expect(first.nodes[0].children![0].extras!.slide).toBeCloseTo(-pitch, 3);   // door 1 has no left neighbour: it slides right
  });

  test('without the doors nothing changes: no parts, the entity stays on the item as for any device', async () => {
    const plain = await buildThing(closet(), ctx());
    expect(plain.nodes[0].children).toBeUndefined();
    const withDoors = await buildThing(closet({ entity: ENTITY, sensor_doors: [2] }), ctx());
    const bare = (await buildThing(closet({ entity: ENTITY }), ctx())).nodes[0];
    expect(bare.children).toBeUndefined();
    expect(bare.extras).toMatchObject({ entity_id: ENTITY });
    // one door moved out of the carcass mesh
    expect(withDoors.nodes[0].mesh!.groups.size).toBeGreaterThan(0);
    expect(withDoors.nodes[0].children!.length).toBe(1);
  });

  test('sliding closets only; numbers outside the doors are ignored', () => {
    expect(closetSensorDoors(closet({ entity: ENTITY, sensor_doors: [1, 3] }))).toEqual([0, 2]);
    expect(closetSensorDoors(closet({ entity: ENTITY, sensor_doors: [2, 2, 9, 0] }))).toEqual([1]);
    expect(closetSensorDoors(closet({ entity: ENTITY, sensor_doors: [2], door_style: 'hinged' }))).toEqual([]);
    expect(closetSensorDoors(closet({ sensor_doors: [2] }))).toEqual([]);
  });

  test('twin.json lists the entity once per door, as a slide device, and the house file rejects a bad list', async () => {
    const TEXT = `house: T
floors:
  - id: main
    z: 0
    walls: [[0, 0, 6, 0], [6, 0, 6, 4], [6, 4, 0, 4], [0, 4, 0, 0]]
    rooms: [{key: r, name: R, rects: [[0, 0, 6, 4]]}]
    furniture:
      - {type: closet, name: Wardrobe, at: [3, 3.6], size: [2.4, 0.6, 2.2], doors: 3, entity: ${ENTITY}, sensor_doors: [2, 3]}
`;
    const r = await build(HouseDocument.parse(TEXT).house(), { readFile: async () => { throw new Error('none'); } });
    const devices = (r.twin as any).devices.filter((d: any) => d.entity === ENTITY);
    expect(devices.map((d: any) => [d.kind, d.object])).toEqual([['slide', 'Wardrobe door 3'], ['slide', 'Wardrobe door 2']]);
    expect(() => HouseDocument.parse(TEXT.replace('[2, 3]', '[0, x]')).house()).toThrow(HouseError);
  });
});
