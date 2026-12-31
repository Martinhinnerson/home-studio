// Opening and saving the house file in the browser: the File System Access API where there is one
// (a file handle to save back to; a picked folder for the models next to the house file), an
// <input type=file> and a download where there isn't; the dev server's example houses; and the
// working copy autosaved to IndexedDB.

import { refuseShownText } from './shown-mark.ts';
import { inHomeAssistant } from './hosted.ts';
import { baseHash } from './draft-match.ts';
import { parse as parseYaml } from 'yaml';
import type { ReadFile } from '../io/contracts.ts';
import { ARCHIVE_EXT, unpackArchive } from '../io/archive.ts';
import { leftKinds } from '../io/archive-share.ts';
import { archiveFiles, filesId, livesNowhere, splitFiles, type ArchiveOrigin } from './archive-origin.ts';
import { viewPhotoFiles } from '../core/view-photo.ts';
import { PROJECT_DIRS, cleanPath, dependencyPaths, isPrivateName, safeRelativePath } from '../io/project-deps.ts';
import { tx } from './idb.ts';
import { heldFiles, writeHeld, type HeldFiles } from './house-files.ts';
import { readProjectManifest, type ProjectInfo } from './project-manifest.ts';
import { t } from './i18n.ts';
import { serverHandle, serverHandleFor } from './server-house.ts';

/** The place a house lives in (docs/saving-and-sync.md): what the words beside its name are made of. */
export interface Home { file: string; folder?: string; kind: 'folder' | 'file' | 'browser' | 'server' | 'ha' }
/** Where that is, as the browser can find it again: a folder with the house file in it, or the file itself. */
export interface HomeAt { kind: 'folder' | 'file'; handle: FileSystemDirectoryHandle | FileSystemFileHandle; file: string }
/** Why a house is not connected to its home. `again`: the browser refused more than once, so it is picked instead.
 *  `server`: the local server does not have its folder now; `served` finds it there again. */
export interface Lost { why: 'refused' | 'gone' | 'unsure' | 'server'; at?: HomeAt; again?: boolean; served?: { house: string; place: string } }

export interface Source {
  name: string;                         // the file's name ("house.yaml")
  label: string;                        // what the title bar shows
  handle?: FileSystemFileHandle | null; // to save back to
  home?: Home;                          // where the house lives, also while it is not connected to it (no handle)
  lost?: Lost;                          // it lives in a file or folder that cannot be written now
  dir?: FileSystemDirectoryHandle;      // the house's folder, where it was opened as one
  readFile: ReadFile;                   // files relative to the house file
  list?: () => Promise<string[]>;       // every file of the project folder, relative paths (for project archives)
  writeFile?: (path: string, bytes: Uint8Array) => Promise<void>;   // only where the house's folder is open (#224)
  absent?: (path: string) => boolean;  // an example: the house names no such file, so a new one may go there unasked
  probe?: (path: string) => Promise<unknown>;   // rejects for a file that is not there, without fetching one that is (Home Assistant, #813)
  held?: Record<string, string>;        // underlay images only in this page's memory (#224): path -> the picked file's name
  example?: string;                     // the name of the house on the dev server: its folder holds palettes/ (#205)
  restored?: boolean;                   // a copy of an earlier version (#424): held in memory, its alternatives come along
  project?: ProjectInfo & { root?: FileSystemDirectoryHandle; text?: string };   // a project folder's manifest (#398); text: project.yaml where there is no root
  archive?: ArchiveOrigin;              // the archive it was opened from (#819), until it has a place to live
  extra?: Map<string, Uint8Array>;      // private files and History that came along: kept with the house, never read by the page
  kept?: { id: string; seen?: string };   // a house kept in this browser (#714); seen: baseHash of the text last read or saved there
}

const w = globalThis as any;
export const canPick = typeof w.showOpenFilePicker === 'function';
export const canPickDir = typeof w.showDirectoryPicker === 'function';

const noFiles: ReadFile = async (p) => { throw new Error(`no folder to read ${p} from: open the house's folder`); };

const YAML_TYPES = [{ description: t('House file'), accept: { 'text/yaml': ['.yaml', '.yml'] } }];

/** Another program's project that opens as a new house (#504), or a room scan (#389; the kinds that cannot be read say so). */
export const FOREIGN_FILE = /\.(lhzd|bmproj|json|usdz|ply|e57|las|laz|pts|xyz)$/i;
const OPEN_TYPES = [{ description: t('House file, room scan, Live Home 3D or kitchen planner project'), accept: { 'text/yaml': ['.yaml', '.yml'], 'application/json': ['.json', '.bmproj'], 'application/zip': ['.lhzd', ARCHIVE_EXT] } }];

// Compare actual YAML, so same-size changes and timestamp quirks are handled.
const baselines = new WeakMap<FileSystemFileHandle, string>();

// Where a draft's own starting text is not known, its fingerprint is: a file that does not match it has changed.
const startedAt = new WeakMap<FileSystemFileHandle, string>();

/** A draft goes back over its file: a save compares with the text the draft started from, never with what the file
 *  holds by now. False: the file has changed since. */
export function startedFrom(handle: FileSystemFileHandle, base: string | undefined, baseText?: string): boolean {
  const now = baselines.get(handle);
  if (now !== undefined && base !== undefined && baseHash(now) === base) return true;
  baselines.delete(handle);
  if (base !== undefined && baseText !== undefined && baseHash(baseText) === base) baselines.set(handle, baseText);
  else startedAt.set(handle, base ?? '');
  return false;
}

export async function readHouse(handle: FileSystemFileHandle, accept?: (text: string) => boolean): Promise<string> {
  const text = await (await handle.getFile()).text();
  if (!accept || accept(text)) baselines.set(handle, text);
  return text;
}

/** The file's text as it was last read or written here: what a save is about to replace. */
export const lastText = (handle: FileSystemFileHandle): string | undefined => baselines.get(handle);

/** Save compares the file with this text: a draft started from it (#804). */
export const expectText = (handle: FileSystemFileHandle, text: string): void => { baselines.set(handle, text); };

// The text at a house's home that something else put there (#806): taken in while the house is open, or what a draft
// brought back started from. It is kept as a version before a save replaces it, however new the last version is.
const outside = new WeakMap<object, string>();
type Place = Pick<Source, 'handle' | 'kept'>;
const holds = (s: Place): string | undefined => { const text = s.handle && baselines.get(s.handle); return s.handle ? (typeof text === 'string' ? baseHash(text) : undefined) : s.kept?.seen; };
export function markOutside(source: Place): void { const now = holds(source); if (now !== undefined) outside.set(source.handle ?? source, now); }
/** The fingerprint of the text a save would replace, where that came from outside. */
export function outsideText(source: Place): string | undefined { const now = holds(source); return now !== undefined && outside.get(source.handle ?? source) === now ? now : undefined; }

export class DiskConflict extends Error {
  constructor(readonly diskText: string) {
    super(t('This house changed on disk since you opened or saved it.'));
  }
}

const real = (x: unknown): boolean => typeof w.FileSystemHandle === 'function' && x instanceof w.FileSystemHandle;
/** Where the browser finds this house's home again; undefined without one, or where it is no file of this computer. */
export function homeAt(source: Source): HomeAt | undefined {
  if (source.lost) return source.lost.at;
  const { handle } = source, dir = source.project?.root ?? source.dir;
  if (!handle || !real(handle)) return undefined;
  return source.home?.kind === 'folder' && dir ? { kind: 'folder', handle: dir, file: source.name } : { kind: 'file', handle, file: source.name };
}
/** The picker opens where the house is, and else where a house was picked last. */
export function startAt(source: Source): { id: string; startIn?: FileSystemHandle } {
  const at = source.lost?.at?.handle ?? source.dir ?? source.handle;
  return { id: 'house', ...(real(at) ? { startIn: at as FileSystemHandle } : {}) };
}
/** The browser did not let the editor write the house's file. */
export class NotAllowed extends Error {
  constructor() { super(t('The browser did not allow saving to the house’s file. Press Save again and allow it, or save the house somewhere else.')); }
}

/** Pick a house file. Returns its text and where it came from, or null when cancelled; another program's file comes back
 *  as the file. `go` is asked before a house file is read. */
export async function openFile(go: () => Promise<boolean> = async () => true): Promise<{ text: string; source: Source } | { foreign: File } | null> {
  if (canPick) {
    try {
      const [handle] = await w.showOpenFilePicker({ types: OPEN_TYPES, multiple: false });
      if (FOREIGN_FILE.test(handle.name)) return { foreign: await handle.getFile() };
      if (!await go()) return null;
      if (handle.name.toLowerCase().endsWith(ARCHIVE_EXT)) return await archiveSource(new Uint8Array(await (await handle.getFile()).arrayBuffer()), handle.name);
      return await openRecentFile(handle);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
      throw e;
    }
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = `.yaml,.yml,text/yaml,.lhzd,.json,.bmproj,${ARCHIVE_EXT}`;      // a downloaded copy with pictures is an archive (#714)
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      if (FOREIGN_FILE.test(f.name)) return resolve({ foreign: f });
      if (!await go()) return resolve(null);
      if (f.name.toLowerCase().endsWith(ARCHIVE_EXT)) return archiveSource(new Uint8Array(await f.arrayBuffer()), f.name).then(resolve, reject);
      resolve(await fileSource(f));
    };
    input.click();
  });
}

/** Pick the house's folder: its house file (a project's, else house.yaml, else the first .yaml) and the models next to it. */
export async function openFolder(): Promise<{ text: string; source: Source } | null> {
  if (!canPickDir) return null;
  try {
    return await openDirectory(await w.showDirectoryPicker({ mode: 'readwrite' }));
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    throw e;
  }
}

/** A folder's project.yaml when it is a Home Studio project, else null. Throws for one that cannot be read (#398). */
async function projectIn(dir: FileSystemDirectoryHandle): Promise<ProjectInfo | null> {
  let file: FileSystemFileHandle;
  try { file = await dir.getFileHandle('project.yaml'); } catch (e) {
    if (['NotFoundError', 'TypeMismatchError'].includes((e as Error).name)) return null;
    throw e;
  }
  return readProjectManifest(await (await file.getFile()).text(), dir.name);
}

/** A project folder as the house file sees it: rooted at its folder, never reading or writing private/ and history/. */
async function projectFiles(root: FileSystemDirectoryHandle, project: ProjectInfo) {
  const parts = project.house.split('/'), file = parts.pop()!;
  let dir = root;
  for (const p of parts) dir = await dir.getDirectoryHandle(p);
  const prefix = parts.map((p) => p + '/').join('');
  const secret = (path: string) => isPrivateName(cleanPath(prefix + path));
  const read = dirReader(dir), write = dirWriter(dir);
  const check = (path: string) => { if (secret(path)) throw new Error(`${path}: private files are not read or written`); };
  return {
    dir, file,
    readFile: (async (path) => { check(path); return read(path); }) as ReadFile,
    writeFile: async (path: string, bytes: Uint8Array) => { check(path); await write(path, bytes); },
    list: () => projectList(dir, prefix),
  };
}

/** Every file of a project folder below the house, without private, hidden and built files. */
export async function projectList(dir: FileSystemDirectoryHandle, root: string, depth = 0, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, any]>) {
    const path = prefix + name, full = root + path;
    if (name.startsWith('.') || full === 'out' || full === 'project.yaml') continue;
    if (isPrivateName(h.kind === 'file' ? full : full + '/x')) continue;
    if (h.kind === 'file') out.push(path);
    else if (depth < 6) out.push(...await projectList(h, root, depth + 1, path + '/'));
  }
  return out;
}

/** A folder's name as it is said: a project folder's without its ending. */
export const folderWords = (name: string): string => name.replace(/\.hstudio$/i, '') || name;

/** Open a folder already picked. `prefer` names the house file of a plain folder (Open recent). */
export async function openDirectory(dir: FileSystemDirectoryHandle, prefer?: string): Promise<{ text: string; source: Source }> {
  const project = await projectIn(dir);
  if (project) {
    const f = await projectFiles(dir, project);
    const handle = await f.dir.getFileHandle(f.file);
    return { text: await readHouse(handle), source: { name: handle.name, label: project.name, handle, home: { file: handle.name, folder: folderWords(dir.name), kind: 'folder' }, dir: f.dir, readFile: f.readFile, writeFile: f.writeFile, list: f.list, project: { ...project, root: dir } } };
  }
  let handle: FileSystemFileHandle | null = null;
  if (prefer) handle = await dir.getFileHandle(prefer);
  else try {
    handle = await dir.getFileHandle('house.yaml');
  } catch {
    for await (const [name, h] of (dir as any).entries()) if (h.kind === 'file' && /\.ya?ml$/i.test(name)) { handle = h; break; }
  }
  if (!handle) throw new Error(`no .yaml house file in ${dir.name}`);
  return { text: await readHouse(handle), source: { name: handle.name, label: `${dir.name}/${handle.name}`, handle, home: { file: handle.name, folder: folderWords(dir.name), kind: 'folder' }, dir, readFile: dirReader(dir), writeFile: dirWriter(dir), list: () => dirList(dir) } };
}

export const openRecentFolder = openDirectory;
export async function openRecentFile(handle: FileSystemFileHandle): Promise<{ text: string; source: Source }> {
  return { text: await readHouse(handle), source: { name: handle.name, label: handle.name, handle, home: { file: handle.name, kind: 'file' }, readFile: noFiles } };
}

/** A house file that can only be read (no file handle): Save keeps the house in the browser. */
export async function fileSource(f: File): Promise<{ text: string; source: Source }> {
  return { text: await f.text(), source: { name: f.name, label: f.name, handle: null, home: { file: f.name, kind: 'browser' }, readFile: noFiles } };
}

export function dirReader(dir: FileSystemDirectoryHandle): ReadFile {
  return async (path: string) => {
    const parts = path.split('/').filter((p) => p && p !== '.');
    let d = dir;
    for (const p of parts.slice(0, -1)) {
      if (p === '..') throw new Error(`${path}: outside the house's folder`);
      d = await d.getDirectoryHandle(p);
    }
    const f = await (await d.getFileHandle(parts[parts.length - 1])).getFile();
    return new Uint8Array(await f.arrayBuffer());
  };
}

/** Writes a file next to the house file, making its folders. Never leaves the house's folder. */
export function dirWriter(dir: FileSystemDirectoryHandle) {
  return async (path: string, bytes: Uint8Array) => {
    if (!safeRelativePath(path)) throw new Error(`${path}: outside the house's folder`);
    const parts = path.split('/');
    let d = dir;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    const out = await (await d.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
    await out.write(bytes as BufferSource);
    await out.close();
  };
}

/** The files of the project folder worth archiving: the palettes, references, views, textures and models folders. */
export async function dirList(dir: FileSystemDirectoryHandle, depth = 0, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, any]>) {
    if (name.startsWith('.')) continue;
    const path = prefix + name;
    if (h.kind === 'file') out.push(path);
    else if (depth < 6 && (depth > 0 || (PROJECT_DIRS as readonly string[]).includes(name))) out.push(...await dirList(h, depth + 1, path + '/'));
  }
  return out;
}

/** A reader for files served over HTTP next to the house file. */
export function urlReader(base: string): ReadFile {
  return async (path: string) => {
    const r = await fetch(new URL(path, base));
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  };
}

/** The examples served next to the app ([] when there are none). Relative, so the app also runs in a subfolder (tools/site.ts).
 *  In Home Assistant they are plain files with the editor, listed in examples/index.json (tools/viewer/release.ts, #646). */
export async function listExamples(): Promise<string[]> {
  try {
    const r = await fetch(inHomeAssistant() ? 'examples/index.json' : 'api/examples');
    const list: unknown = r.ok ? await r.json() : [];
    return Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

export async function openExample(name: string): Promise<{ text: string; source: Source }> {
  const base = new URL(`examples/${encodeURIComponent(name)}/`, location.href).href;
  const [r, mine] = await Promise.all([fetch(new URL('house.yaml', base)), serverHandleFor(name, location.href)]);
  if (!r.ok) throw new Error(`example ${name}: ${r.status}`);
  const text = await r.text(), raw = parseYaml(text), named = new Set([...dependencyPaths(raw), ...viewPhotoFiles(raw)]);
  const source: Source = { name: 'house.yaml', label: `example: ${name}`, handle: null, readFile: urlReader(base), example: name, absent: (p) => !named.has(p),
    list: async () => { const l = await fetch(`api/project-files?house=${encodeURIComponent(name)}`); return l.ok ? await l.json() : []; } };
  if (mine) {      // a folder the local server was started with: Save writes there (#804)
    source.handle = mine as unknown as FileSystemFileHandle;
    source.label = mine.file;
    source.home = { file: mine.name, folder: folderWords(mine.folder), kind: 'server' };
    source.writeFile = (path, bytes) => mine.writeFile(path, bytes);      // pictures and models (#805)
    mine.before = () => writeHeld(source);
    expectText(source.handle, text);
  }
  return { text, source };
}

export type SaveResult =
  | { kind: 'written'; handle: FileSystemFileHandle }
  | { kind: 'cancelled' }
  | { kind: 'kept' }          // in this browser (kept.ts)
  | { kind: 'downloaded' };

interface SaveIO {
  pick?: (options: { suggestedName: string; types: typeof YAML_TYPES; id?: string; startIn?: FileSystemHandle }) => Promise<FileSystemFileHandle>;
  download: typeof download;
  overwriteVersion?: string; // explicit approval for one observed disk version only
  /** Told the text that is about to be replaced; true when that took time, and the file is read once more. Rejects: nothing is written. */
  replacing?: (old: string) => Promise<boolean>;
}

/** Only a completed close counts as a write. Permission and I/O failures reject. */
export async function save(source: Source, text: string, as = false,
  io: SaveIO = { pick: w.showSaveFilePicker?.bind(w), download }): Promise<SaveResult> {
  refuseShownText(text);       // the house with designs shown on it is never written (#688)
  let handle = as ? null : source.handle;
  if (!handle) {
    if (!io.pick) {
      io.download(source.name, text);
      return { kind: 'downloaded' };
    }
    try {
      handle = await io.pick({ suggestedName: source.name, types: YAML_TYPES, ...startAt(source) });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return { kind: 'cancelled' };
      throw e;
    }
  } else {
    // a folder that was dropped may only be read so far: it is asked for whole, for its versions, pictures and models (#807)
    const at = homeAt(source), h: any = at?.kind === 'folder' ? at.handle : handle;
    if (h.requestPermission && (await h.queryPermission?.({ mode: 'readwrite' })) !== 'granted') {
      if ((await h.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new NotAllowed();
    }
  }
  // Save As can yield a distinct handle for the same file. A different destination
  // is covered by the native picker overwrite prompt. The browser has no atomic
  // compare-and-swap, so another program can still write between this check and close.
  const original = source.handle;
  const sameFile = original && (original === handle || await original.isSameEntry(handle));
  if (sameFile) {
    const expected = io.overwriteVersion ?? baselines.get(original), started = startedAt.get(original);
    if (expected !== undefined || started !== undefined) {
      const current = await (await handle.getFile()).text();
      if (expected !== undefined ? current !== expected : baseHash(current) !== started) throw new DiskConflict(current);
      if (await io.replacing?.(current)) {
        const now = await (await handle.getFile()).text();
        if (now !== current) throw new DiskConflict(now);
      }
      serverHandle(source)?.expects(current);      // the local server compares once more, under the lock
    }
  }
  (handle as { from?: (s: Source) => void }).from?.(source);       // Home Assistant's draft takes the house's files along (#813)
  const out = await handle.createWritable();
  await out.write(text);
  await out.close();
  baselines.set(handle, text);
  outside.delete(handle);
  return { kind: 'written', handle };
}

export function download(name: string, text: string): void {
  refuseShownText(text);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// --- project archives (.hstudio, N1 #304) -----------------------------------------------------------

/** Opens a .hstudio archive: read and checked completely in memory, so Safari needs no folder access. Null when cancelled. */
export async function openArchive(): Promise<{ text: string; source: Source } | null> {
  let file: File | null = null;
  if (canPick) {
    try {
      const [handle] = await w.showOpenFilePicker({ types: [{ description: t('Home Studio project'), accept: { 'application/zip': [ARCHIVE_EXT] } }], multiple: false });
      file = await handle.getFile();
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
      throw e;
    }
  } else {
    file = await new Promise<File | null>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = `${ARCHIVE_EXT},.zip`;
      input.onchange = () => resolve(input.files?.[0] ?? null);
      input.addEventListener('cancel', () => resolve(null));
      input.click();
    });
  }
  if (!file) return null;
  const { name } = file;
  // what is said about a broken one names it (#703)
  return archiveSource(new Uint8Array(await file.arrayBuffer()), name).catch((e) => { throw Object.assign(e, { fileName: name }); });
}

/** Unpacks (all checks first) into a house text and a Source that reads from the archive. Throws ArchiveError. */
export async function archiveSource(bytes: Uint8Array, label: string): Promise<{ text: string; source: Source }> {
  const { manifest, files } = await unpackArchive(bytes);
  const text = new TextDecoder().decode(files.get(manifest.house)!);
  const name = manifest.house.split('/').pop()!;
  files.delete('hstudio.json');
  const archive: ArchiveOrigin = { name: label, left: leftKinds(manifest.left_out) };
  const yaml = manifest.project === undefined ? null : new TextDecoder().decode(files.get(manifest.project)!);
  const info = yaml === null ? null : readProjectManifest(yaml, label.replace(/\.hstudio$/i, ''));
  if (!info) return { text, source: { name, label, handle: null, archive, ...splitFiles(files) } };
  // a project folder's archive (#398): the house's files are beside the house, private ones stay unread
  const prefix = manifest.house.slice(0, manifest.house.length - name.length);
  files.delete(manifest.project!);
  const beside = splitFiles(new Map([...files].filter(([n]) => n.startsWith(prefix) && !isPrivateName(n)).map(([n, b]) => [n.slice(prefix.length), b])));
  const extra = new Map([...files].filter(([n]) => !n.startsWith(prefix) || isPrivateName(n)));
  return { text, source: { name, label: info.name, handle: null, archive, ...beside, ...(extra.size ? { extra } : {}), project: { ...info, text: yaml! } } };
}

export function downloadBytes(name: string, bytes: Uint8Array, type = 'application/zip'): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// --- autosave -----------------------------------------------------------------------------------

export interface Autosave {
  id: string; text: string; name: string; label: string; time: number;
  base?: string;          // fingerprint of the file's text the draft started from (draft-match.ts)
  baseText?: string;      // and that text, to say what differs (#305)
  projectId?: string; house?: string;   // the project and its house file (#398)
  files?: HeldFiles;      // pictures and models that are in no folder yet (#709)
  kept?: string;          // the house kept in this browser that it belongs to (#714)
  home?: Home | null;     // where the house lives, null for one that lives nowhere yet; absent in drafts made before it was kept (#818)
  at?: HomeAt;            // and how to find that again
  served?: { house: string; place: string };   // the house of the local server that it belongs to (#804, server-house.ts)
  tab?: 'opened' | 'unsaved' | 'files';      // no draft: a house that lives nowhere yet, for its tab to open again (#821, tab-house.ts); 'files': what came in the archive of a draft (#819)
  project?: string;       // of those: project.yaml
  archive?: ArchiveOrigin;      // it was opened from an archive and lives nowhere yet (#819)
}

/** The draft's text was kept, but its pictures and models did not fit. */
export class FilesNotKept extends Error {
  constructor() { super(t('The draft is kept in this browser, but not its pictures and models. Export a project archive to keep them.')); }
}

export const autosave: { write(a: Autosave): Promise<void>; clear(id: string): Promise<void>; list(all?: boolean): Promise<Autosave[]> } = {
  // the file's text is extra, and then the files: a full browser keeps the draft without them
  write: (a: Autosave) => tx<void>('autosave', 'readwrite', s => s.put(a, a.id)).catch(async (error) => {
    if (a.at && (error as Error).name === 'DataCloneError') { const { at: _, ...plain } = a; return autosave.write(plain); }   // the text matters most
    if (!a.baseText && !a.files) throw error;
    const { baseText: _, ...rest } = a;
    try { return await tx<void>('autosave', 'readwrite', s => s.put(rest, rest.id)); } catch (e) {
      if (!rest.files) throw e;
      const { files: __, ...bare } = rest;
      await tx<void>('autosave', 'readwrite', s => s.put(bare, bare.id));
      throw new FilesNotKept();
    }
  }),
  clear: (id: string) => tx<void>('autosave', 'readwrite', s => { s.delete(filesId(id)); return s.delete(id); }),
  /** The drafts; `all`: and the houses kept for a tab (#821). */
  async list(all = false) {
    const drafts = await tx<Autosave[]>('autosave', 'readonly', s => s.getAll());
    // Older versions used a single "working" key without an id.
    return drafts.filter(a => all || !a.tab).map(a => ({ ...a, id: a.id || 'working' })).sort((a,b) => b.time - a.time);
  },
};

/** Reads a folder's files for a house that is already open. A project folder keeps its private files unread. */
export async function folderReader(dir: FileSystemDirectoryHandle): Promise<ReadFile> {
  const project = await projectIn(dir);
  return project ? (await projectFiles(dir, project)).readFile : dirReader(dir);
}

// One identity per opening, independent of file name. Serialize commits so a slow
// write cannot resurrect an older snapshot after undo or a successful disk save.
export class DraftQueue {
  private id = '';
  get currentId(): string { return this.id; }
  private pending: Autosave | null = null;
  private from: Source | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private tail = Promise.resolve();
  // which held files the stored draft really has (#709): the messages must not say more
  private stored = new Set<string>();
  private failed = false;
  private cleared = false;
  private unhoused = false;      // the house itself is unsaved, also without a change (#819)
  private packed = '';           // the draft whose archive's files are stored
  onKept: () => void = () => {};
  /** True: the stored draft has this file. False: it will be lost with the page. Undefined: not written yet. */
  keeps(path: string): boolean | undefined {
    return this.stored.has(path) ? true : this.failed || this.cleared ? false : undefined;
  }
  /** A restored draft already has these. */
  restored(paths: string[]): void { this.note(paths, false, false); }
  private note(paths: string[], failed: boolean, cleared: boolean): void {
    this.stored = new Set(paths);
    this.failed = failed;
    this.cleared = cleared;
    this.onKept();
  }
  constructor(private store: Pick<typeof autosave, 'write' | 'clear'> = autosave,
    private onError: (e: unknown) => void = console.warn) {}

  open(restoredId?: string): void {
    void this.flush();
    this.unhoused = false;
    this.id = restoredId ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
    this.note([], false, false);
  }

  /** Keep a draft of a house that lives nowhere yet as it is now, and until it has a place. */
  hold(text: string, source: Source, base?: string, baseText?: string): Promise<void> {
    this.unhoused = true;
    this.update(text, source, base, baseText);
    return this.flush();
  }

  update(text: string | null, source: Source | null, base?: string, baseText?: string): void {
    if (text === null && this.unhoused && livesNowhere(source)) text = baseText ?? null;      // every change was undone
    if (text !== null) refuseShownText(text);
    clearTimeout(this.timer);
    this.pending = null;
    if (text === null) {
      const id = this.id;
      this.packed = '';
      this.tail = this.tail.then(() => this.store.clear(id)).catch(this.onError);
      this.note([], false, true);
      return;
    }
    this.cleared = false;
    const at = source ? homeAt(source) : undefined, mine = serverHandle(source);
    const served = mine?.place ? { house: source!.example!, place: mine.place } : source?.lost?.served;
    this.pending = { id: this.id, home: source?.home ?? null, ...(at ? { at } : {}), text, name: source?.name ?? 'house.yaml', label: source?.label ?? '', time: Date.now(),
      ...(base ? { base } : {}), ...(baseText ? { baseText } : {}), ...(source?.kept ? { kept: source.kept.id } : {}), ...(served ? { served } : {}), ...(livesNowhere(source) ? { archive: { name: source!.archive!.name, left: source!.archive!.left } } : {}), ...(source?.project ? { projectId: source.project.id, house: source.project.house } : {}) };
    this.from = source;
    this.timer = setTimeout(() => void this.flush(), 600);
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    const draft = this.pending;
    this.pending = null;
    if (draft) {
      const files = this.from && heldFiles(this.from);      // read now: a model is held just after its placement
      // another draft may be open, or this one saved, by the time the write is done
      const still = () => draft.id === this.id && !this.cleared;
      const from = this.from;
      this.tail = this.tail.then(() => this.store.write(files ? { ...draft, files } : draft))
        .then(() => (draft.archive && from && still() ? this.pack(draft, from) : undefined))
        .then(() => { if (still()) this.note(Object.keys(files ?? {}), false, false); })
        .catch((e) => { if (still()) this.note([], true, false); this.onError(e); });
    }
    return this.tail;
  }

  /** What came in the archive, stored once beside its draft: the archive may be gone when the draft is restored. */
  private async pack(draft: Autosave, from: Source): Promise<void> {
    if (this.packed === draft.id) return;
    const files = await archiveFiles(from);
    if (files || from.project?.text) await this.store.write({ ...draft, id: filesId(draft.id), tab: 'files', text: '', baseText: undefined, ...(files ? { files } : {}), ...(from.project?.text ? { project: from.project.text } : {}) });
    this.packed = draft.id;      // tried again with the next change when the browser did not take them
  }
}
