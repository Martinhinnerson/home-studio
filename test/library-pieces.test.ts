// Every piece of the open library as it is shipped (#937): its file, size, words, group and picture; and for those made
// with tools/library/parts.ts also that nothing floats and that no two faces lie in the same place.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import index from '../library/models/index.json';
import thumbs from '../library/thumbs/index.json';
import { insertFurniture, LIBRARY_MODELS, libraryPlacement, searchLibraryModels } from '../src/app/catalogue.ts';
import { HouseDocument } from '../src/core/document.ts';
import { words as SV } from '../src/app/lang/sv.ts';
import { LIBRARY_GROUPS, libraryGroup } from '../src/app/library-groups.ts';
import { modelName } from '../src/app/model-names.ts';
import { modelSymbol, PLAN_AS } from '../src/app/plan-models.ts';
import { itemFootprint, itemSvg } from '../src/app/plan-items.ts';
import { TYPES } from '../src/geom/furniture-shapes.ts';
import type { Mesh } from '../src/geom/mesh.ts';

type Entry = { id: string; name: string; model: string; size: [number, number, number]; words?: string; type?: string; plan?: string; z?: number; facing: string };
const all = index.models as unknown as Entry[], made = all.filter((m) => m.words), root = join(import.meta.dir, '..');

describe('every library piece', () => {
  test('has its files, a size, a group, a picture and a name in both languages', () => {
    for (const m of all) {
      const dir = join(root, 'library/models', m.id), info = JSON.parse(readFileSync(join(dir, 'model.json'), 'utf8'));
      expect(existsSync(join(dir, 'model.glb')), m.id).toBe(true);
      expect(m.size.every((v) => v > 0.005 && v < 7), m.id).toBe(true);
      expect(LIBRARY_GROUPS, `${m.id}: ${libraryGroup(m as never)}`).toContain(libraryGroup(m as never));
      expect((thumbs.thumbs as Record<string, unknown>)[m.model], `${m.id}: bun run thumbs --only ${m.model}`).toBeTruthy();
      expect(modelName(m.model)).toBe(m.name === info.name ? modelName(m.model) : m.name);
      expect(SV[modelName(m.model)], `${m.id} in Swedish`).toBeTruthy();
    }
    expect(new Set(all.map((m) => modelName(m.model))).size).toBe(all.length);
  });
});

/** Triangles as points, and groups of triangles that share corners. */
const triangles = (mesh: Mesh) => { const out: number[][] = []; for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 9) out.push(g.pos.slice(i, i + 9)); return out; };
const parts = (tris: number[][]) => {
  const parent = tris.map((_, i) => i), find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; }, seen = new Map<string, number>();
  tris.forEach((t, i) => { for (let k = 0; k < 9; k += 3) { const key = `${Math.round(t[k]! * 5e3)},${Math.round(t[k + 1]! * 5e3)},${Math.round(t[k + 2]! * 5e3)}`, j = seen.get(key); if (j === undefined) seen.set(key, i); else parent[find(i)] = find(j); } });
  const boxes = new Map<number, number[]>();
  tris.forEach((t, i) => { const b = boxes.get(find(i)) ?? [1e9, 1e9, 1e9, -1e9, -1e9, -1e9]; for (let k = 0; k < 9; k++) { b[k % 3] = Math.min(b[k % 3]!, t[k]!); b[3 + (k % 3)] = Math.max(b[3 + (k % 3)]!, t[k]!); } boxes.set(find(i), b); });
  return [...boxes.values()];
};
/** Parts (by their boxes; a shower's tap and head are on the wall behind it) that reach neither the floor, the wall or ceiling the piece hangs on, nor a part that does. */
export function floating(mesh: Mesh, hangs: boolean): number[][] {
  const boxes = parts(triangles(mesh)), b = mesh.bounds()!, e = 0.0045, held = new Set<number>();
  boxes.forEach((q, i) => { if (q[2]! < b.min[2] + e || (hangs && (q[5]! > b.max[2] - e || q[1]! < b.min[1] + e))) held.add(i); });
  for (let grew = true; grew;) { grew = false; boxes.forEach((q, i) => { if (!held.has(i) && [...held].some((j) => [0, 1, 2].every((k) => q[k]! < boxes[j]![k + 3]! + e && boxes[j]![k]! < q[k + 3]! + e))) { held.add(i); grew = true; } }); }
  return boxes.filter((_, i) => !held.has(i));
}
/** Points where two faces that look the same way lie in one plane and over each other: they would flicker. Square to the axes only. */
export function doubled(mesh: Mesh): string[] {
  const planes = new Map<string, number[][]>();
  for (const [, g] of mesh.groups) for (let i = 0; i < g.pos.length; i += 9) {
    const t = g.pos.slice(i, i + 9), u = [0, 1, 2].map((k) => t[3 + k]! - t[k]!), v = [0, 1, 2].map((k) => t[6 + k]! - t[k]!), n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!], l = Math.hypot(...n);
    const k = n.findIndex((c) => Math.abs(c) > 0.9999 * l);
    if (l < 1e-8 || k < 0) continue;
    const key = `${'xyz'[k]}${n[k]! > 0 ? '+' : '-'}${Math.round(t[k]! * 2500)}`, [a, b] = [0, 1, 2].filter((q) => q !== k);
    planes.set(key, [...(planes.get(key) ?? []), [t[a!]!, t[b!]!, t[a! + 3]!, t[b! + 3]!, t[a! + 6]!, t[b! + 6]!]]);
  }
  const out: string[] = [], inside = (t: number[], x: number, y: number) => { const s = [0, 2, 4].map((i) => { const j = (i + 2) % 6; return (t[j]! - t[i]!) * (y - t[i + 1]!) - (t[j + 1]! - t[i + 1]!) * (x - t[i]!); }); return s.every((q) => q > 1e-7) || s.every((q) => q < -1e-7); };
  for (const [key, list] of planes) for (let i = 0; i < list.length; i++) for (let j = 0; j < list.length; j++) if (i !== j) {
    const t = list[i]!;
    for (const [p, q, r] of [[1, 1, 1], [4, 1, 1], [1, 4, 1], [1, 1, 4]] as const) { const s = p + q + r, x = (t[0]! * p + t[2]! * q + t[4]! * r) / s, y = (t[1]! * p + t[3]! * q + t[5]! * r) / s; if (inside(list[j]!, x, y)) { out.push(`${key} at ${x.toFixed(3)}, ${y.toFixed(3)}`); break; } }
  }
  return [...new Set(out.map((s) => s.split(' at ')[0]!))].map((k) => out.find((s) => s.startsWith(k + ' '))!);
}

/** Closed parts whose faces look inwards: their volume comes out negative, and from outside one looks into them. */
export function insideOut(mesh: Mesh): number[][] {
  const tris = triangles(mesh), key = (t: number[], k: number) => `${Math.round(t[k]! * 1e4)},${Math.round(t[k + 1]! * 1e4)},${Math.round(t[k + 2]! * 1e4)}`;
  const parent = tris.map((_, i) => i), find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; }, seen = new Map<string, number>();
  tris.forEach((t, i) => { for (const k of [0, 3, 6]) { const j = seen.get(key(t, k)); if (j === undefined) seen.set(key(t, k), i); else parent[find(i)] = find(j); } });
  const groups = new Map<number, number[][]>();
  tris.forEach((t, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), t]));
  return [...groups.values()].filter((g) => {
    const edges = new Set<string>();
    for (const t of g) for (const [a, b] of [[0, 3], [3, 6], [6, 0]] as const) edges.add(`${key(t, a)}>${key(t, b)}`);
    if ([...edges].some((e) => { const [a, b] = e.split('>'); return !edges.has(`${b}>${a}`); })) return false;         // not closed: a leaf, a cloth
    const o = g[0]!, v = g.reduce((s, t) => { const [ax, ay, az, bx, by, bz, cx, cy, cz] = t.map((q, k) => q - o[k % 3]!) as number[]; return s + ax! * (by! * cz! - bz! * cy!) - ay! * (bx! * cz! - bz! * cx!) + az! * (bx! * cy! - by! * cx!); }, 0) / 6;
    return v < -1e-7;
  }).map((g) => g[0]!);
}

describe('the pieces drawn for the library', () => {
  test('stand on their base in the size stated, light enough, whole and without doubled faces', async () => {
    const wrong: string[] = [];
    for (const m of made) {
      const { build } = await import(join(root, 'library/models', m.id, 'model.ts')), mesh = build() as Mesh, b = mesh.bounds()!;
      if (Math.abs(b.min[2]) > 0.003) wrong.push(`${m.id}: its base is at ${b.min[2]}`);
      [0, 1, 2].forEach((k) => { if (Math.abs(b.max[k]! - b.min[k]! - m.size[k]!) > 0.002) wrong.push(`${m.id}: built ${b.max[k]! - b.min[k]!}, stated ${m.size[k]}`); });
      if (mesh.triangles() > 1800) wrong.push(`${m.id}: ${mesh.triangles()} triangles`);
      const kb = statSync(join(root, 'library/models', m.id, 'model.glb')).size / 1000;
      if (kb > 48) wrong.push(`${m.id}: ${kb} kB`);
      for (const f of floating(mesh, !!m.z || m.type === 'shower')) wrong.push(`${m.id}: a part hangs in the air at ${f.map((v) => v.toFixed(3)).join(' ')}`);
      for (const f of insideOut(mesh)) wrong.push(`${m.id}: a part is inside out at ${f.slice(0, 3).map((v) => v.toFixed(3)).join(' ')}`);
      for (const d of doubled(mesh)) wrong.push(`${m.id}: two faces in one place, ${d}`);
      for (const g of mesh.groups.values()) if (g.pos.some((v) => !Number.isFinite(v)) || g.nrm.some((v) => !Number.isFinite(v))) wrong.push(`${m.id}: a point is not a number`);
    }
    expect(wrong).toEqual([]);
  }, 20_000);
  test('are placed as their type at their height, drawn in the plan in their own way, and found by their words', () => {
    let count = 0;
    for (const m of LIBRARY_MODELS.filter((x) => x.words)) {
      const doc = HouseDocument.parse('house: T\nfloors:\n  - {id: g, z: 0, walls: [[0, 0, 40, 0]]}\n');      // one each: each insert goes over the whole house
      const p = libraryPlacement(m), entry = made.find((x) => x.id === m.id)!;
      expect(Object.keys(TYPES), m.id).toContain(p.type);
      const id = insertFurniture(doc, 0, p.type, [2, 2], 0, Number(p.extra.z ?? 0), p.extra), it = doc.findItem(id)!.item;
      expect(it).toMatchObject({ type: p.type, model: m.model, size: m.size });
      expect(Number(it.z ?? 0)).toBe(m.z ?? 0);
      const svg = itemSvg({ furniture: [{ ...it, uid: id, src: id }], devices: [], stairs: [], wells: [] } as never);
      const plan = itemFootprint({ ...it, uid: id, src: id } as never)!;
      expect([m.id, p.type, plan.w, plan.d]).toEqual([m.id, p.type, m.size[0], p.type === 'round_table' ? m.size[0] : m.size[1]]);
      expect(entry.plan, m.id).toBeTruthy();
      expect(modelSymbol(entry.plan!, m.model, 1, 1) ?? PLAN_AS[entry.plan!], `${m.id}: plan ${entry.plan}`).toBeTruthy();
      expect(svg.includes('data-proxy'), m.id).toBe(false);
      expect(svg, m.id).not.toMatch(/NaN|undefined/);
      expect(entry.facing).toBe('n');
      for (const q of [m.name, SV[m.name]!, m.words!.split(' ')[0]!]) expect(searchLibraryModels(q.replace(/[,×]/g, ' ')).map((x) => x.id), `${m.id}: ${q}`).toContain(m.id);
      count += doc.house().floors[0]!.furniture.length;
    }
    expect(count).toBe(made.length);
  });
});
