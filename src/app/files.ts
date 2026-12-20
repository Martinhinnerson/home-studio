// Opening and saving the house file in the browser: the File System Access API where there is one
// (a file handle to save back to; a picked folder for the models next to the house file), an
// <input type=file> and a download where there isn't; the dev server's example houses; and the
// working copy autosaved to IndexedDB.

import type { ReadFile } from '../io/contracts.ts';

export interface Source {
  name: string;                         // the file's name ("house.yaml")
  label: string;                        // what the title bar shows
  handle?: FileSystemFileHandle | null; // to save back to
  readFile: ReadFile;                   // files relative to the house file
}

const w = window as any;
export const canPick = typeof w.showOpenFilePicker === 'function';
export const canPickDir = typeof w.showDirectoryPicker === 'function';

const noFiles: ReadFile = async (p) => { throw new Error(`no folder to read ${p} from: open the house's folder`); };

const YAML_TYPES = [{ description: 'House file', accept: { 'text/yaml': ['.yaml', '.yml'] } }];

/** Pick a house file. Returns its text and where it came from, or null when cancelled. */
export async function openFile(): Promise<{ text: string; source: Source } | null> {
  if (canPick) {
    try {
      const [handle] = await w.showOpenFilePicker({ types: YAML_TYPES, multiple: false });
      const file: File = await handle.getFile();
      return { text: await file.text(), source: { name: file.name, label: file.name, handle, readFile: noFiles } };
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
  const file = await handle.getFile();
  return { text: await file.text(), source: { name: file.name, label: `${dir.name}/${file.name}`, handle, readFile: dirReader(dir) } };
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

/** A reader for files served over HTTP next to the house file. */
export function urlReader(base: string): ReadFile {
  return async (path: string) => {
    const r = await fetch(new URL(path, base));
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  };
}

/** The dev server's examples ([] when served without one). */
export async function listExamples(): Promise<string[]> {
  try {
    const r = await fetch('/api/examples');
    return r.ok ? await r.json() : [];
  } catch {
    return [];
  }
}

export async function openExample(name: string): Promise<{ text: string; source: Source }> {
  const base = new URL(`/examples/${encodeURIComponent(name)}/`, location.href).href;
  const r = await fetch(new URL('house.yaml', base));
  if (!r.ok) throw new Error(`example ${name}: ${r.status}`);
  return { text: await r.text(), source: { name: 'house.yaml', label: `example: ${name}`, handle: null, readFile: urlReader(base) } };
}

/** Save to the source's file handle. False when there is none (the caller then saves as). */
export async function save(source: Source, text: string): Promise<boolean> {
  if (!source.handle) return false;
  const h: any = source.handle;
  if (h.requestPermission && (await h.queryPermission?.({ mode: 'readwrite' })) !== 'granted') {
    if ((await h.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('no permission to write the file');
  }
  const out = await h.createWritable();
  await out.write(text);
  await out.close();
  return true;
}

/** Save as: a new file (File System Access) or a download. Returns the new handle, if any. */
export async function saveAs(name: string, text: string): Promise<FileSystemFileHandle | null> {
  if (typeof w.showSaveFilePicker === 'function') {
    try {
      const handle = await w.showSaveFilePicker({ suggestedName: name, types: YAML_TYPES });
      const out = await handle.createWritable();
      await out.write(text);
      await out.close();
      return handle;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
      throw e;
    }
  }
  download(name, text);
  return null;
}

export function download(name: string, text: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// --- autosave -----------------------------------------------------------------------------------

export interface Autosave { text: string; name: string; label: string; time: number }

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
  return new Promise((resolve, reject) => {
    const r = fn(db.transaction('autosave', mode).objectStore('autosave'));
    r.onsuccess = () => resolve(r.result as T);
    r.onerror = () => reject(r.error);
  });
}

export const autosave = {
  write: (a: Autosave) => tx<void>('readwrite', (s) => s.put(a, 'working')).catch(() => undefined),
  read: () => tx<Autosave | undefined>('readonly', (s) => s.get('working')).catch(() => undefined),
  clear: () => tx<void>('readwrite', (s) => s.delete('working')).catch(() => undefined),
};
