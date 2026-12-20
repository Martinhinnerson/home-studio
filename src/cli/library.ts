// home-studio library [--json]: the builder's materials (id -> name) and furniture types (type -> main role and paint),
// read from its own tables. A stable export for ha-house3d (scripts/studio_library.py).
import { LIBRARY } from '../geom/materials.ts';
import { LIB } from '../geom/furniture.ts';

export interface StudioLibrary {
  materials: Record<string, string>;
  furniture: Record<string, { main: unknown; paint: unknown }>;
}

export function studioLibrary(): StudioLibrary {
  return {
    materials: Object.fromEntries(Object.entries(LIBRARY).map(([k, v]) => [k, v[0]])),
    furniture: Object.fromEntries(Object.entries(LIB).map(([k, v]) => [k, { main: v[2], paint: v[3] }])),
  };
}

export function runLibrary(argv: string[]) {
  const lib = studioLibrary();
  if (argv.includes('--json')) return console.log(JSON.stringify(lib));
  console.log('materials:');
  for (const [k, n] of Object.entries(lib.materials)) console.log(`  ${k.padEnd(20)} ${n}`);
  console.log('furniture:');
  for (const [k, f] of Object.entries(lib.furniture)) console.log(`  ${k.padEnd(20)} main ${JSON.stringify(f.main)}  paint ${JSON.stringify(f.paint)}`);
}
