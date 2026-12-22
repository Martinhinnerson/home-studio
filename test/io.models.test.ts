// Round-trip public GLBs through the reader, writer and the loader used by the Home Assistant card.

import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { readGlb } from '../src/io/glb-read.ts';
import { writeGlb } from '../src/export/glb.ts';
import type { Model } from '../src/io/contracts.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const KENNEY = join(import.meta.dir, '../library/kenney');
const PUBLIC_SOFA = join(import.meta.dir, '../library/models/sofa-jattebo/model.glb');
const list = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.glb')).sort().map((f) => join(dir, f));

function glbJson(bytes: Uint8Array): any {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + dv.getUint32(12, true))));
}

/** names of the nodes that carry a mesh, in the order a depth-first walk of the scene meets them */
function meshNodeNames(j: any): string[] {
  const out: string[] = [];
  const walk = (i: number) => {
    const n = j.nodes[i];
    if (n.mesh !== undefined) out.push(n.name);
    for (const c of n.children ?? []) walk(c);
  };
  for (const r of j.scenes[j.scene ?? 0].nodes) walk(r);
  return out;
}

function bounds(model: Model) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const n of model.nodes) {
    const b = n.mesh.bounds();
    if (!b) continue;
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k]); max[k] = Math.max(max[k], b.max[k]); }
  }
  return { min, max };
}

/** the model as a flat scene (meshes already in world coordinates) */
const asScene = (m: Model): SceneNode[] => m.nodes.map((n) => ({ name: n.name, mesh: n.mesh, extras: n.extras }));

function loadThree(bytes: Uint8Array): Promise<any> {
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Promise((ok, fail) => new GLTFLoader().parse(ab, '', ok, fail));
}

async function check(file: string) {
  const bytes = new Uint8Array(readFileSync(file));
  const j = glbJson(bytes);
  const model = readGlb(bytes, { name: file });

  expect(model.nodes.map((n) => n.name)).toEqual(meshNodeNames(j));
  for (const n of model.nodes) {
    const ji = j.nodes.find((x: any) => x.name === n.name);
    expect(n.extras).toEqual(ji.extras ?? {});
  }
  const used = new Set<number>();
  for (const m of j.meshes) for (const p of m.primitives) if (p.material !== undefined) used.add(p.material);
  expect(model.materials.length).toBe(used.size);

  // sensible bounds: finite, not degenerate, smaller than a plot of land
  const b = bounds(model);
  const size = b.max.map((v, k) => v - b.min[k]);
  for (const v of [...b.min, ...b.max]) expect(Number.isFinite(v)).toBe(true);
  expect(Math.max(...size)).toBeGreaterThan(0.01);
  expect(Math.max(...size)).toBeLessThan(200);
  expect(size.filter((s) => s > 1e-4).length).toBeGreaterThanOrEqual(2);
  for (const n of model.nodes) for (const g of n.mesh.groups.values()) {
    expect(g.pos.length).toBe(g.nrm.length);
    for (let i = 0; i < g.nrm.length; i += 3) expect(Math.abs(Math.hypot(g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]) - 1)).toBeLessThan(1e-4);
  }

  // written back and loaded by three.js: same names, triangles and bounds (y up)
  const out = writeGlb(asScene(model), { generator: 'home-studio test' });
  const gltf = await loadThree(out);
  const names: string[] = [];
  let triangles = 0;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o: any) => {
    if (o.parent === gltf.scene) names.push(o.name);
    if (o.isMesh) triangles += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3;
  });
  const sanitize = (s: string) => THREE.PropertyBinding.sanitizeNodeName(s);
  expect(names.map((n) => n.replace(/_\d+$/, ''))).toEqual(model.nodes.map((n) => sanitize(n.name)).map((n) => n.replace(/_\d+$/, '')));
  expect(triangles).toBe(model.nodes.reduce((s, n) => s + n.mesh.triangles(), 0));
  const box = new THREE.Box3().setFromObject(gltf.scene);
  // house (x, y, z) -> three (x, z, -y)
  expect(box.min.x).toBeCloseTo(b.min[0], 4);
  expect(box.max.x).toBeCloseTo(b.max[0], 4);
  expect(box.min.y).toBeCloseTo(b.min[2], 4);
  expect(box.max.y).toBeCloseTo(b.max[2], 4);
  expect(box.min.z).toBeCloseTo(-b.max[1], 4);
  expect(box.max.z).toBeCloseTo(-b.min[1], 4);

  // and our reader reads our own output to the same model
  const again = readGlb(out);
  expect(again.nodes.map((n) => n.name)).toEqual(model.nodes.map((n) => n.name));
  expect(again.materials.map((m) => [m.name, m.color, m.alpha])).toEqual(model.materials.map((m) => [m.name, m.color, m.alpha]));
  return { j, model };
}

const kenney = list(KENNEY);

describe('public model library', () => {
  test(`reads, writes and loads all ${kenney.length} Kenney models`, async () => {
    expect(kenney.length).toBeGreaterThan(0);
    for (const file of kenney) await check(file);
  }, 60_000);

  test('preserves the public sofa model through the GLB round trip', async () => {
    const { model } = await check(PUBLIC_SOFA);
    expect(model.nodes.length).toBeGreaterThan(0);
  });
});

const modelDirectory = process.env.TEST_MODEL_DIRECTORY;
if (modelDirectory) {
  describe('explicitly supplied models', () => {
    for (const file of list(modelDirectory)) {
      test(file.split('/').pop()!, async () => { await check(file); }, 60_000);
    }
  });
}
