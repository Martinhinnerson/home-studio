// #309: the cost report of a built GLB, a profile verdict, and a --profile build that keeps every interactive id.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { Mesh } from '../src/geom/mesh.ts';
import type { Material } from '../src/geom/materials.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { writeGlb } from '../src/export/glb.ts';
import { DEVICE_PROFILES, glbCost, glbParts, verdict, type Profile } from '../src/export/cost.ts';
import { optimizeScene, simplifyMesh } from '../src/export/optimize.ts';
import { buildFor, lostIds } from '../src/cli/cost.ts';

const mat = (name: string, color = '#808080'): Material => ({ key: name, name, color, rough: 1, metal: 0, alpha: 1, extras: {} });
const wood = mat('Wood', '#a07040'), cloth = mat('Cloth', '#4060a0'), paint = mat('Paint');

function chair(): Mesh {
  const m = new Mesh();
  m.box(0, 0, 0.5, 0.5, 0, 0.45, wood);
  m.box(0.05, 0.05, 0.45, 0.45, 0.45, 0.5, cloth);
  return m;
}

/** A fictional floor: 4 identical chairs, a table, a lamp bound to HA, a wall, and a tree in the garden. */
function scene(): SceneNode[] {
  const wall = new Mesh(); wall.box(0, 0, 5, 0.2, 0, 2.5, paint);
  const table = new Mesh(); table.box(0, 0, 1.6, 0.9, 0.7, 0.75, wood);
  const lamp = new Mesh(); lamp.cyl(0, 0, 0.2, 0, 0.3, cloth);
  const tree = new Mesh(); tree.ball(0, 0, 3, 1.5, cloth, 1, 12, 20); tree.cyl(0, 0, 0.15, 0, 2, wood);
  return [{ name: 'floor_g', extras: { floor: 'g', floor_z: 0 }, children: [
    { name: 'Walls', mesh: wall, extras: { role: 'walls' } },
    ...[0, 1, 2, 3].map((i): SceneNode => ({ name: `Chair ${i + 1}`, mesh: chair(), loc: [i, 2, 0], rot: i * 90, extras: { role: 'furniture', uid: `g:chair:c${i}`, src: `g.furniture[${i}]` } })),
    { name: 'Table', mesh: table, loc: [1, 3, 0], extras: { role: 'furniture', uid: 'g:table:t' } },
    { name: 'Lamp Ceiling', mesh: lamp, loc: [2, 2, 2.3], extras: { role: 'lamp', entity_id: 'light.ceiling' } },
    { name: 'Oak', mesh: tree, loc: [10, 10, 0], extras: { role: 'ground_item', uid: 'site:tree:oak' } },
  ] }];
}

/** Every triangle of the tree in floor coordinates, rounded: what the scene looks like, whatever its nodes. */
function worldTris(nodes: SceneNode[], keep: (n: SceneNode) => boolean = () => true): string[] {
  const out: string[] = [];
  const walk = (n: SceneNode, into: Mesh) => {
    const local = new Mesh();
    if (n.mesh && keep(n)) local.add(n.mesh);
    for (const c of n.children ?? []) walk(c, local);
    into.add(local, n.loc ?? [0, 0, 0], n.rot ?? 0, n.scale ?? [1, 1, 1]);
  };
  const all = new Mesh();
  nodes.forEach((n) => walk(n, all));
  for (const g of all.groups.values()) for (let i = 0; i < g.pos.length; i += 9) {
    const v = [0, 1, 2].map((k) => g.pos.slice(i + 3 * k, i + 3 * k + 3).map((x) => x.toFixed(3)).join(',')).sort();
    out.push(`${g.material.name}:${v.join(' ')}`);
  }
  return out.sort();
}

describe('cost report', () => {
  test('draw calls, triangles, categories, repeats and materials of a fictional floor', () => {
    const r = glbCost(writeGlb(scene()));
    // walls 1 + chairs 4×2 + table 1 + lamp 1 + tree 2
    expect(r.totals.drawCalls).toBe(13);
    expect(r.totals.nodes).toBe(8);
    expect(r.totals.materials).toBe(3);
    expect(r.byFloor.g.drawCalls).toBe(13);
    expect(r.byCategory.furniture).toEqual({ drawCalls: 9, triangles: 4 * 24 + 12, nodes: 5 });
    expect(r.byCategory.lamps.nodes).toBe(1);
    expect(r.byCategory.trees.nodes).toBe(1);
    expect(r.byCategory.walls.triangles).toBe(12);
    // the four chairs: one group (turning a node does not change its mesh)
    expect(r.repeats).toEqual([{ name: 'Chair 1', count: 4, drawCalls: 8, triangles: 96, category: 'furniture', interactive: false }]);
    expect(r.nodes.find((n) => n.name === 'Lamp Ceiling')!.interactive).toBe(true);
    expect(r.nodes.find((n) => n.name === 'Table')!.interactive).toBe(false);
  });

  test('textures: count, memory by resolution and a profile limit', () => {
    // a GLB with one 4096×2048 PNG (only its header is read)
    const png = new Uint8Array(33); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    const dv = new DataView(png.buffer); dv.setUint32(16, 4096); dv.setUint32(20, 2048);
    const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, scenes: [{}], scene: 0, images: [{ name: 'bark', bufferView: 0, mimeType: 'image/png' }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 33 }], buffers: [{ byteLength: 36 }] }) + '  ');
    const jl = (json.length + 3) & ~3, glb = new Uint8Array(12 + 8 + jl + 8 + 36), g = new DataView(glb.buffer);
    g.setUint32(0, 0x46546c67, true); g.setUint32(4, 2, true); g.setUint32(8, glb.length, true);
    g.setUint32(12, jl, true); g.setUint32(16, 0x4e4f534a, true); glb.fill(0x20, 20, 20 + jl); glb.set(json, 20);
    g.setUint32(20 + jl, 36, true); g.setUint32(24 + jl, 0x004e4942, true); glb.set(png, 28 + jl);
    const r = glbCost(glb);
    expect(r.totals.textures).toBe(1);
    expect(r.byResolution['4096x2048'].count).toBe(1);
    expect(r.totals.textureBytes).toBe(Math.round(4096 * 2048 * 4 * 4 / 3));
    const v = verdict(r, 'tablet');
    expect(v.checks.find((c) => c.metric === 'maxTexture')!.status).toBe('over');
    expect(v.offenders[0].fix).toContain('downsize to 2048');
    expect(verdict(r, 'desktop').checks.find((c) => c.metric === 'maxTexture')!.status).toBe('ok');
  });

  test('a verdict: over budget on a phone, the worst offenders first, at most five', () => {
    const many: SceneNode[] = [{ name: 'floor_g', extras: { floor: 'g' }, children: Array.from({ length: 120 }, (_, i): SceneNode => (
      { name: `Box ${i}`, mesh: chair(), loc: [i % 10, Math.floor(i / 10), 0], scale: [1 + (i % 7) / 10, 1, 1], extras: { role: 'furniture' } })) }];
    const r = glbCost(writeGlb(many));
    const v = verdict(r, 'phone');
    expect(v.status).toBe('over');
    expect(v.checks.find((c) => c.metric === 'drawCalls')).toMatchObject({ value: 240, budget: DEVICE_PROFILES.phone.drawCalls, status: 'over' });
    expect(v.offenders.length).toBeLessThanOrEqual(5);
    expect(v.offenders[0].fix).toMatch(/instanced|merge/);
    expect(verdict(r, 'desktop').status).toBe('ok');
  });
});

describe('--profile build', () => {
  const mergeOnly: Profile = { ...DEVICE_PROFILES.tablet, build: { merge: true, simplifyMinTriangles: 0, simplifyCell: 0 } };

  test('merging bakes static parts into one node per kind, the scene unchanged, interactive nodes untouched', () => {
    const before = scene();
    const { nodes, report } = optimizeScene(before, mergeOnly, new Set());
    expect(report.merged).toEqual({ parts: 5, into: 1 });   // chairs + table: one furniture node; the tree alone stays
    const kids = nodes[0].children!.map((n) => n.name);
    expect(kids).toContain('Lamp Ceiling');
    expect(kids).toContain('Walls');
    expect(kids).not.toContain('Chair 1');
    expect(nodes[0].children!.find((n) => n.name === 'Lamp Ceiling')).toEqual(before[0].children!.find((n) => n.name === 'Lamp Ceiling'));
    expect(worldTris(nodes)).toEqual(worldTris(before));
    const r = glbCost(writeGlb(nodes));
    expect(r.totals.drawCalls).toBe(1 + 2 + 1 + 2);         // walls, merged furniture (wood, cloth), lamp, tree
  });

  test('a name twin.json uses is never merged', () => {
    const { nodes } = optimizeScene(scene(), mergeOnly, new Set(['Table']));
    expect(nodes[0].children!.map((n) => n.name)).toContain('Table');
  });

  test('simplifying keeps the shape roughly and cuts triangles', () => {
    const m = new Mesh(); m.ball(0, 0, 3, 1.5, cloth, 1, 16, 24);
    const s = simplifyMesh(m, 0.4);
    expect(s.triangles()).toBeLessThan(m.triangles() / 2);
    expect(s.triangles()).toBeGreaterThan(20);
    const a = m.bounds()!, b = s.bounds()!;
    for (let k = 0; k < 3; k++) { expect(Math.abs(a.min[k] - b.min[k])).toBeLessThan(0.4); expect(Math.abs(a.max[k] - b.max[k])).toBeLessThan(0.4); }
  });

  test('an example house: fewer draw calls with --profile tablet, every id twin.json and building.json name still resolves', async () => {
    const file = join(import.meta.dir, '../examples/bungalow/house.yaml');
    const before = await buildFor(file), after = await buildFor(file, 'tablet');
    const a = glbCost(before.glb, { named: before.named }), b = glbCost(after.glb, { named: after.named });
    expect(b.totals.drawCalls).toBeLessThan(a.totals.drawCalls * 0.85);
    expect(after.optimized!.merged.parts).toBeGreaterThan(10);
    expect(lostIds(before.glb, after.glb, before.named)).toEqual([]);
    // every node bound to HA keeps its name and extras
    const bound = (glb: Uint8Array) => (glbParts(glb).json.nodes as any[]).filter((n) => n.extras?.entity_id).map((n) => JSON.stringify([n.name, n.extras])).sort();
    expect(bound(after.glb)).toEqual(bound(before.glb));
    const noTime = (t: any) => ({ ...t, build: { ...t.build, at: '' } });
    expect(noTime(after.result.twin)).toEqual(noTime(before.result.twin));
  });
});
