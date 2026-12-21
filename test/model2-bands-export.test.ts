// Finish bands in the exports: building.json walls and twin.json walls carry `bands`, `finish` unchanged.
import { describe, expect, test } from 'bun:test';
import { buildModel } from './model-helpers.ts';

describe('finish bands in building.json and twin.json', async () => {
  const b = await buildModel('finish-bands.yaml');
  const bim = (b.result.building as any).floors?.ground ?? Object.values((b.result.building as any).floors ?? b.result.building)[0] as any;
  const walls = bim.walls.filter((w: any) => w.kind === 'wall');

  test('building.json: bands per face, finish strings as before', () => {
    const w0 = walls.find((w: any) => w.src.endsWith('walls[0]'));
    expect(w0.finish).toEqual({ n: '#8fae9c' });
    expect(w0.bands).toEqual({ n: [{ material: 'wall_tiles', z0: 0.91, z1: 1.5, a: 1, b: 3 }], s: [{ material: 'boards', z0: 1.6, z1: 2.7 }] });
  });
  test('an angled wall carries left/right bands', () => {
    const w = walls.find((x: any) => x.angle != null);
    expect(w.bands).toEqual({ left: [{ material: 'wall_tiles', z0: 0, z1: 2.1, a: 0.4, b: 1.4 }] });
  });
  test('walls without bands have no key', () => {
    expect(walls.filter((w: any) => w.bands).length).toBe(3);
  });
  test('twin.json wall entries', () => {
    const tw = Object.values((b.result.twin as any).walls)[0] as any[];
    const w0 = tw.find((w) => w.src?.endsWith('walls[0]'));
    expect(w0.finish).toEqual({ n: '#8fae9c' });
    expect(w0.bands.n[0]).toMatchObject({ material: 'wall_tiles', z0: 0.91 });
    expect(tw.filter((w) => w.bands).length).toBe(3);
  });
});
