// #1010: the colour shown before a click is on exactly what the click changes. In every example house each wall face, floor
// and piece is painted in a colour of its own, the house is built, and what is drawn in that colour is held against what
// the preview showed on the house before. What cannot be shown truly is not shown at all.
import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as THREE from 'three';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { paint, type PaintChange } from '../src/core/ops/paint.ts';
import { facesOf } from '../src/app/paint-preview.ts';
import { MaterialCache, toThree } from '../src/app/three-scene.ts';
import { toWire } from '../src/app/wire.ts';

const ROOT = join(import.meta.dir, '..');
const readFile = async (p: string) => new Uint8Array(await Bun.file(p.startsWith('library:') ? join(ROOT, 'library', p.slice(8)) : join(ROOT, p)).arrayBuffer());
async function model(doc: HouseDocument): Promise<THREE.Group> {
  const mats = new MaterialCache(), g = new THREE.Group();
  for (const n of (await build(doc.house(), { readFile, lenient: true, planned: true } as any)).nodes) g.add(toThree(toWire(n), mats));
  g.updateMatrixWorld(true);
  return g;
}
type Tri = THREE.Triangle;
const area = (l: Tri[]) => l.reduce((n, t) => n + t.getArea(), 0);
/** Every triangle by the colour it is drawn in. */
function byColour(g: THREE.Object3D): Map<string, Tri[]> {
  const out = new Map<string, Tri[]>();
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const p = m.geometry.attributes.position!, mats = [m.material].flat() as THREE.MeshStandardMaterial[];
    for (const gr of m.geometry.groups) {
      const key = String(mats[gr.materialIndex!]!.userData.key).replace(/^shade:(.*):.*$/, '$1').replace(/ shade$/, ''), l = out.get(key) ?? [];
      out.set(key, l);
      for (let i = gr.start; i < gr.start + gr.count; i += 3) l.push(new THREE.Triangle(...[0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(p as THREE.BufferAttribute, i + k).applyMatrix4(m.matrixWorld)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]));
    }
  });
  return out;
}
/** The middle of each of these lies on one of those. */
function covered(l: Tri[], by: Tri[]): number {
  const c = new THREE.Vector3(), q = new THREE.Vector3();
  let off = 0;
  for (const t of l) if (t.getArea() > 1e-5) { t.getMidpoint(c); if (!by.some((b) => b.closestPointToPoint(c, q).distanceTo(c) < 0.004)) off += t.getArea(); }
  return off;
}

for (const name of readdirSync(join(ROOT, 'examples')).filter((d) => existsSync(join(ROOT, 'examples', d, 'house.yaml')))) test(`${name}: what is shown is what a click changes`, async () => {
  const doc = HouseDocument.parse(readFileSync(join(ROOT, 'examples', name, 'house.yaml'), 'utf8')), house = doc.house(), raw = doc.raw(), before = await model(doc);
  const changes: PaintChange[] = [], after = HouseDocument.parse(doc.toString()), none: string[] = [], wrong: string[] = [];
  let n = 0, walls = 0, shown = 0, things = 0;
  const colour = () => `#00${(0x1000 + ++n).toString(16).padStart(4, '0')}`;
  const go = (c: Record<string, unknown>) => { try { const r = paint(after, { op: 'paint', ...c, material: colour() }); if (r.changes.length === 1) changes.push(r.changes[0]!); } catch { /* it has no colour */ } };
  // a wall face in its parts, as a click paints them: twice within a metre is once
  for (const f of house.floors) f.walls.forEach((w) => {
    for (const side of w.angle != null || w.arc ? ['left', 'right'] : w.horiz ? ['n', 's'] : ['e', 'w']) for (const at of [0.3, 2.5]) go({ target: w.src, side, at });
  });
  for (const f of raw.floors) {
    for (const r of f.rooms ?? []) go({ target: `${f.id}/${r.key}`, part: 'floor' });
  }
  for (const f of house.floors) for (const it of [...f.furniture, ...f.devices]) if (it.uid) go({ target: it.uid });
  const drawn = byColour(await model(after));
  for (const c of changes) {
    const wall = c.part === 'face', want = drawn.get(String(c.to)) ?? [];
    if (!want.length) continue;                                 // painted over by the next one on the same part
    if (wall) walls++; else things++;
    const f = facesOf(before, house, raw, [c], (uid) => doc.findItem(uid)?.item);
    const what = `${c.ref} ${c.side ?? c.part} ${c.a ?? ''}-${c.b ?? ''} ${wall ? '' : raw && doc.findItem(c.ref)?.item?.type}`;
    if (!f) { none.push(what); continue; }
    shown++;
    const got = f.flatMap((x) => Array.from({ length: x.pos.length / 9 }, (_, i) => new THREE.Triangle(...[0, 3, 6].map((k) => new THREE.Vector3(...x.pos.slice(i * 9 + k, i * 9 + k + 3) as [number, number, number]).applyMatrix4(x.mesh.matrixWorld)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])));
    const extra = covered(got, want), miss = covered(want, got), all = area(want);
    if (extra > Math.max(0.01, all * 0.01) || miss > Math.max(0.01, all * 0.02)) wrong.push(`${what}: ${extra.toFixed(3)} too much, ${miss.toFixed(3)} missing of ${all.toFixed(3)} m²`);
  }
  if (process.env.SHOW) console.log(name, { walls, things, shown }, '\nnone:', none.join('\n  '), '\nwrong:', wrong.join('\n  '));
  expect(wrong).toEqual([]);
  expect(shown).toBeGreaterThan((walls + things) * 0.8);
}, 120_000);
