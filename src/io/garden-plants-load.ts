// The plant library of library/plants (#1013) from the disk: read and checked only when a garden command asks for
// it. The checking itself is src/core/garden-plants.ts, which the editor can use on files it fetched.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { libraryProblems, plantLibrary, type Plant, type PlantLibrary } from '../core/garden-plants.ts';

export const PLANTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../library/plants');

/** Every plant file of `dir`, parsed and checked; a missing folder is an empty library. */
export function readPlants(dir = PLANTS_DIR): PlantLibrary {
  let names: string[];
  try { names = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort(); } catch { return { plants: [], files: [] }; }
  return plantLibrary(names.map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') })));
}

/** The plants, sorted by id; throws with every problem when a file is not valid. */
export function loadPlants(dir = PLANTS_DIR): Plant[] {
  const lib = readPlants(dir);
  const bad = libraryProblems(lib);
  if (bad) throw new Error(bad);
  return lib.plants;
}
