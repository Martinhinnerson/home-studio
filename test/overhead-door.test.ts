// A garage door that is an opening with an overhead style and a lift device in it (#537): the opening's leaf is the
// one drawn and moved (rises, or tilts for an up-and-over); the device draws no flat leaf of its own.
import { describe, expect, test } from 'bun:test';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const house = (style: string, device = true) => `house: Garage
floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], outer: true, openings: [{type: door, offset: 1.75, width: 2.5, style: ${style}, door: {name: Garage, opens: n}}]}
      - {from: [6, 0], to: [6, 5], outer: true}
      - {from: [6, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms: [{key: garage, rects: [[0, 0, 6, 5]]}]
${device ? `    devices:
      - {type: box, kind: lift, name: Garage panel, entity: cover.garage, at: [3, 0], size: [2.4, 0.05, 2.1], lift: 2.0}
` : ''}`;

async function nodes(text: string): Promise<SceneNode[]> {
  const r = await build(normalize(HouseDocument.parse(text).raw()), { readFile: async () => { throw Error('no models'); }, now: new Date(0) });
  const all: SceneNode[] = [];
  const walk = (n: SceneNode) => { all.push(n); n.children?.forEach(walk); };
  r.nodes.forEach(walk);
  return all;
}

describe('overhead garage door with a lift device (#537)', () => {
  test('sectional: the opening\'s leaf rises with the entity; the device draws no leaf', async () => {
    const n = await nodes(house('sectional'));
    expect(n.some((q) => q.name === 'Garage panel')).toBe(false);
    const leaf = n.find((q) => q.name === 'Door Garage')!;
    expect(leaf.extras).toMatchObject({ role: 'door', entity_id: 'cover.garage', kind: 'lift', lift: 2 });
    expect(leaf.extras?.swing).toBeUndefined();
    expect(leaf.extras?.tilt).toBeUndefined();
  });

  test('up-and-over: it tilts up', async () => {
    const leaf = (await nodes(house('up-and-over'))).find((q) => q.name === 'Door Garage')!;
    expect(leaf.extras).toMatchObject({ kind: 'lift', entity_id: 'cover.garage' });
    expect(Math.abs(Number(leaf.extras?.tilt))).toBe(1);
  });

  test('a hinged door with a device elsewhere is untouched; one with a sensor still swings', async () => {
    const plain = await nodes(house('panel'));
    expect(plain.some((q) => q.name === 'Garage panel')).toBe(true);
    const sensed = (await nodes(house('sectional', false).replace('door: {name: Garage, opens: n}', 'door: {name: Garage, opens: n, entity: binary_sensor.g}'))).find((q) => q.name === 'Door Garage')!;
    expect(sensed.extras).toMatchObject({ kind: 'lift', entity_id: 'binary_sensor.g' });
    const hinged = (await nodes(house('panel', false).replace('door: {name: Garage, opens: n}', 'door: {name: Garage, opens: n, entity: binary_sensor.g}'))).find((q) => q.name === 'Door Garage')!;
    expect(hinged.extras).toMatchObject({ kind: 'door' });
  });
});

describe('how far an overhead door rises (#556)', () => {
  test('without a lift it rises its full leaf height, not the cut height', async () => {
    const t = house('sectional', false).replace('floors:\n', 'floors:\n').replace('- id: ground\n    z: 0\n', '- id: ground\n    z: 0\n    height: 2.5\n').replace('width: 2.5,', 'width: 2.5, head: 2.5,')
      .replace('door: {name: Garage, opens: n}', 'door: {name: Garage, opens: n, height: 3.2, entity: binary_sensor.g}');
    const leaf = (await nodes(t)).find((q) => q.name === 'Door Garage')!;
    expect(leaf.extras?.kind).toBe('lift');
    expect(Number(leaf.extras?.lift)).toBeGreaterThan(2.5);
  });

  test('a door takes its own lift: key, ahead of the device\'s', async () => {
    const own = (await nodes(house('sectional', false).replace('opens: n}', 'opens: n, entity: binary_sensor.g, lift: 1.7}'))).find((q) => q.name === 'Door Garage')!;
    expect(own.extras).toMatchObject({ kind: 'lift', lift: 1.7 });
    const both = (await nodes(house('sectional').replace('opens: n}', 'opens: n, lift: 1.7}'))).find((q) => q.name === 'Door Garage')!;
    expect(both.extras).toMatchObject({ lift: 1.7 });
  });
});
