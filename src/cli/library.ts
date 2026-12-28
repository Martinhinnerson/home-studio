// home-studio library [--json]: the builder's materials (id -> name) and furniture types (type -> main role and paint),
// read from its own tables. A stable export for ha-home-studio (its former scripts/studio_library.py).
import { LIBRARY } from '../geom/materials.ts';
import { LIB } from '../geom/furniture.ts';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface StudioLibrary {
  materials: Record<string, string>;
  furniture: Record<string, { main: unknown; paint: unknown }>;
  /** the open model library (library/models/index.json): `model` is what a house file's `model:` takes */
  models: LibraryModel[];
}

export interface LibraryModel {
  id: string; name: string; category: string; library: 'Library'; model: string; size: [number, number, number];
  facing: string; thumb: string; roles: Record<string, string>; licence: string; measured: boolean;
}

/** Every model of library/models/ (empty when the folder has no index). */
export function libraryModels(): LibraryModel[] {
  try {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../library/models');
    const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as { models: Omit<LibraryModel, 'library'>[] };
    return index.models.map(m => ({ ...m, library: 'Library' as const }));
  } catch { return []; }
}

export function studioLibrary(): StudioLibrary {
  return {
    materials: Object.fromEntries(Object.entries(LIBRARY).map(([k, v]) => [k, v[0]])),
    furniture: Object.fromEntries(Object.entries(LIB).map(([k, v]) => [k, { main: v[2], paint: v[3] }])),
    models: libraryModels(),
  };
}

export function runLibrary(argv: string[]) {
  const lib = studioLibrary();
  if (argv.includes('--json')) return console.log(JSON.stringify(lib));
  console.log('materials:');
  for (const [k, n] of Object.entries(lib.materials)) console.log(`  ${k.padEnd(20)} ${n}`);
  console.log('library models (model: lib:<id>):');
  for (const m of lib.models) console.log(`  ${m.model.padEnd(20)} ${m.name}  ${m.size.join(' x ')} m  [${m.category}, ${m.licence}]`);
  console.log('furniture:');
  for (const [k, f] of Object.entries(lib.furniture)) console.log(`  ${k.padEnd(20)} main ${JSON.stringify(f.main)}  paint ${JSON.stringify(f.paint)}`);
}
