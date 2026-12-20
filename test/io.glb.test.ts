import { describe, expect, test } from 'bun:test';
import { Mesh, type V3 } from '../src/geom/mesh.ts';
import { Materials, type Material } from '../src/geom/materials.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { writeGlb, hexToLinear, srgbToLinear } from '../src/export/glb.ts';
import { readGlb, linearToHex, linearToSrgb } from '../src/io/glb-read.ts';

function glbJson(bytes: Uint8Array): any {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + dv.getUint32(12, true))));
}

/** Triangles of a mesh as sorted strings, rounded, so two meshes can be compared regardless of order. */
function tris(m: Mesh, mat?: (x: Material) => string): string[] {
  const out: string[] = [];
  for (const g of m.groups.values()) {
    for (let i = 0; i < g.pos.length; i += 9) {
      const v: string[] = [];
      for (let k = 0; k < 3; k++) {
        const o = i + 3 * k;
        v.push([...g.pos.slice(o, o + 3), ...g.nrm.slice(o, o + 3)].map((x) => (Math.round(x * 1e4) / 1e4 + 0).toFixed(4)).join(','));
      }
      // rotate so the smallest vertex comes first (keeps the winding)
      const s = v.indexOf([...v].sort()[0]);
      out.push((mat ? mat(g.material) + ':' : '') + [v[s], v[(s + 1) % 3], v[(s + 2) % 3]].join(' | '));
    }
  }
  return out.sort();
}

function scene() {
  const mats = new Materials({ my_glass: { like: 'glass', name: 'My glass' } });
  const wood = mats.get('oak'), glass = mats.get('my_glass'), glow = mats.glow('light.kitchen');
  glow.emissive = '#ffcc88';
  const box = new Mesh();
  box.box(0, 0, 1, 2, 0, 0.5, wood, glass);       // two materials: top is glass
  const lamp = new Mesh();
  lamp.cyl(0, 0, 0.1, 0, 0.3, glow, 8);
  const roots: SceneNode[] = [{
    name: 'Floor ground', extras: { floor: 'ground', floor_z: 0, gone: undefined, nothing: null },
    children: [
      { name: 'Table', mesh: box, loc: [2, 3, 0.1], rot: 90, extras: { role: 'furniture', uid: 'f1', nested: { a: 1, b: null } } },
      { name: 'Empty', mesh: new Mesh(), loc: [1, 1, 1] },
      {
        name: 'Group', loc: [5, 0, 0], rot: 30, scale: [2, 1, 1],
        children: [{ name: 'Lamp', mesh: lamp, loc: [0, 1, 2], extras: { entity_id: 'light.kitchen' } }],
      },
    ],
  }];
  return { roots, wood, glass, glow, box, lamp };
}

/** a mesh transformed the way a node (and its parents) would place it, in house coordinates */
function placed(m: Mesh, chain: { loc?: V3; rot?: number; scale?: V3 }[]): Mesh {
  let cur = m;
  for (const t of [...chain].reverse()) {
    const next = new Mesh();
    next.add(cur, t.loc ?? [0, 0, 0], t.rot ?? 0, t.scale ?? [1, 1, 1]);
    cur = next;
  }
  return cur;
}

describe('colour conversion', () => {
  test('sRGB <-> linear like Blender', () => {
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBeCloseTo(1, 12);
    expect(srgbToLinear(0.04)).toBeCloseTo(0.04 / 12.92, 12);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.21404, 5);
    for (let c = 0; c <= 255; c++) expect(Math.round(linearToSrgb(srgbToLinear(c / 255)) * 255)).toBe(c);
    expect(linearToHex(hexToLinear('#c99b6a'))).toBe('#c99b6a');
  });
});

describe('writeGlb', () => {
  test('a valid GLB container, deterministic', () => {
    const a = writeGlb(scene().roots), b = writeGlb(scene().roots);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const dv = new DataView(a.buffer, a.byteOffset, a.byteLength);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(4, true)).toBe(2);
    expect(dv.getUint32(8, true)).toBe(a.byteLength);
    expect(a.byteLength % 4).toBe(0);
    const jl = dv.getUint32(12, true);
    expect(jl % 4).toBe(0);
    expect(dv.getUint32(16, true)).toBe(0x4e4f534a);
    expect(dv.getUint32(20 + jl + 4, true)).toBe(0x004e4942);
    const j = glbJson(a);
    expect(j.asset).toEqual({ version: '2.0', generator: 'home-studio' });
    expect(glbJson(writeGlb([], { generator: 'x' })).asset.generator).toBe('x');
    for (const v of j.bufferViews) expect(v.byteOffset % 4).toBe(0);
  });

  test('nodes, transforms, extras and materials in the JSON', () => {
    const j = glbJson(writeGlb(scene().roots));
    expect(j.scenes[0].nodes).toEqual([0]);
    const byName = Object.fromEntries(j.nodes.map((n: any) => [n.name, n]));
    expect(byName['Floor ground'].extras).toEqual({ floor: 'ground', floor_z: 0 });
    expect(byName['Floor ground'].mesh).toBeUndefined();
    expect(byName.Table.extras).toEqual({ role: 'furniture', uid: 'f1', nested: { a: 1 } });
    expect(byName.Table.translation).toEqual([2, 0.1, -3]);
    const s = Math.SQRT1_2;
    expect(byName.Table.rotation[0]).toBe(0);
    expect(byName.Table.rotation[1]).toBeCloseTo(s, 12);
    expect(byName.Table.rotation[3]).toBeCloseTo(s, 12);
    expect(byName.Empty.mesh).toBeUndefined();
    expect(byName.Group.scale).toEqual([2, 1, 1]);
    expect(j.meshes[byName.Table.mesh].primitives.length).toBe(2);
    // deduplicated: a flat box has 24 distinct vertices (20 wood, 4 glass)
    const counts = j.meshes[byName.Table.mesh].primitives.map((p: any) => j.accessors[p.attributes.POSITION].count);
    expect(counts.sort()).toEqual([20, 4]);
    const glass = j.materials.find((m: any) => m.name === 'My glass');
    expect(glass.alphaMode).toBe('BLEND');
    expect(glass.extras).toEqual({ glass: 1 });
    expect(glass.pbrMetallicRoughness.baseColorFactor[3]).toBe(0.3);
    const oak = j.materials.find((m: any) => m.name === 'Oak');
    expect(oak.alphaMode).toBeUndefined();
    expect(oak.pbrMetallicRoughness.roughnessFactor).toBe(0.6);
    const glow = j.materials.find((m: any) => m.name === 'Glow light.kitchen');
    expect(glow.emissiveFactor[0]).toBeCloseTo(1, 6);
    expect(glow.extras).toEqual({ entity_id: 'light.kitchen' });
  });

  test('POSITION min/max match the data, uint32 indices for big meshes', () => {
    const m = new Mesh();
    const mat = new Materials().get('white');
    for (let i = 0; i < 23334; i++) m.tri([i, 0, 0], [i, 1, 0], [i, 0, 1], mat);   // ~70000 distinct vertices
    const bytes = writeGlb([{ name: 'big', mesh: m }]);
    const j = glbJson(bytes);
    expect(j.accessors[j.meshes[0].primitives[0].indices].componentType).toBe(5125);
    const pa = j.accessors[0];
    expect(pa.min).toEqual([0, 0, -0 - 1]);
    expect(pa.max[0]).toBe(23333);
    const back = readGlb(bytes);
    expect(back.nodes[0].mesh.triangles()).toBe(m.triangles());
  });
});

describe('readGlb', () => {
  test('round trip: positions, normals, extras, materials', () => {
    const s = scene();
    const model = readGlb(writeGlb(s.roots), { name: 'test' });
    expect(model.nodes.map((n) => n.name)).toEqual(['Table', 'Lamp']);
    const [table, lamp] = model.nodes;
    expect(table.extras).toEqual({ role: 'furniture', uid: 'f1', nested: { a: 1 } });
    expect(lamp.extras).toEqual({ entity_id: 'light.kitchen' });
    expect(table.origin.map((v) => +v.toFixed(6))).toEqual([2, 3, 0.1]);

    const name = (m: Material) => m.name;
    expect(tris(table.mesh, name)).toEqual(tris(placed(s.box, [{ loc: [2, 3, 0.1], rot: 90 }]), name));
    expect(tris(lamp.mesh, name)).toEqual(tris(placed(s.lamp, [{ loc: [5, 0, 0], rot: 30, scale: [2, 1, 1] }, { loc: [0, 1, 2] }]), name));

    const o = lamp.origin;   // (0,1,2) scaled x2 in x (nothing), turned 30°, moved by (5,0,0)
    expect(o[0]).toBeCloseTo(5 - Math.sin(Math.PI / 6), 6);
    expect(o[1]).toBeCloseTo(Math.cos(Math.PI / 6), 6);
    expect(o[2]).toBeCloseTo(2, 6);

    const mats = Object.fromEntries(model.materials.map((m) => [m.key, m]));
    expect(Object.keys(mats).sort()).toEqual(['glb:Glow light.kitchen', 'glb:My glass', 'glb:Oak']);
    for (const orig of [s.wood, s.glass, s.glow]) {
      const m = mats['glb:' + orig.name];
      expect(m.name).toBe(orig.name);
      expect(m.color).toBe(orig.color);
      expect(m.rough).toBeCloseTo(orig.rough, 6);
      expect(m.metal).toBeCloseTo(orig.metal, 6);
      expect(m.alpha).toBeCloseTo(orig.alpha, 6);
      expect(m.extras).toEqual(orig.extras);
    }
    expect(mats['glb:Glow light.kitchen'].emissive).toBe('#ffcc88');
    expect(mats['glb:Oak'].emissive).toBeUndefined();
  });

  test('a mirrored node keeps its triangles facing out', () => {
    const mat = new Materials().get('white');
    const box = new Mesh();
    box.box(0, 0, 1, 1, 0, 1, mat);
    const model = readGlb(writeGlb([{ name: 'm', mesh: box, scale: [-1, 1, 1] }]));
    expect(tris(model.nodes[0].mesh)).toEqual(tris(placed(box, [{ scale: [-1, 1, 1] }])));
  });

  test('a .gltf with a data URI, matrix transforms and no normals', () => {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const b64 = btoa(String.fromCharCode(...new Uint8Array(pos.buffer)));
    const gltf = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: 36, uri: 'data:application/octet-stream;base64,' + b64 }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      nodes: [{ name: 'tri', mesh: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1] }],
    };
    const model = readGlb(new TextEncoder().encode(JSON.stringify(gltf)));
    expect(model.nodes.length).toBe(1);
    const n = model.nodes[0];
    expect(n.origin).toEqual([10, -30, 20]);
    const g = [...n.mesh.groups.values()][0];
    expect(g.pos).toEqual([10, -30, 20, 11, -30, 20, 10, -30, 21]);
    expect(g.nrm.slice(0, 3)).toEqual([0, -1, 0]);           // glTF +z faces house -y
    expect(g.material.key).toBe('glb:Default');
  });

  test('bad input gives a clear error', () => {
    expect(() => readGlb(new Uint8Array([1, 2, 3, 4]), { name: 'x.glb' })).toThrow(/x.glb: not a GLB/);
  });
});
