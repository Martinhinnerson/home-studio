// bun run library:build [id ...]: regenerates every library model (library/models/<id>/model.ts) into
// model.glb (committed) and model.json (its metadata, with the measured size), library/models/index.json and library/paint-parts.json (what can be painted, #994). Every
// model, imported ones too, gets its floor footprint (#529, src/geom/footprint.ts) in model.json and the index.
// Plain TypeScript on the home-studio mesh kernel: no Sculta, no Node.
import { readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeGlb } from '../../src/export/glb.ts';
import type { Mesh } from '../../src/geom/mesh.ts';
import type { ModelMeta } from './types.ts';
import { paintParts } from './paint.ts';
import { readGlb } from '../../src/io/glb-read.ts';
import { Mesh as MeshOf } from '../../src/geom/mesh.ts';
import { meshFootprint, type FootBox } from '../../src/geom/footprint.ts';
import { PAINT_PARTS_FILE, paintPartsJson } from './paint-parts.ts';

export const MODELS = resolve(dirname(fileURLToPath(import.meta.url)), '../../library/models');
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export interface Generator { meta: ModelMeta; defaults: Record<string, unknown>; build(over?: Record<string, unknown>): Mesh }

/** Models that came in as a .glb (tools/library/import-glb.ts): model.glb + model.json, no model.ts. */
export async function importedIds(): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(MODELS, { withFileTypes: true })) {
    if (e.isDirectory() && !await Bun.file(join(MODELS, e.name, 'model.ts')).exists() && await Bun.file(join(MODELS, e.name, 'model.json')).exists()) out.push(e.name);
  }
  return out.sort();
}

export async function ids(): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(MODELS, { withFileTypes: true })) {
    if (e.isDirectory() && await Bun.file(join(MODELS, e.name, 'model.ts')).exists()) out.push(e.name);
  }
  return out.sort();
}

export async function generator(id: string): Promise<Generator> {
  return await import(join(MODELS, id, 'model.ts'));
}

/** The model's own bounding box (house coordinates, metres): width (x) x depth (y) x height (z). */
export function sizeOf(mesh: Mesh): [number, number, number] {
  const b = mesh.bounds();
  if (!b) throw new Error('empty model');
  return [r3(b.max[0] - b.min[0]), r3(b.max[1] - b.min[1]), r3(b.max[2] - b.min[2])];
}

export function glbOf(mesh: Mesh, id: string): Uint8Array {
  return writeGlb([{ name: id, mesh }], { generator: 'home-studio library:build', doubleSided: true });
}

/** model.json: what the builder (roles, default_materials, size, facing) and the catalogue read. */
export function infoOf(g: Generator, size: [number, number, number]) {
  const m = g.meta;
  const roles = Object.fromEntries(Object.entries(m.materials).map(([k, v]) => [k, v.role]));
  return {
    id: m.id, name: m.name, category: m.category, size, facing: m.facing,
    roles,
    default_materials: m.default_materials,
    materials: m.materials,
    copy_of: m.copy_of, measured: m.measured, source: m.source,
    variants: m.variants ?? {}, licence: 'CC0-1.0', author: m.author,
    generator: 'model.ts (home-studio mesh kernel)', parameters: g.defaults,
    words: m.words, type: m.type, z: m.z, plan: m.plan, main: m.main, keep_materials: m.keep_materials, ...(m.keep_materials ? { paint: paintParts(m.id, roles, m.main) } : {}), light: m.light,
  };
}

/** How a piece is mirrored (src/core/mirror-shapes.ts): `diagonal` when it is the same across its x = y diagonal (a corner
 *  sofa), `handed` when its left and right differ, else nothing: it is its own mirror image. */
export function mirrorOf(mesh: Mesh): 'handed' | 'diagonal' | undefined {
  const b = mesh.bounds()!, cell = 0.025, seen = new Set<string>(), pts: number[][] = [];
  const key = (p: number[]) => p.map((v) => Math.round(v / cell)).join();
  for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) {
    const p = [0, 1, 2].map((k) => g.pos[i + k]! - (b.min[k]! + (k < 2 ? b.max[k]! : b.min[k]!)) / (k < 2 ? 2 : 2));
    pts.push(p); seen.add(key(p));
  }
  const near = (p: number[]) => { for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) for (let e = -1; e <= 1; e++) if (seen.has(key([p[0]! + a * cell, p[1]! + c * cell, p[2]! + e * cell]))) return true; return false; };
  if (pts.every(([x, y, z]) => near([-x!, y!, z!]))) return undefined;
  return pts.every(([x, y, z]) => near([y!, x!, z!])) ? 'diagonal' : 'handed';
}

/** The floor footprint of a model.glb as the builder reads it (#529): null when its plan box is its footprint. */
export function footprintOfGlb(bytes: Uint8Array, id: string): FootBox[] | null {
  const m = readGlb(bytes, { name: id }), mesh = new MeshOf();
  for (const n of m.nodes) mesh.add(n.mesh);
  return meshFootprint(mesh);
}

/** JSON, two-space indented, with a footprint's boxes one to a line. */
const jsonOf = (v: unknown) => JSON.stringify(v, (k, x) => (k === 'footprint' && Array.isArray(x) ? x.map((b: number[]) => `@box[${b.join(', ')}]`) : x), 2)
  .replace(/"@box(\[[^"]*\])"/g, '$1');

/** model.json with its footprint set (or taken away) and, for a model that keeps its materials, what each key paints
 *  (#995): rewritten only when it changes. */
async function withFootprint(id: string): Promise<FootBox[] | null> {
  const dir = join(MODELS, id), fp = footprintOfGlb(new Uint8Array(await Bun.file(join(dir, 'model.glb')).arrayBuffer()), id);
  const text = await Bun.file(join(dir, 'model.json')).text(), info = JSON.parse(text);
  delete info.footprint;
  if (info.keep_materials) info.paint = paintParts(id, info.roles, info.main);
  const next = jsonOf(fp ? { ...info, footprint: fp } : info) + '\n';
  if (next !== text) await writeFile(join(dir, 'model.json'), next);
  return fp;
}

/** The Kenney kit's floor footprints (#530): library/kenney/footprints.json, only the models whose footprint is not their
 *  plan box. `size` is the model file's own size; kit models are always turned half round (facing s). */
export const KENNEY = resolve(dirname(fileURLToPath(import.meta.url)), '../../library/kenney');
export async function kenneyFootprints(): Promise<Record<string, { size: number[]; footprint: FootBox[] }>> {
  const out: Record<string, { size: number[]; footprint: FootBox[] }> = {};
  for (const f of (await readdir(KENNEY)).filter(f => f.endsWith('.glb')).sort()) {
    const m = readGlb(new Uint8Array(await Bun.file(join(KENNEY, f)).arrayBuffer()), { name: f }), mesh = new MeshOf();
    for (const n of m.nodes) mesh.add(n.mesh);
    const footprint = meshFootprint(mesh), bb = mesh.bounds();
    if (footprint && bb) out[f.slice(0, -4)] = { size: [0, 1, 2].map(k => Math.round((bb.max[k] - bb.min[k]) * 1000) / 1000), footprint };
  }
  return out;
}
export const kenneyJson = (models: Awaited<ReturnType<typeof kenneyFootprints>>) =>
  jsonOf({ about: 'Floor footprints of the Kenney kit models that are not their plan box; written by `bun run library:build` (#530)',
    models: Object.fromEntries(Object.entries(models).map(([k, m]) => [k, { size: `@box[${m.size.join(', ')}]`, footprint: m.footprint }])) }) + '\n';

export async function buildAll(only: string[] = []): Promise<string[]> {
  const done: string[] = [], index: Record<string, unknown>[] = [];
  for (const id of await ids()) {
    const g = await generator(id);
    const mesh = g.build();
    const info = infoOf(g, sizeOf(mesh));
    if (!only.length || only.includes(id)) {
      await Bun.write(join(MODELS, id, 'model.glb'), glbOf(mesh, id));
      await writeFile(join(MODELS, id, 'model.json'), JSON.stringify(info, null, 2) + '\n');
      done.push(id);
    }
    const footprint = await withFootprint(id);
    index.push({ id: info.id, name: info.name, category: info.category, size: info.size, facing: info.facing, model: 'lib:' + id,
      thumb: `models/${id}/thumb.webp`, roles: info.roles, licence: info.licence, measured: info.measured, ...(footprint ? { footprint } : {}), ...(info.light ? { light: info.light } : {}),
      ...(g.meta.words ? { ...(info.keep_materials ? { keep_materials: true } : {}), words: info.words, type: info.type, z: info.z, plan: info.plan, mirror: g.meta.mirror ?? mirrorOf(mesh) } : {}) });
  }
  for (const id of await importedIds()) {
    const footprint = await withFootprint(id);
    const info = JSON.parse(await Bun.file(join(MODELS, id, 'model.json')).text());
    index.push({ id, name: info.name, category: info.category, size: info.size, facing: info.facing, model: 'lib:' + id,
      thumb: `models/${id}/thumb.webp`, roles: info.roles, licence: info.licence, measured: info.measured, ...(info.keep_materials ? { keep_materials: true } : {}), ...(footprint ? { footprint } : {}), ...(info.light ? { light: info.light } : {}) });
  }
  index.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const kenney = kenneyJson(await kenneyFootprints());
  if (kenney !== await Bun.file(join(KENNEY, 'footprints.json')).text().catch(() => '')) await writeFile(join(KENNEY, 'footprints.json'), kenney);
  await writeFile(join(MODELS, 'index.json'), jsonOf({ about: 'The open model library (CC0); written by `bun run library:build`', models: index }) + '\n');
  await writeFile(PAINT_PARTS_FILE, paintPartsJson());
  return done;
}

if (import.meta.main) {
  const done = await buildAll(process.argv.slice(2));
  for (const id of done) console.log('built library/models/' + id);
}
