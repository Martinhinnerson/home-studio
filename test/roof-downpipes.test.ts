// #918: a downpipe over a lower roof of the house drains onto it; it never runs through it or into a room.
import { describe, expect, test } from 'bun:test';
import { buildModel, hitsAt, triangles } from './model-helpers.ts';

const ext = (r: any) => {
  r.site.roofs = r.site.roofs.filter((x: any) => x.name === 'Main');
  r.site.roofs.push({ name: 'Ext', floor: 'ground', type: 'shed', rect: [-1, -3, 4, 0], low: 's', pitch: 8, eave: 2.0, overhang: 0.2, against: ['n'] });
};

describe('downpipes over a lower roof', async () => {
  const b = await buildModel('roofs.yaml', ext);
  const main = b.get('Main'), low = b.get('Ext');
  test('no pipe geometry of the main roof goes below the extension roof inside its rect', () => {
    const surf = (x: number, y: number) => Math.max(...hitsAt(low, x, y), -Infinity);
    let checked = 0;
    for (const { p } of triangles(main)) for (const v of p) {
      if (v[0] < -0.9 || v[0] > 3.9 || v[1] < -2.9 || v[1] > 0) continue;
      if (v[2] > 3.3) continue;                         // the main roof itself, far above
      checked++;
      expect(v[2]).toBeGreaterThan(surf(v[0], v[1]) - 0.01);
    }
    expect(checked).toBeGreaterThan(0);
  });
  test('a pipe still stands to the ground where nothing lies under it', async () => {
    const free = await buildModel('roofs.yaml', (r) => { r.site.roofs = r.site.roofs.filter((x: any) => x.name === 'Main'); });
    const lo = Math.min(...triangles(free.get('Roof')).flatMap((t) => t.p.map((v) => v[2])));
    expect(lo).toBeLessThan(0);
  });
});

describe('other lower roofs', async () => {
  const under = (roof: object) => (r: any) => {
    r.site.roofs = r.site.roofs.filter((x: any) => x.name === 'Main');
    r.site.roofs.push({ name: 'Ext', floor: 'ground', rect: [-1, -3, 4, 0], overhang: 0.2, ...roof });
  };
  /** the lowest point of the main roof's pipes over the lower roof, and that roof's top there */
  const lowest = async (roof: object) => {
    const b = await buildModel('roofs.yaml', under(roof)), low = b.get('Ext');
    const over = triangles(b.get('Main')).flatMap((t) => t.p).filter((v) => v[0] > -0.9 && v[0] < 3.9 && v[1] > -2.9 && v[1] < 0 && v[2] < 3.3);
    return over.map((v) => v[2] - Math.max(...hitsAt(low, v[0], v[1])));
  };
  test('a flat one, which is thicker: the pipe ends on its top', async () => {
    const gaps = await lowest({ type: 'flat', eave: 2.0 });
    expect(gaps.length).toBeGreaterThan(0);
    expect(Math.min(...gaps)).toBeGreaterThan(0);
    expect(Math.min(...gaps)).toBeLessThan(0.1);
  });
});
