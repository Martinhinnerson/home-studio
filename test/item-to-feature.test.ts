// item.to-feature (#861): a placed paving, hedge, fence, pond or flowerbed made a drawn one. It looks the same within
// a tolerance, keeps its identity, is one edit, and only happens when asked for.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { canBeDrawn, placedDrawnNote } from '../src/core/ops/item-to-feature.ts';
import { shedCommands } from '../src/app/shed-add.ts';
import { faceNormal, type V3 } from '../src/geom/mesh.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const DIR = join(import.meta.dir, 'fixtures/viewer/small-villa');
const VILLA = readFileSync(join(DIR, 'house.yaml'), 'utf8');

const run = (text: string, ...commands: Record<string, unknown>[]) => {
  const doc = HouseDocument.parse(text), changes = applyCommands(doc, commands as unknown as EditCommand[]);
  return { doc, changes, text: doc.toString() };
};
const house = (text: string) => HouseDocument.parse(text).house({ dir: DIR });

const readFile = async (p: string) => new Uint8Array(await Bun.file(join(import.meta.dir, '..', p.startsWith('library:') ? `library/${p.slice(8)}` : p)).arrayBuffer());
/** A node's box, its upward area and materials, in the site's coordinates. */
async function seen(text: string, uid: string) {
  const built = await build(house(text), { modelOnly: true, readFile });
  // the scene's nodes with their place added up from their parents' (the floor roots)
  const nodes: SceneNode[] = [];
  const walk = (n: SceneNode, at: number[]) => {
    const loc = [0, 1, 2].map((i) => at[i]! + (n.loc?.[i] ?? 0)) as V3;
    if (n.extras?.uid === uid && n.mesh) nodes.push({ ...n, loc });
    for (const c of n.children ?? []) walk(c, loc);
  };
  for (const n of built.nodes) walk(n, [0, 0, 0]);
  expect(nodes.length).toBeGreaterThan(0);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], mats = new Map<string, number>();
  for (const n of nodes) {
    const r = ((n.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    for (const [m, g] of n.mesh!.groups) {
      for (let i = 0; i < g.pos.length; i += 9) {
        const tri = [0, 3, 6].map((k) => {
          const [x, y, z] = [g.pos[i + k]!, g.pos[i + k + 1]!, g.pos[i + k + 2]!];
          return [n.loc![0] + x * c - y * s, n.loc![1] + x * s + y * c, n.loc![2] + z] as V3;
        }) as [V3, V3, V3];
        for (const p of tri) p.forEach((v, a) => { min[a] = Math.min(min[a]!, v); max[a] = Math.max(max[a]!, v); });
        const [a, b, d] = tri, up = ((b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0])) / 2;
        const key = m.key.split('|')[0]!;
        mats.set(key, (mats.get(key) ?? 0) + (faceNormal(tri)[2] > 0.9 ? Math.abs(up) : 0));
      }
    }
  }
  return { min, max, mats };
}

const near = (a: number[], b: number[], tol: number[]) => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(tol[i]!));
const uidOf = (name: string) => house(VILLA).site.outdoor.find((o) => o.name === name)!;

describe('the five kinds in small-villa look the same', () => {
  // the item's name; how far its box may move in x, y, z; the material compared by upward area
  const CASES: [string, number[], string][] = [
    ['paving', [0.005, 0.005, 0.07], ''], ['hedge', [0.12, 0.12, 0.05], 'hedge'], ['fence', [0.07, 0.07, 0.07], ''],
    ['water', [0.1, 0.1, 0.5], 'pond'], ['flowerbed', [0.12, 0.12, 0.06], 'soil'],
  ];
  for (const [type, tol, main] of CASES) {
    test(type, async () => {
      const it = house(VILLA).site.outdoor.find((o) => o.type === type)!;
      expect(it).toBeTruthy();
      const r = run(VILLA, { op: 'item.to-feature', id: it.uid });
      const h = house(r.text), f = h.site.features!.find((x) => x.uid === it.uid)!;
      expect(f).toBeTruthy();
      expect(f.name).toBe(it.name ?? f.name);
      expect(h.site.outdoor.some((o) => o.uid === it.uid)).toBe(false);
      const a = await seen(VILLA, it.uid), b = await seen(r.text, it.uid);
      near([b.min[0]!, b.min[1]!], [a.min[0]!, a.min[1]!], tol);
      near([b.max[0]!, b.max[1]!], [a.max[0]!, a.max[1]!], tol);
      expect(Math.abs(b.max[2]! - a.max[2]!)).toBeLessThanOrEqual(type === 'water' ? 0.15 : tol[2]!);
      const material = String(it.material ?? main);
      expect(b.mats.has(material)).toBe(true);
      expect(a.mats.has(material)).toBe(true);
      // (the pond's water runs on under its stone edge)
      if (type === 'paving') expect(Math.abs(b.mats.get(material)! / a.mats.get(material)! - 1)).toBeLessThan(0.03);
    });
  }

  test('every one of them converts, one batch, and the house stays good', () => {
    const before = house(VILLA), list = before.site.outdoor.filter(canBeDrawn);
    const r = run(VILLA, ...list.map((o) => ({ op: 'item.to-feature', id: o.uid })));
    const after = house(r.text);
    expect(after.site.features!.map((f) => f.uid).sort()).toEqual([...(before.site.features ?? []).map((f) => f.uid), ...list.map((o) => o.uid)].sort());
    expect(after.site.outdoor.length).toBe(before.site.outdoor.length - list.length);
    // the others keep their ids
    expect(after.site.outdoor.map((o) => o.uid)).toEqual(before.site.outdoor.filter((o) => !canBeDrawn(o)).map((o) => o.uid));
    expect(placedDrawnNote(after, r.doc.raw())).toBeNull();
  });
});

const MADE_UP = `# a made-up house
house: Test
floors:
  - id: ground
    name: Ground
    z: 0
    height: 2.5
    walls:
      - [0, 0, 6, 0]
    rooms: []
site:
  plot: [-20, -20, 20, 20]
  outdoor:
    # the yard by the door
    - {type: paving, id: yard, name: Yard, at: [10, 10], size: [4, 2], rot: 90, material: slabs}  # laid long ago
    - {type: paving, rect: [-8, 2, -6, 4], material: decking, h: 0.25, entity: light.deck}
    - type: hedge
      name: Screen
      at: [-10, -10] # by the lane
      size: [0.6, 5, 1.3]
    - {type: water, at: [8, -8], size: [2, 1.4], rim: false}
    - {type: tree, at: [3, 9]}
house_parts:
  - {id: garden, name: Garden, members: ["site.outdoor[2]", "site.outdoor[4]"]}
`;

describe('what is kept', () => {
  test('turn, comments, id, entity, level of detail and parts', () => {
    const before = house(MADE_UP), hedge = before.site.outdoor[2]!.uid, deck = before.site.outdoor[1]!.uid;
    const r = run(MADE_UP, { op: 'item.to-feature', id: 'yard' }, { op: 'item.to-feature', id: deck }, { op: 'item.to-feature', id: hedge });
    const h = house(r.text), by = (uid: string) => h.site.features!.find((f) => f.uid === uid)!;
    expect(by('yard').type).toBe('paving');
    expect(by('yard').pattern).toBe('slabs');
    // turned a quarter: 4 m now runs along y
    expect(by('yard').points.map((p) => p.join(',')).sort()).toEqual(['11,12', '11,8', '9,12', '9,8']);
    expect(by(deck).type).toBe('deck');
    expect(by(deck).height).toBe(0.25);
    expect(by(deck).entity).toBe('light.deck');
    expect(by(hedge).width).toBe(0.6);
    expect(by(hedge).points).toEqual([[-10, -12.5], [-10, -7.5]]);
    for (const c of ['# a made-up house', '# the yard by the door', '# laid long ago', '# by the lane']) expect(r.text).toContain(c);
    // the part that named things by their place names them by id
    const part = h.parts![0]!;
    expect(part.missing).toEqual([]);
    expect(part.members).toEqual([hedge, before.site.outdoor[4]!.uid]);
    expect(r.changes[2]!.notes).toEqual(['the leafy bumps on top of the hedge are not drawn']);
  });

  test('one command is one edit, and opening converts nothing', () => {
    const doc = HouseDocument.parse(MADE_UP);
    doc.house();
    expect(doc.toString()).toBe(MADE_UP);
    expect(placedDrawnNote(house(MADE_UP), doc.raw())!.count).toBe(4);
    expect(run(MADE_UP, { op: 'item.to-feature', id: 'yard' }).changes.length).toBe(1);
  });

  test('a pond without stones, and the last one leaving the list', () => {
    const uid = house(MADE_UP).site.outdoor[3]!.uid;
    const r = run(MADE_UP, { op: 'item.to-feature', id: uid });
    expect(house(r.text).site.features![0]!.rim).toBeNull();
    const one = MADE_UP.slice(0, MADE_UP.indexOf('  outdoor:')) + '  outdoor:\n    - {type: fence, at: [0, 9], size: [6, 0.05, 1]}\n';
    const only = run(one, { op: 'item.to-feature', id: 'site:fence:fence' });
    expect(only.text).not.toContain('outdoor');
    expect(house(only.text).site.features![0]).toMatchObject({ type: 'fence', style: 'board', height: 1, uid: 'site:fence:fence' });
  });

  test('a flowerbed keeps its flowers, and they can be edited', () => {
    const text = `${MADE_UP.slice(0, MADE_UP.indexOf('  outdoor:'))}  outdoor:\n    - {type: flowerbed, rect: [0, 8, 3, 9], colors: ["#e2577a"], density: 4}\n`;
    const r = run(text, { op: 'item.to-feature', id: 'site:flowerbed:flowerbed' });
    expect(house(r.text).site.features![0]).toMatchObject({ type: 'bed', colors: ['#e2577a'], density: 4, height: 0.06 });
    const s = run(r.text, { op: 'feature.set', feature: 'site:flowerbed:flowerbed', density: 2 });
    expect(house(s.text).site.features![0]!.density).toBe(2);
  });
});

describe('what is refused', () => {
  const with_ = (entry: string) => `${MADE_UP.slice(0, MADE_UP.indexOf('  outdoor:'))}  outdoor:\n    - ${entry}\n`;
  const fails = (entry: string, why: RegExp) => expect(() => run(with_(entry), { op: 'item.to-feature', id: 'it' })).toThrow(why);

  test('with a plain reason', () => {
    fails('{type: tree, id: it, at: [1, 9]}', /only a placed/);
    fails('{type: hedge, id: it, at: [1, 9], planted: 2026-01-01, mature_years: 4}', /years to grow/);
    fails('{type: flowerbed, id: it, at: [1, 9], planted: 2026-01-01}', /not which plant/);
    fails('{type: hedge, id: it, at: [1, 9], level: ground}', /held at the floor/);
    fails('{type: fence, id: it, at: [1, 9], exterior: true, keep_materials: true}', /keep_materials/);
    fails('{type: paving, id: it, at: [1, 9], model: lib:sofa}', /3D model/);
  });

  test('a confirmed measurement needs unlock; guessed and reconfirmed marks follow', () => {
    const entry = '{type: hedge, id: it, at: [1, 9], size: [3, 0.5, 1], confirmed: [size], guessed: [position]}';
    fails(entry, /confirmed/);
    const r = run(with_(entry), { op: 'unlock', quantities: ['it:size'], reconfirm: true }, { op: 'item.to-feature', id: 'it' });
    expect(r.doc.raw().site.features[0].confirmed).toBe('all');
    const g = run(with_('{type: paving, id: it, at: [1, 9], guessed: [size]}'), { op: 'item.to-feature', id: 'it' });
    expect(g.doc.raw().site.features[0].guessed).toEqual(['position']);
  });
});

test('check says it once, as information', async () => {
  const p = Bun.spawnSync(['bun', 'src/cli/main.ts', 'check', join(DIR, 'house.yaml')], { cwd: join(import.meta.dir, '..') });
  const out = p.stdout.toString();
  expect(out.split('\n').filter((l) => l.includes('item.to-feature')).length).toBe(1);
  expect(out.split('\n').find((l) => l.includes('item.to-feature'))!.startsWith('info: ')).toBe(true);
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)

describe('the Building tool\'s shed', () => {
  test('one edit: a one-room building with a door and a roof, turned where asked', () => {
    for (const rot of [0, 90]) {
      const base = MADE_UP.slice(0, MADE_UP.indexOf('  outdoor:'));
      const doc = HouseDocument.parse(base);
      applyCommands(doc, shedCommands(doc.raw(), 'Shed', [10, 5], rot));
      const h = house(doc.toString()), f = h.floors.find((x) => x.building === 'Shed')!;
      expect(f.rooms.length).toBe(1);
      expect(f.doors.length).toBe(1);
      expect(h.site.roofs.some((r) => r.floor === f.id)).toBe(true);
    }
  });
});

describe('on sloping ground', () => {
  const slope = (entry: string) => `${MADE_UP.slice(0, MADE_UP.indexOf('  outdoor:'))}  terrain:
    points:
      - {at: [-20, -20], h: 0}
      - {at: [20, -20], h: 2}
      - {at: [20, 20], h: 2}
      - {at: [-20, 20], h: 0}
  outdoor:
    - ${entry}
`;
  test('thin paving and a hedge follow it, thick paving is refused', () => {
    const thin = run(slope('{type: paving, id: it, at: [10, 10], size: [4, 4]}'), { op: 'item.to-feature', id: 'it' });
    expect(house(thin.text).site.features![0]!.type).toBe('paving');
    expect(thin.changes[0]!.codes).toContain('slope');
    expect(() => run(slope('{type: paving, id: it, at: [10, 10], size: [4, 4], h: 0.3}'), { op: 'item.to-feature', id: 'it' })).toThrow(/sloping ground/);
  });
});

test('it still belongs to its building (#857)', () => {
  const r = run(VILLA, { op: 'item.set', id: uidOf('Street').uid, building: 'house' }, { op: 'item.to-feature', id: uidOf('Street').uid });
  expect(r.doc.raw().site.features.at(-1)).toMatchObject({ name: 'Street', building: 'house' });
});
