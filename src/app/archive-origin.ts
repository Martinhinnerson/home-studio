// A house opened from an archive (#819). An archive is a parcel, not a home: the house lives nowhere until the person
// chooses a place (home-ui.ts asks), and everything that came in it goes along there. Private files and History travel
// with the house (`Source.extra`) and are not read by the page.
import { memoryReader } from '../io/archive.ts';
import type { LeftKind } from '../io/archive-share.ts';
import { isPrivateName } from '../io/project-deps.ts';
import type { Source } from './files.ts';
import type { HeldFiles } from './house-files.ts';

/** `name`: the archive's file name. `left`: what it says was left out when it was made. `here`: this browser was chosen. */
export interface ArchiveOrigin { name: string; left: LeftKind[]; here?: boolean }

/** No place has been chosen for it yet. */
export const livesNowhere = (source: Source | null | undefined): boolean => !!source?.archive && !source.handle && !source.kept && !source.lost;

/** A house's files held in memory, by their path beside the house: what the page may read, and what only goes along. */
export function splitFiles(all: Map<string, Uint8Array>): Required<Pick<Source, 'readFile' | 'list'>> & Pick<Source, 'extra'> {
  const own = new Map([...all].filter(([p]) => !isPrivateName(p))), extra = new Map([...all].filter(([p]) => isPrivateName(p)));
  return { readFile: memoryReader(own), list: async () => [...own.keys()], ...(extra.size ? { extra } : {}) };
}

const blobs = new WeakMap<Uint8Array, Blob>();
/** Everything that came in the archive, as the browser stores files. */
export async function archiveFiles(source: Source): Promise<HeldFiles | undefined> {
  const out: HeldFiles = {};
  const put = (path: string, bytes: Uint8Array) => {
    let data = blobs.get(bytes);
    if (!data) blobs.set(bytes, data = new Blob([bytes as BlobPart]));
    out[path] = { name: path.split('/').pop()!, data };
  };
  for (const p of await source.list?.() ?? []) if (p !== source.name) await source.readFile(p).then((b) => put(p, b), () => {});
  for (const [p, b] of source.extra ?? []) put(p, b);
  return Object.keys(out).length ? out : undefined;
}
/** The record that holds them beside the draft with this id: written once, not with every change. */
export const filesId = (draft: string): string => `files-${draft}`;
