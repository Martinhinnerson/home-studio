// A floor's base slab (#144): the walled space no room covers gets a floor; a stairwell stays open.
import { describe, expect, test } from 'bun:test';
import { buildModel } from './model-helpers.ts';
import { baseSlabRects } from '../src/geom/base-slab.ts';

const area = (rs: number[][]) => rs.reduce((a, r) => a + (r[2] - r[0]) * (r[3] - r[1]), 0);

describe('base slab', () => {
  test('covers the walled space without a room, nothing where rooms cover', async () => {
    const m = await buildModel('shaft.yaml');
    const [bs, gr] = m.house.floors;
    const r = baseSlabRects(bs);
    expect(r.length).toBe(1);
    expect(r[0][0]).toBeGreaterThanOrEqual(6); expect(r[0][2]).toBeLessThanOrEqual(8); expect(r[0][3]).toBeLessThanOrEqual(2);
    expect(area(r)).toBeGreaterThan(2.5);
    expect(baseSlabRects({ ...bs, walls: bs.walls.filter((w) => w.outer), rooms: bs.rooms.concat([{ key: 's', name: 's', rects: [[0, 0, 8, 6]], src: '' } as any]) })).toEqual([]);
    expect(m.all('Base slab').length).toBe(2);       // basement shaft + ground (no rooms)
    expect(gr).toBeDefined();
  });
  test('leaves the stairwell open', async () => {
    const m = await buildModel('shaft.yaml');
    const gr = m.house.floors[1];
    expect(gr.wells?.length).toBe(1);
    const r = baseSlabRects(gr);
    const [wx0, wy0, wx1, wy1] = gr.wells![0].rects[0];
    expect(r.length).toBeGreaterThan(0);
    for (const s of r) expect(s[0] >= wx1 - 1e-6 || s[2] <= wx0 + 1e-6 || s[1] >= wy1 - 1e-6 || s[3] <= wy0 + 1e-6).toBe(true);
    expect(area(r)).toBeGreaterThan(30);
  });
});
