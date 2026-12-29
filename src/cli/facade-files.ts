// The model files of what stands outside a house, read for its facade drawings (#907): relative to the house file, or
// "library:<path>" in home-studio's library/. A private file is never read for a drawing.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { House } from '../core/spec.ts';
import { facadeModels, type FacadeModels } from '../export/facade-things.ts';
import { exportReader } from '../io/project.ts';

const LIBRARY = resolve(dirname(fileURLToPath(import.meta.url)), '../../library');

export const modelsBeside = (house: House, file: string, loose = false): Promise<FacadeModels> =>
  facadeModels(house, exportReader(file, async (p) => new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : resolve(dirname(file), p)))), loose);
