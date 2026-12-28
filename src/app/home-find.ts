// The file an unsaved draft started from (#305, #818): found again when the draft is restored, so that Save writes
// there. The draft remembers its folder or file; drafts made before that are looked for in Open recent. Asking for
// permission needs a click. Whatever happens here the draft itself is not touched.
import { baseHash } from './draft-match.ts';
import { folderReader, openRecentFile, openRecentFolder, type Autosave, type Home, type HomeAt, type Lost, type Source } from './files.ts';
import { listRecent, type RecentEntry } from './recent.ts';

export type Opened = { text: string; source: Source };
export type Found =
  | { kind: 'home'; opened: Opened; exact: boolean }        // exact: the file is still what the draft started from
  | { kind: 'lost'; home: Home; lost: Lost }
  | { kind: 'none' };                                       // it never had a file

type Entry = Pick<RecentEntry, 'kind' | 'handle' | 'folder' | 'file' | 'projectId'>;
type Place = HomeAt & { home: Home };
export const placeOf = (e: Entry): Place => ({ kind: e.kind, handle: e.handle, file: e.file,
  home: { file: e.file, kind: e.kind, ...(e.kind === 'folder' ? { folder: e.folder.replace(/\.hstudio$/i, '') || e.folder } : {}) } });

/** Where to look. `ask`: places worth a question to the person; `quiet`: only read if the browser already allows it,
 *  and only right with exactly the text the draft started from. `home`: where it lived when no place is known. */
export function placesFor(draft: Autosave, recent: readonly Entry[]): { ask: Place[]; quiet: Place[]; home?: Home } {
  const none = { ask: [], quiet: [] };
  if (draft.kept) return none;
  if (draft.home !== undefined) {
    const { home, at } = draft;
    if (!home || home.kind === 'browser' || home.kind === 'ha') return none;
    return { ...none, home, ask: at ? [{ ...at, home }] : [] };
  }
  if (!draft.base) return none;          // made before homes were kept, and never from a file
  const same = recent.filter((e) => (draft.projectId ? e.projectId === draft.projectId : !e.projectId && e.file === draft.name));
  const named = same.filter((e) => draft.projectId || draft.label === (e.kind === 'folder' ? `${e.folder}/${e.file}` : e.file));
  // "cottage/house.yaml" and "house.yaml" name a place even when Open recent has forgotten it
  const folder = !draft.projectId && draft.label.endsWith(`/${draft.name}`) ? draft.label.slice(0, -draft.name.length - 1) : '';
  const home: Home | undefined = folder ? { file: draft.name, folder, kind: 'folder' } : !draft.projectId && draft.label === draft.name ? { file: draft.name, kind: 'file' } : undefined;
  return { ask: named.map(placeOf), quiet: same.filter((e) => !named.includes(e)).map(placeOf), ...(home ?? named[0] ? { home: home ?? placeOf(named[0]!).home } : {}) };
}

const isGone = (e: unknown) => ['NotFoundError', 'TypeMismatchError'].includes((e as Error).name);

export async function openAt(at: HomeAt): Promise<Opened> {
  return at.kind === 'folder' ? openRecentFolder(at.handle as FileSystemDirectoryHandle, at.file) : openRecentFile(at.handle as FileSystemFileHandle);
}

/** May the editor write there? `ask`: put the question to the person. */
export async function allowed(at: HomeAt, ask: boolean): Promise<boolean> {
  const handle = at.handle as any, access = { mode: 'readwrite' };
  if (!handle.queryPermission) return true;
  return await handle.queryPermission(access) === 'granted' || (ask && await handle.requestPermission(access) === 'granted');
}

/** The house is another one than the draft's: only a project says so for certain. */
export const otherHouse = (draft: Pick<Autosave, 'projectId'>, source: Source): boolean => !!draft.projectId && source.project?.id !== draft.projectId;

export async function findHome(draft: Autosave, ask: boolean, recent: () => Promise<readonly Entry[]> = listRecent, open = openAt): Promise<Found> {
  // a house of the local server: servedDraft (server-house.ts) was asked first, and did not find it
  if (draft.served) return { kind: 'lost', home: draft.home ?? { file: draft.name, folder: draft.served.house, kind: 'server' }, lost: { why: 'server', served: draft.served } };
  const { ask: places, quiet, home } = placesFor(draft, draft.home === undefined && draft.base ? await recent().catch(() => []) : []);
  const changed: Opened[] = [];
  let lost: Lost = { why: 'unsure' };
  for (const place of [...places, ...quiet]) {
    const { home: _, ...at } = place, own = places.includes(place);
    try {
      if (!await allowed(at, ask && own)) { if (own) lost = { why: 'refused', at }; continue; }
      const opened = await open(at);
      if (baseHash(opened.text) === draft.base) return { kind: 'home', opened, exact: true };
      if (own && !otherHouse(draft, opened.source)) changed.push(opened);
    } catch (e) {
      if (own) lost = { why: isGone(e) ? 'gone' : 'unsure', at };
    }
  }
  // one place, and something else has changed the file since. With several of that name it could be another house
  if (places.length === 1 && changed.length) return { kind: 'home', opened: changed[0]!, exact: false };
  if (!home) return { kind: 'none' };
  return { kind: 'lost', home: places.length === 1 ? places[0]!.home : home, lost: places.length === 1 ? lost : { why: 'unsure' } };
}

/** "Restore with folder": the person picks the folder. With the house's file in it that is its home, else it only lends
 *  the models. 'cancelled' when nothing was picked. */
export async function pickHome(draft: Autosave): Promise<Found | { kind: 'reader'; readFile: Source['readFile'] } | 'cancelled'> {
  const { ask, home } = placesFor(draft, draft.home === undefined && draft.base ? await listRecent().catch(() => []) : []);
  let dir: FileSystemDirectoryHandle;
  try { dir = await (globalThis as any).showDirectoryPicker({ mode: home ? 'readwrite' : 'read', id: 'house', ...(ask[0] ? { startIn: ask[0].handle } : {}) }); } catch (e) {
    if ((e as Error).name === 'AbortError') return 'cancelled';
    throw e;
  }
  if (home) {
    const opened = await openRecentFolder(dir, draft.name).catch((e) => { if (isGone(e)) return null; throw e; });
    if (opened && !otherHouse(draft, opened.source)) return { kind: 'home', opened, exact: baseHash(opened.text) === draft.base };
  }
  return { kind: 'reader', readFile: await folderReader(dir) };
}
