// A deck held at a floor's level over a carport below (#524): it belongs to that floor (the carport's floor view
// leaves it out), it is a slab with headroom under it, and the inspection counts it as a roof over the carport.

import { describe, expect, test } from 'bun:test';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { build } from '../src/build.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { triangles } from './model-helpers.ts';

const HOUSE = `house: Carport
site:
  plot: [-6, -6, 18, 12]
  roofs: [{name: Roof, type: flat, floor: upper, pitch: 0}]
  features:
    - {type: deck, name: Upper deck, points: [[8, 0], [12, 0], [12, 6], [8, 6]], level: upper, z: -0.02}
    - {type: deck, name: Garden deck, points: [[0, -4], [4, -4], [4, -1], [0, -1]], z: 0.3}
floors:
  - id: lower
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 8, 6]]}
      - {key: carport, name: Carport, rects: [[8, 0, 12, 6]], floor: concrete}
  - id: upper
    z: 2.7
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 8, 6]]}
`;

const house = () => normalize(HouseDocument.parse(HOUSE).raw());

describe('a deck over a carport (#524)', () => {
  test('it hangs on the floor it is held at, as role deck; a garden deck stays in the garden', async () => {
    const r = await build(house(), { readFile: async () => { throw Error('no models'); }, now: new Date(0) });
    const root = (id: string) => r.nodes.find((n) => n.extras?.floor === id)!;
    const find = (n: SceneNode, name: string): SceneNode | undefined => n.name === name ? n : n.children?.map((c) => find(c, name)).find(Boolean);
    const deck = find(root('upper'), 'Upper deck')!;
    expect(deck.extras).toMatchObject({ role: 'deck', level: 'upper', feature: 'deck' });
    expect(find(root('lower'), 'Upper deck')).toBeUndefined();
    expect(find(root('lower'), 'Garden deck')!.extras?.role).toBe('ground_item');
    // a slab with headroom under it, not a block down to the ground
    const zs = triangles(deck).flatMap((t) => t.p.map((p) => p[2]));
    expect(Math.max(...zs)).toBeCloseTo(2.68, 3);
    expect(Math.min(...zs)).toBeGreaterThan(2.3);
  });

  test('the inspection counts it as a roof over the carport', () => {
    const sky = inspectHouse(house()).findings.filter((f) => f.reason.includes('open to the sky'));
    expect(sky.map((f) => f.ref)).toEqual([]);
    const raw = HouseDocument.parse(HOUSE).raw();
    raw.site.features.splice(0, 1);
    expect(inspectHouse(normalize(raw)).findings.filter((f) => f.reason.includes('open to the sky')).map((f) => f.ref)).toEqual(['lower/carport']);
  });
});
