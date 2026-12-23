// Opening and saving the house file in the browser: the File System Access API where there is one
// (a file handle to save back to; a picked folder for the models next to the house file), an
// <input type=file> and a download where there isn't; the dev server's example houses; and the
// working copy autosaved to IndexedDB.

import { parse as parseYaml } from 'yaml';
import type { ReadFile } from '../io/contracts.ts';
import { ARCHIVE_EXT, packArchive, memoryReader, unpackArchive } from '../io/archive.ts';
import { PROJECT_DIRS, dependencyPaths, safeRelativePath } from '../io/project-deps.ts';
import { t } from './i18n.ts';

export interface Source {
  name: string;                         // the file's name ("house.yaml")
  label: string;                        // what the title bar shows
  handle?: FileSystemFileHandle | null; // to save back to
  dir?: FileSystemDirectoryHandle;      // the house's folder, where it was opened as one
  readFile: ReadFile;                   // files relative to the house file
  list?: () => Promise<string[]>;       // every file of the project folder, relative paths (for project archives)
  writeFile?: (path: string, bytes: Uint8Array) => Promise<void>;   // only where the house's folder is open (#224)
  held?: Record<string, string>;        // underlay images only in this page's memory (#224): path -> the picked file's name
  example?: string;                     // the name of the house on the dev server: its folder holds palettes/ (#205)
}

const w = globalThis as any;
export const canPick = typeof w.showOpenFilePicker === 'function';
export const canPickDir = typeof w.showDirectoryPicker === 'function';

const noFiles: ReadFile = async (p) => { throw new Error(`no folder to read ${p} from: open the house's folder`); };

const YAML_TYPES = [{ description: 'House file', accept: { 'text/yaml': ['.yaml', '.yml'] } }];

// Compare actual YAML, so same-size changes and timestamp quirks are handled.
const baselines = new WeakMap<FileSystemFileHandle, string>();

export async function readHouse(handle: FileSystemFileHandle, accept?: (text: string) => boolean): Promise<string> {
  const text = await (await handle.getFile()).text();
  if (!accept || accept(text)) baselines.set(handle, text);
  return text;
}

export class DiskConflict extends Error {
  constructor(readonly diskText: string) {
    super(t('This house changed on disk since you opened or saved it.'));
  }
}

/** Pick a house file. Returns its text and where it came from, or null when cancelled. */
export async function openFile(): Promise<{ text: string; source: Source } | null> {
  if (canPick) {
    try {
      const [handle] = await w.showOpenFilePicker({ types: YAML_TYPES, multiple: false });
      return { text: await readHouse(handle), source: { name: handle.name, label: handle.name, handle, readFile: noFiles } };
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
      throw e;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.yaml,.yml,text/yaml';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      resolve({ text: await f.text(), source: { name: f.name, label: f.name, handle: null, readFile: noFiles } });
    };
    input.click();
  });
}

/** Pick the house's folder: its house file (house.yaml, else the first .yaml) and the models next to it. */
export async function openFolder(): Promise<{ text: string; source: Source } | null> {
  if (!canPickDir) return null;
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await w.showDirectoryPicker({ mode: 'readwrite' });
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    throw e;
  }
  let handle: FileSystemFileHandle | null = null;
  try {
    handle = await dir.getFileHandle('house.yaml');
  } catch {
    for await (const [name, h] of (dir as any).entries()) if (h.kind === 'file' && /\.ya?ml$/i.test(name)) { handle = h; break; }
  }
  if (!handle) throw new Error(`no .yaml house file in ${dir.name}`);
  return { text: await readHouse(handle), source: { name: handle.name, label: `${dir.name}/${handle.name}`, handle, dir, readFile: dirReader(dir), writeFile: dirWriter(dir), list: () => dirList(dir) } };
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

/** The examples served next to the app ([] when there are none). Relative, so the app also runs in a subfolder (tools/site.ts). */
export async function listExamples(): Promise<string[]> {
  try {
    const r = await fetch('api/examples');
    return r.ok ? await r.json() : [];
  } catch {
    return [];
  }
}

export async function openExample(name: string): Promise<{ text: string; source: Source }> {
  const base = new URL(`examples/${encodeURIComponent(name)}/`, location.href).href;
  const r = await fetch(new URL('house.yaml', base));
  if (!r.ok) throw new Error(`example ${name}: ${r.status}`);
  return { text: await r.text(), source: { name: 'house.yaml', label: `example: ${name}`, handle: null, readFile: urlReader(base), example: name,
    list: async () => { const l = await fetch(`api/project-files?house=${encodeURIComponent(name)}`); return l.ok ? await l.json() : []; } } };
}

export type SaveResult =
  | { kind: 'written'; handle: FileSystemFileHandle }
  | { kind: 'cancelled' }
  | { kind: 'downloaded' };

interface SaveIO {
  pick?: (options: { suggestedName: string; types: typeof YAML_TYPES }) => Promise<FileSystemFileHandle>;
  download: typeof download;
  overwriteVersion?: string; // explicit approval for one observed disk version only
}

/** Only a completed close counts as a write. Permission and I/O failures reject. */
export async function save(source: Source, text: string, as = false,
  io: SaveIO = { pick: w.showSaveFilePicker?.bind(w), download }): Promise<SaveResult> {
  let handle = as ? null : source.handle;
  if (!handle) {
    if (!io.pick) {
      io.download(source.name, text);
      return { kind: 'downloaded' };
    }
    try {
      handle = await io.pick({ suggestedName: source.name, types: YAML_TYPES });
    } catch (e) {
      if ((e as Error).name === 'AbortError') return { kind: 'cancelled' };
      throw e;
    }
  } else {
    const h: any = handle;
    if (h.requestPermission && (await h.queryPermission?.({ mode: 'readwrite' })) !== 'granted') {
      if ((await h.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('no permission to write the file');
    }
  }
  // Save As can yield a distinct handle for the same file. A different destination
  // is covered by the native picker overwrite prompt. The browser has no atomic
  // compare-and-swap, so another program can still write between this check and close.
  const original = source.handle;
  const sameFile = original && (original === handle || await original.isSameEntry(handle));
  if (sameFile) {
    const expected = io.overwriteVersion ?? baselines.get(original);
    if (expected !== undefined) {
      const current = await (await handle.getFile()).text();
      if (current !== expected) throw new DiskConflict(current);
    }
  }
  const out = await handle.createWritable();
  await out.write(text);
  await out.close();
  baselines.set(handle, text);
  return { kind: 'written', handle };
}

export function download(name: string, text: string): void {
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
      const [handle] = await w.showOpenFilePicker({ types: [{ description: 'Home Studio project', accept: { 'application/zip': [ARCHIVE_EXT] } }], multiple: false });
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
  return file ? archiveSource(new Uint8Array(await file.arrayBuffer()), file.name) : null;
}

/** Unpacks (all checks first) into a house text and a Source that reads from the archive. Throws ArchiveError. */
export async function archiveSource(bytes: Uint8Array, label: string): Promise<{ text: string; source: Source }> {
  const { manifest, files } = await unpackArchive(bytes);
  const text = new TextDecoder().decode(files.get(manifest.house)!);
  const names = [...files.keys()].filter((n) => n !== 'hstudio.json');
  return { text, source: { name: manifest.house.split('/').pop()!, label, handle: null, readFile: memoryReader(files), list: async () => names } };
}

/** The project as an archive: the house text as it is now, the files it names, and the project folders when the source can list them. */
export async function buildArchive(source: Source, text: string): Promise<{ bytes: Uint8Array; skipped: string[]; missing: string[] }> {
  const house = source.name;
  const files = new Map<string, Uint8Array>([[house, new TextEncoder().encode(text)]]);
  let raw: unknown = null;
  try { raw = parseYaml(text); } catch { /* the house text itself is still archived */ }
  const wanted = new Set(dependencyPaths(raw));
  try { for (const p of await source.list?.() ?? []) wanted.add(p); } catch { /* no listing: only the named files */ }
  const missing: string[] = [];
  for (const p of wanted) {
    if (p === house) continue;
    try { files.set(p, await source.readFile(p)); } catch { missing.push(p); }
  }
  const { bytes, skipped } = await packArchive({ house, files });
  return { bytes, skipped, missing };
}

export function downloadBytes(name: string, bytes: Uint8Array, type = 'application/zip'): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// --- autosave -----------------------------------------------------------------------------------

export interface Autosave { id: string; text: string; name: string; label: string; time: number }

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('home-studio', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('autosave');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await idb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('autosave', mode);
      const request = fn(transaction.objectStore('autosave'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error('Draft transaction aborted'));
    });
  } finally { db.close(); }
}

export const autosave = {
  write: (a: Autosave) => tx<void>('readwrite', s => s.put(a, a.id)),
  clear: (id: string) => tx<void>('readwrite', s => s.delete(id)),
  async list() {
    const drafts = await tx<Autosave[]>('readonly', s => s.getAll());
    // Older versions used a single "working" key without an id.
    return drafts.map(a => ({ ...a, id: a.id || 'working' })).sort((a,b) => b.time - a.time);
  },
};

export async function relinkFolder(): Promise<ReadFile | null> {
  try {
    return dirReader(await w.showDirectoryPicker({ mode: 'read' }));
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null;
    throw e;
  }
}

// One identity per opening, independent of file name. Serialize commits so a slow
// write cannot resurrect an older snapshot after undo or a successful disk save.
export class DraftQueue {
  private id = '';
  get currentId(): string { return this.id; }
  private pending: Autosave | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private tail = Promise.resolve();
  constructor(private store: Pick<typeof autosave, 'write' | 'clear'> = autosave,
    private onError: (e: unknown) => void = console.warn) {}

  open(restoredId?: string): void {
    void this.flush();
    this.id = restoredId ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
  }

  update(text: string | null, source: Source | null): void {
    clearTimeout(this.timer);
    this.pending = null;
    if (text === null) {
      const id = this.id;
      this.tail = this.tail.then(() => this.store.clear(id)).catch(this.onError);
      return;
    }
    this.pending = { id: this.id, text, name: source?.name ?? 'house.yaml', label: source?.label ?? '', time: Date.now() };
    this.timer = setTimeout(() => void this.flush(), 600);
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    const draft = this.pending;
    this.pending = null;
    if (draft) this.tail = this.tail.then(() => this.store.write(draft)).catch(this.onError);
    return this.tail;
  }
}
