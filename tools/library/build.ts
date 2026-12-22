// bun run library:build [id ...]: regenerates every library model (library/models/<id>/model.ts) into
// model.glb (committed) and model.json (its metadata, with the measured size), and library/models/index.json.
// Plain TypeScript on the home-studio mesh kernel: no Sculta, no Node.
import { readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeGlb } from '../../src/export/glb.ts';
import type { Mesh } from '../../src/geom/mesh.ts';
import type { ModelMeta } from './types.ts';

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
  return {
    id: m.id, name: m.name, category: m.category, size, facing: m.facing,
    roles: Object.fromEntries(Object.entries(m.materials).map(([k, v]) => [k, v.role])),
    default_materials: m.default_materials,
    materials: m.materials,
    copy_of: m.copy_of, measured: m.measured, source: m.source,
    variants: m.variants ?? {}, licence: 'CC0-1.0', author: m.author,
    generator: 'model.ts (home-studio mesh kernel)', parameters: g.defaults,
  };
}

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
    index.push({ id: info.id, name: info.name, category: info.category, size: info.size, facing: info.facing, model: 'lib:' + id,
      thumb: `models/${id}/thumb.webp`, roles: info.roles, licence: info.licence, measured: info.measured });
  }
  for (const id of await importedIds()) {
    const info = JSON.parse(await Bun.file(join(MODELS, id, 'model.json')).text());
    index.push({ id, name: info.name, category: info.category, size: info.size, facing: info.facing, model: 'lib:' + id,
      thumb: `models/${id}/thumb.webp`, roles: info.roles, licence: info.licence, measured: info.measured, ...(info.keep_materials ? { keep_materials: true } : {}) });
  }
  index.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  await writeFile(join(MODELS, 'index.json'), JSON.stringify({ about: 'The open model library (CC0); written by `bun run library:build`', models: index }, null, 2) + '\n');
  return done;
}

if (import.meta.main) {
  const done = await buildAll(process.argv.slice(2));
  for (const id of done) console.log('built library/models/' + id);
}
