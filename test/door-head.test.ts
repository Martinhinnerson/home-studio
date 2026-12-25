// A door's written head is the top of its hole (#533): the wall is built to it, then the floor's head, the house's default.
import { describe, expect, test } from 'bun:test';
import YAML from 'yaml';
import { normalize } from '../src/core/normalize.ts';
import { build } from '../src/build.ts';
import { triangles } from './model-helpers.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const yaml = (floor: string, door: string) => YAML.parse(`
house: T
site: {ground: false}
floors:
  - id: main
    z: 0${floor}
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: door, offset: 1${door}}]}
      - {from: [8, 0], to: [8, 5], outer: true}
      - {from: [8, 5], to: [0, 5], outer: true}
      - {from: [0, 5], to: [0, 0], outer: true}
    rooms: [{key: a, rects: [[0, 0, 8, 5]]}]
`);

/** The heights of the hole's top edge: wall triangles over the door (x 1..1.9) with a vertex on the hole's top plane. */
async function lintelZs(raw: any): Promise<number[]> {
  const result = await build(normalize(raw), { readFile: async () => { throw new Error('none'); }, now: new Date(0) });
  const nodes: SceneNode[] = [];
  const walk = (n: SceneNode) => { nodes.push(n); for (const c of n.children ?? []) walk(c); };
  result.nodes.forEach(walk);
  const zs = new Set<number>();
  for (const n of nodes.filter((x) => /^Wall/.test(x.name))) for (const t of triangles(n)) {
    if (t.p.every((v) => v[0] > 1.001 && v[0] < 1.899 && Math.abs(v[1]) < 0.3)) for (const v of t.p) zs.add(Math.round(v[2] * 1000) / 1000);
  }
  return [...zs].sort((a, b) => a - b);
}

describe('a door\'s head', () => {
  test('the hole runs to the door\'s own head', async () => {
    const zs = await lintelZs(yaml('\n    head: 2.3', ', head: 2.4'));
    expect(zs).toContain(2.4);
    expect(zs).not.toContain(2.3);
  });
  test('without one, to the floor\'s head', async () => {
    const zs = await lintelZs(yaml('\n    head: 2.3', ''));
    expect(zs).toContain(2.3);
    expect(zs).not.toContain(2.4);
  });
  test('without either, to the house\'s', async () => {
    const raw = yaml('', ', head: 2.2');
    raw.defaults = { head: 2.15 };
    const zs = await lintelZs(raw);
    expect(zs).toContain(2.2);
    const raw2 = yaml('', ''); raw2.defaults = { head: 2.15 };
    expect(await lintelZs(raw2)).toContain(2.15);
  });
});
