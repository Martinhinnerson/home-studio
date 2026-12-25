// The model files (.glb) a house names, for commands that build it: the reader, and which ones are not there (#396).
import { access, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Floor } from '../core/spec.ts';
import { pathOf } from '../geom/furniture-library.ts';

const LIBRARY = resolve(dirname(fileURLToPath(import.meta.url)), '../../library');
const at = (dir: string, p: string) => (p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : resolve(dir, p));

export async function exists(p: string) { try { await access(p); return true; } catch { return false; } }

export const modelReader = (dir: string) => async (p: string) => new Uint8Array(await readFile(at(dir, p)));

/** A model file that is not there would fail the whole build: name them first. Throws naming all of them. */
export async function needModels(floors: readonly Floor[], dir: string): Promise<void> {
  const missing: string[] = [];
  for (const i of floors.flatMap((f) => [...f.furniture, ...f.devices])) {
    if (!i.model || i.model.startsWith('house:')) continue;          // drawn from the house file itself (#418)
    if (!await exists(at(dir, pathOf(i.model).glb))) missing.push(`${i.uid}: ${i.model}`);
  }
  if (missing.length) throw Error('Missing models (the scene cannot be built): ' + missing.join('; '));
}
