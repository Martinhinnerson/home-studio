// The sloped ground cell by cell (#824, docs/performance.md): when only the holes cut out of it changed (a terrace
// sunk into the slope moved, a pond drawn), the ground is made from the one before it, and only the cells near what
// changed are cut and lifted again. It is the same ground, number for number, as one made from nothing.
import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from '../src/build.ts';
import { HouseDocument } from '../src/core/document.ts';
import { Mesh } from '../src/geom/mesh.ts';
import { Materials } from '../src/geom/materials.ts';
import { BuildKeep } from '../src/geom/keep.ts';
import { groundWork, terrainGround, type GroundParts } from '../src/geom/terrain-mesh.ts';
import type { TerrainGrid } from '../src/geom/terrain.ts';
import type { P } from '../src/geom/site-shape.ts';
import { hashWire, toWire } from '../src/app/wire.ts';

const rng = (seed: number) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const mat = new Materials().get('ground');
const numbers = (m: Mesh) => { const g = [...m.groups.values()]; return { groups: g.length, pos: g[0]?.pos ?? [], nrm: g[0]?.nrm ?? [] }; };

test('a ground made from the one before it is the ground made from nothing, for any change of the holes', () => {
  const r = rng(Number(process.env.GROUND_SEED ?? 7));
  const nx = 41, ny = 31, h = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = 0.08 * j + 0.3 * Math.sin(i / 4) + 0.2 * r();
  const g: TerrainGrid = { x0: -3, y0: -2, step: 1, nx, ny, h };
  const plot: [number, number, number, number] = [-2.6, -2, 36.5, 27.4];      // not on the grid's lines on two sides
  const ring = (k: number, cx: number, cy: number, rad: number): P[] =>
    Array.from({ length: k }, (_, i) => { const a = (i / k) * Math.PI * 2, d = 0.6 + 0.4 * r(); return [cx + Math.cos(a) * rad * d, cy + Math.sin(a) * rad * d] as P; });
  const box = (): P[] => { const x = -4 + r() * 38, y = -3 + r() * 28, w = 0.4 + r() * 5, d = 0.4 + r() * 4; return [[x, y], [x + w, y], [x + w, y + d], [x, y + d]]; };
  // a lake whose box covers most of the plot, as on a real large plot, and some terraces and buildings
  let holes: P[][] = [ring(40, 18, 12, 14), box(), box(), box(), box()];
  let parts: GroundParts | undefined;
  let taken = 0;
  for (let step = 0; step < Number(process.env.GROUND_FUZZ ?? 30); step++) {
    const kind = step ? Math.floor(r() * 7) : -1, k = Math.floor(r() * holes.length);
    const small = kind === 1 || kind === 3 || (kind === 0 && k > 0 && holes[k]!.length === 4);      // a terrace, not the lake
    if (kind === 0) holes = holes.map((q, i) => (i === k && i ? q.map(([x, y]) => [x + (r() - 0.5) * 3, y + (r() - 0.5) * 3] as P) : q));   // one moved
    else if (kind === 1) holes = [...holes, box()];
    else if (kind === 2 && holes.length > 2) holes = holes.filter((_, i) => i !== k || !i);
    else if (kind === 3) holes = [...holes.slice(0, k), box(), ...holes.slice(k)];                 // one put in between
    else if (kind === 4) holes = [...holes.slice(1), holes[0]!];                                   // another order: made from nothing
    else if (kind === 5) holes = [...holes, holes[k]!.map((p) => [...p] as P)];                    // the same hole twice
    else if (kind === 6) holes = holes.map((q, i) => (i ? q : ring(40, 18 + r(), 12, 14)));        // the lake itself
    const fresh = new Mesh(), inc = new Mesh(), cells = groundWork.cells, kept = groundWork.cellsKept;
    terrainGround(fresh, g, plot, holes, 0.25, mat);
    const all = groundWork.cells - cells;
    const next = terrainGround(inc, g, plot, holes, 0.25, mat, 0.2, parts);
    const a = numbers(inc), b = numbers(fresh);
    expect([a.groups, a.pos.length, a.nrm.length]).toEqual([b.groups, b.pos.length, b.nrm.length]);
    // bit for bit: 0 is not -0
    expect(a.pos.findIndex((v, i) => !Object.is(v, b.pos[i]))).toBe(-1);
    expect(a.nrm.findIndex((v, i) => !Object.is(v, b.nrm[i]))).toBe(-1);
    const again = groundWork.cells - cells - all;
    const starts = terrainGround(new Mesh(), g, plot, holes, 0.25, mat).starts;
    expect(next.starts.findIndex((v, i) => v !== starts[i])).toBe(-1);
    // one small hole moved or added: most cells are taken as they are
    if (parts && small) expect(again).toBeLessThan(all / 2);
    taken += groundWork.cellsKept - kept;
    parts = next;
  }
  expect(taken).toBeGreaterThan(1000);
}, 120000);

test('the editor moves a terrace sunk into a slope: the ground near it is cut again, the rest is taken, and the model is the one a full build gives', async () => {
  const LIBRARY = join(import.meta.dir, '..', 'library');
  const files = async (p: string) => new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : p));
  const r = rng(3), pts: string[] = [];
  for (let i = 0; i < 60; i++) { const a = (i / 60) * Math.PI * 2, d = 0.8 + 0.2 * r(); pts.push(`[${(60 + Math.cos(a) * 30 * d).toFixed(2)}, ${(Math.sin(a) * 25 * d).toFixed(2)}]`); }
  const doc = HouseDocument.parse(`house: Slope
site:
  grade: 0
  plot: [-30, -40, 100, 40]
  terrain:
    corners: [-1, -1, 4, 4]
    step: 1
  features:
    - {id: lake, type: water, name: Lake, points: [${pts.join(', ')}]}
    - {id: terrace, type: terrace, name: Terrace, level: main, points: [[2, 6.2], [8, 6.2], [8, 10], [2, 10]]}
  outdoor:
    - {id: tree-1, type: tree, at: [-10, -20]}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [10, 0], outer: true}
      - {from: [10, 0], to: [10, 6], outer: true}
      - {from: [10, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
`);
  const keep = new BuildKeep();
  const hashes = async (k?: BuildKeep) => (await build(doc.house(), { readFile: files, lenient: true, now: new Date(0), ...(k ? { keep: k } : {}) })).nodes.map((n) => hashWire(toWire(n)));
  const afresh = async () => { groundWork.off = true; try { return await hashes(); } finally { groundWork.off = false; } };
  await hashes(keep);
  const first = groundWork.cells;
  expect(first).toBeGreaterThan(5000);
  for (let k = 1; k <= 3; k++) {
    const made = groundWork.made, cells = groundWork.cells;
    doc.set(['site', 'features', 1, 'points'], [[2 + k * 0.3, 6.2], [8 + k * 0.3, 6.2], [8 + k * 0.3, 10], [2 + k * 0.3, 10]]);
    const now = await hashes(keep);
    expect(groundWork.made).toBe(made + 1);                       // the terrace is cut out of the ground: another ground
    expect(groundWork.cells - cells).toBeLessThan(120);           // but only the cells round where it was and is (60 when written)
    expect(now).toEqual(await afresh());
  }
  // a tree moved: no ground at all
  const made = groundWork.made;
  doc.set(['site', 'outdoor', 0, 'at'], [-11, -20]);
  expect(await hashes(keep)).toEqual(await afresh());
  expect(groundWork.made).toBe(made);
}, 60000);
