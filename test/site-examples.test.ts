// Every furniture, device, lamp and garden item, the ground and the roof of ha-home-studio's two example
// houses, built here and checked against Blender's build (object names, extras, bounding boxes
// within 2 cm; a tree, grown since #745, about where and as big as Blender's; the twin's lamps and the roof for rain).

import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
import { loadHouse } from '../src/core/index.ts';
import { Materials } from '../src/geom/materials.ts';
import type { FloorBuild, SceneNode } from '../src/geom/scene.ts';
import type { Floor, House } from '../src/core/spec.ts';
import { buildThing, type ThingContext } from '../src/geom/furniture.ts';
import { buildLamp } from '../src/geom/lamps.ts';
import { buildGround, ceilingOf, outerBox } from '../src/geom/site.ts';
import { buildRoofs } from '../src/geom/roof.ts';
import { boundsOf, loadFixture, readFileFor, type Ref, type RefObject } from './site-ref.ts';

const TOL = 0.02;
/** A grown tree (#745) against Blender's: its middle within this share of Blender's width, each size within this share. */
const TREE = { at: 0.3, size: 0.35 };
/** Whether the object is a garden tree: those are drawn the #745 way, not Blender's. */
function isTree(house: House, o: RefObject): boolean {
  const m = /^site\.outdoor\[(\d+)\]$/.exec(String(o.extras.src ?? ''));
  return !!m && house.site.outdoor[Number(m[1])]?.type === 'tree';
}

interface Built { node: SceneNode; exterior: boolean }

async function buildAll(house: House): Promise<{ built: Built[]; lamps: Record<string, unknown>[]; rain: Record<string, unknown> | null }> {
  const mats = new Materials(house.materials);
  const readFile = readFileFor(join(import.meta.dir, 'fixtures'));
  const built: Built[] = [];
  const lamps: Record<string, unknown>[] = [];
  const add = (r: { nodes: SceneNode[]; exterior?: SceneNode[] }) => {
    for (const node of r.nodes) built.push({ node, exterior: false });
    for (const node of r.exterior ?? []) built.push({ node, exterior: true });
  };
  for (const floor of house.floors) {
    const ctx: ThingContext = { house, floor, z: floor.z, zBase: 0, ground: false, mats, readFile };
    for (const it of floor.furniture) add(await buildThing(it, ctx));
    for (const it of floor.devices) add(await buildThing(it, ctx));
    for (const it of floor.lamps) { const r = buildLamp(it, ctx); add(r); lamps.push(...r.twinLamps); }
  }
  const above = house.floors.filter((f) => f.z >= -1e-6);
  const base = (above.length ? above : house.floors).reduce((a, f) => (f.z < a.z ? f : a));
  const ctx: ThingContext = { house, floor: base, z: base.z, zBase: house.site.grade - base.z, ground: true, mats, readFile };
  for (const it of house.site.outdoor) add(await buildThing(it, ctx));
  const fbs = house.floors.map((f: Floor) => ({ key: f.id, z: f.z, boxOut: outerBox(f) ?? undefined, knee: ceilingOf(f, house)?.knee ?? null }) as FloorBuild);
  const fbBase = fbs.find((f) => f.key === base.id)!;
  const ground = buildGround(house, fbBase, house.floors.filter((f) => f.z < base.z - 1e-6), mats);
  if (ground) built.push({ node: ground, exterior: false });
  const roofs = buildRoofs(house, fbs, mats);
  for (const node of roofs.nodes) built.push({ node, exterior: true });
  return { built, lamps, rain: roofs.rain };
}

const plain = (n: string) => n.replace(/\.\d{3}$/, '');

function key(name: string, extras: Record<string, unknown>): string {
  return extras.src && extras.role !== 'roof' && extras.role !== 'facade' ? String(extras.src) : plain(name);
}

const HA = join(homedir(), 'Projects/ha-home-studio/examples');
const cases: [string, string, () => Promise<{ house: House; ref: Ref }>][] = [];
for (const name of ['small-villa', 'bungalow']) {
  cases.push([name, 'Python normalize', () => loadFixture(name)]);
  const yaml = join(HA, name, 'house.yaml');
  if (existsSync(yaml)) {
    cases.push([name, 'normalize()', async () => ({ house: loadHouse(readFileSync(yaml, 'utf8')).house, ref: (await loadFixture(name)).ref })]);
  } else test.skip(`${name} (normalize()): needs the ha-home-studio checkout`, () => {});
}

for (const [name, how, load] of cases) {
  describe(`${name} (${how}): site, things and lamps against Blender`, async () => {
    const { house, ref } = await load();
    const { built, lamps, rain } = await buildAll(house);
    const ours = new Map<string, Built>();
    for (const b of built) ours.set(key(b.node.name, b.node.extras ?? {}), b);

    test('every object Blender made is here, and nothing more', () => {
      const want = ref.objects.map((o) => key(o.name, o.extras)).sort();
      const have = [...ours.keys()].sort();
      expect(have).toEqual(want);
    });

    test.each(ref.objects.map((o) => [key(o.name, o.extras), o] as [string, RefObject]))('%s', (_k, o) => {
      const b = ours.get(key(o.name, o.extras));
      expect(b).toBeDefined();
      if (!b) return;
      expect(b.node.name).toBe(plain(o.name));
      for (const [k, v] of Object.entries(o.extras)) expect([k, b.node.extras?.[k]]).toEqual([k, v]);
      expect(b.exterior).toBe(o.exterior);
      const bb = boundsOf(b.node);
      if (isTree(house, o)) {
        // #745: a tree is no longer Blender's turned shape but grown, a little different in height, width and lean
        // from where it stands; it still stands on the ground where Blender's does, about as tall and as wide.
        const mid = (x: { min: number[]; max: number[] }, i: number) => (x.min[i]! + x.max[i]!) / 2;
        const size = (x: { min: number[]; max: number[] }, i: number) => x.max[i]! - x.min[i]!;
        expect(Math.abs(bb.min[2] - o.min[2])).toBeLessThanOrEqual(TOL);
        for (let i = 0; i < 2; i++) expect(Math.abs(mid(bb, i) - mid(o, i))).toBeLessThanOrEqual(TREE.at * size(o, i));
        for (let i = 0; i < 3; i++) expect(Math.abs(size(bb, i) / size(o, i) - 1)).toBeLessThanOrEqual(TREE.size);
        return;
      }
      for (let i = 0; i < 3; i++) {
        expect(Math.abs(bb.min[i] - o.min[i])).toBeLessThanOrEqual(TOL);
        expect(Math.abs(bb.max[i] - o.max[i])).toBeLessThanOrEqual(TOL);
      }
    });

    test('twin lamps', () => {
      // `outdoor` (#326: exterior lamps for simulated seasons) is Studio's own addition to the Blender twin
      expect(lamps.map(({ outdoor: _, ...l }) => l)).toEqual(ref.lamps);
      expect(lamps.some((l) => l.outdoor === true)).toBe(true);
    });

    test('the roof for rain', () => {
      expect(rain).toEqual(ref.roof);
    });
  });
}
