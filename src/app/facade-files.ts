// The model files of what stands outside the house, read for a facade drawing in the browser (#907): the house's own from
// where it was opened, the library's from beside the editor. What cannot be read is drawn as a box, and the sheet says so.
import type { House } from '../core/spec.ts';
import { facadeModels, type FacadeModels } from '../export/facade-things.ts';
import type { ReadFile } from '../io/contracts.ts';
import { shareReader } from '../share/reader.ts';
import type { Source } from './files.ts';

/** A model of the built-in library, served next to the editor. */
export async function library(path: string): Promise<Uint8Array> {
  const r = await fetch(new URL(`library/${path.slice('library:'.length)}`, location.href));
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

export type FacadeFiles = (house: House, loose?: boolean) => Promise<FacadeModels>;
/** One reader for as long as a dialog is open: each file is read once. */
export function facadeFiles(source?: Source | null): FacadeFiles {
  const read: ReadFile = shareReader(source?.readFile ?? (async (p) => { throw new Error(`no file ${p}`); }), library);
  return (house, loose) => facadeModels(house, read, loose);
}
