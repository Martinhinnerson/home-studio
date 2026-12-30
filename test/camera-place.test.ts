// Where a camera can see nothing (#932): said before a picture is made, and never of a place one can stand in.
import { describe, expect, test } from 'bun:test';
import { build } from '../src/build.ts';
import { buildCard, parseShot, stuckShot } from '../src/cli/card-shots.ts';
import { modelReader } from '../src/cli/model-files.ts';
import { loadHouse } from '../src/core/index.ts';
import { indoors, stuckText, surrounds } from '../src/geom/camera-place.ts';
import type { V3 } from '../src/geom/mesh.ts';
import { gather, treeKind } from '../src/photo/scene.ts';
import { findView } from '../src/photo/shot.ts';
import { stuckInPhoto } from '../src/photo/stand.ts';

const dir = 'examples/small-villa', { house } = loadHouse(await Bun.file(`${dir}/house.yaml`).text(), { dir, lenient: true });
const { nodes } = await build(house, { readFile: modelReader(dir), lenient: true, modelOnly: true }), g = gather(nodes), stuck = stuckInPhoto(house, nodes, g);

test('a body surrounds what is inside it, whichever way its faces turn', () => {
  const p: V3[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], faces = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]], t = faces.flatMap((f) => f.flatMap((i) => p[i]!)), back = faces.flatMap(([a, b, c]) => [a!, c!, b!].flatMap((i) => p[i]!));
  for (const b of [t, back]) { expect(surrounds([b], [0.2, 0.2, 0.2])).toBeCloseTo(1, 6); expect(surrounds([b], [0.6, 0.6, 0.6])).toBeCloseTo(0, 6); }
});

describe('a photographer in the example house', () => {
  test('may stand in a room, on the lawn and high above it', () => {
    for (const eye of [[3.7, 3.5, 1.5], [3.7, 3.5, 4.2], [-5, 5.4, 1.4], [5, -9, 1.6], [-60, -60, 30]] as V3[]) expect(stuck(eye)).toBeNull();
    expect(indoors(house, [3.7, 3.5, 1.5])?.room).toBeDefined(); expect(indoors(house, [5, -9, 1.6])).toBeNull();
  });
  test('may stand in a doorway between two rooms', () => {
    for (const eye of [[4.75, 4.6, 1.5], [6, 2.1, 1.5]] as V3[]) { expect(indoors(house, eye)?.room).toBeUndefined(); expect(stuck(eye)).toBeNull(); }
  });
  test('not in a hedge, a wall, a wardrobe, the loft or the ground, on the plot or off it', () => {
    expect(stuck([-14.4, 11.6, 1.2])?.what).toContain('Hedge west');
    expect(stuck([-14.4, 11.6, 4])).toBeNull();
    expect(stuck([0, 2.2, 0.3])?.what).toBe('a wall of the house');
    expect(stuck([7.8, 4, 4.2])?.what).toContain('Wardrobe');
    expect(stuck([4, 4, 6])?.what).toContain('closed space');
    expect(stuck([5, -9, -1])).toMatchObject({ what: 'the ground' });
    expect(stuck([-100, -100, -5])).toMatchObject({ what: 'the ground' });
    expect(stuckText([5, -9, -1], { what: 'the ground', free: -0.3 })).toBe('the camera at 5,-9,-1 stands inside the ground, so the picture would show nothing: move it (eye height there is z 1.3), or add --anyway');
  });
  test('a tree in front of the camera is left out of a photo, so it is no trouble there', () => {
    const all = (n: any): any[] => [n, ...(n.children ?? []).flatMap(all)], tree = nodes.flatMap(all).find((n) => treeKind(n) !== null)!;
    expect(stuck([tree.loc[0], tree.loc[1], 3])).toBeNull();
  });
  test('the view found for it is one it can see from, and the same as ever here', () => {
    const v = findView(g, 16 / 9), off = findView(g, 16 / 9, undefined, (e) => e.every((x, i) => x === v.position[i]));
    expect(findView(g, 16 / 9, undefined, (e) => !!stuck(e))).toEqual(v); expect(off.position).not.toEqual(v.position);
    expect(findView(g, 16 / 9, undefined, () => true)).toEqual(v);
  });
});

test('a neighbour’s building on the map, and the building the home is in, in a picture of the card', async () => {
  const card = await buildCard('examples/city-apartment/house.yaml'), shot = (s: string) => parseShot(s, card.house, card.twin, 4 / 3), ask = (s: string) => stuckShot(card, [shot('all'), shot(s)]);
  const next = (card.twin.site as any).context[0], mid = [0, 1].map((k) => next.p.reduce((s: number, p: number[]) => s + p[k]!, 0) / next.p.length), low = card.house.site.grade + 1.6;
  expect((await ask(`camera:outdoor:${mid},${low},0,0,0`))?.stuck.what).toBe('a neighbouring building');
  expect((await ask('camera:outdoor:4.4,3.5,-1.5,0,0,0'))?.stuck.what).toBe('the building the home is in, outside the home');
  expect(await ask('camera:outdoor:4.4,3.5,1.5,0,0,1')).toBeNull();
  // a floor is seen cut open, from right over its walls
  expect(await ask('camera:home:4.4,3.5,2.9,0,0,0')).toBeNull();
  expect(await stuckShot(card, [shot('all')])).toBeNull();
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
