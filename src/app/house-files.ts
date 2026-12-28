// A file added to the house from the page: an underlay's image (#224), a model of one's own (#343). It goes beside
// the house file when the source can write there; otherwise it is served from this page's memory (`Source.held`),
// and the person is told. Never inside the YAML, and never over a different file.
import { safeRelativePath } from '../io/project-deps.ts';
import type { Source } from './files.ts';
import { t } from './i18n.ts';
import { serverHandle } from './server-house.ts';

/** `base`: "assets/" in a project folder, where the house's files live (#398). */
export function assetName(dir: string, fileName: string, ext: string, fallback: string, n = 1, base = ''): string {
  const stem = fileName.replace(/\.[^.]*$/, '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  // a name that reads as a credential would be left out of project archives
  const name = stem && !/(^|-)(token|tokens|secret|secrets|credential|credentials|password|passwords)(-|$)/.test(stem) ? stem : fallback;
  return `${base}${dir}/${name}${n > 1 ? `-${n}` : ''}.${ext}`;
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Where a file of that name goes: the first free path, or the one that already has these bytes. */
export async function freePath(source: Source, dir: string, fileName: string, ext: string, fallback: string, bytes: Uint8Array): Promise<{ path: string; existing: boolean }> {
  for (let n = 1; ; n++) {
    const path = assetName(dir, fileName, ext, fallback, n, source.project ? 'assets/' : serverHandle(source)?.assets ?? '');
    if (!safeRelativePath(path)) throw new Error(`cannot store ${path}`);
    const at = await there(source, path);
    if (!at) return { path, existing: false };
    if (same(at, bytes)) return { path, existing: true };
    if (n > 99) throw new Error(t('too many files of that name in {dir}/', { dir }));
  }
}

/** What the source has at `path`, or null. A path known to be empty is not asked for: over HTTP that is a 404 in
 *  the console. */
async function there(source: Source, path: string): Promise<Uint8Array | null> {
  // (a folder the house was saved into since is asked: it may have the file)
  if (!source.writeFile && source.absent?.(path) && !inMemory(source, path)) return null;
  if (!inMemory(source, path) && await serverHandle(source)?.taken(path).catch(() => true) === false) return null;      // the local server says so without a 404 (#805)
  try { return await source.readFile(path); } catch { return null; }
}

const served = new WeakMap<Source, Map<string, Uint8Array>>();
/** Whether `path` is only in this page (served, and never written). */
export const inMemory = (source: Source, path: string): boolean => !!served.get(source)?.has(path);

/** Serve `bytes` as `path` from this source, so that it shows. Its path is not used again for other bytes. */
export function serve(source: Source, path: string, bytes: Uint8Array): void {
  let files = served.get(source);
  if (!files) {
    files = new Map();
    served.set(source, files);
    const read = source.readFile, mine = files;
    source.readFile = async (p) => mine.get(p) ?? read(p);
  }
  files.set(path, bytes);
}

/** The house's source was replaced by another object (Home Assistant's panel, #813): what this page holds is held there too. */
export function carryFiles(from: Source, to: Source): void {
  for (const [path, bytes] of served.get(from) ?? []) serve(to, path, bytes);
}

/** `path` is kept elsewhere now, and read from there. */
export function letGo(source: Source, path: string): void {
  served.get(source)?.delete(path);
  delete source.held?.[path];
}

/** The held files with their bytes, as the browser's draft keeps them (#709), or undefined when nothing is held. */
export function heldFiles(source: Source): HeldFiles | undefined {
  const out: HeldFiles = {};
  for (const [path, name] of Object.entries(source.held ?? {})) {
    const bytes = served.get(source)?.get(path);
    if (!bytes) continue;
    let data = blobs.get(bytes);      // the same Blob on every write of the draft
    if (!data) blobs.set(bytes, data = new Blob([bytes as BlobPart]));
    out[path] = { name, data };
  }
  return Object.keys(out).length ? out : undefined;
}
const blobs = new WeakMap<Uint8Array, Blob>();
export type HeldFiles = Record<string, { name: string; data: Blob }>;

/** A restored draft's held files, back in the house: written where its folder is open and the path is free, else held
 *  in the page again. A different file of that name is never written over. */
export async function restoreHeld(source: Source, files: HeldFiles | undefined): Promise<void> {
  for (const [path, f] of Object.entries(files ?? {})) {
    if (!safeRelativePath(path)) continue;
    const bytes = new Uint8Array(await f.data.arrayBuffer());
    const at = await there(source, path);
    if (at && same(at, bytes)) continue;
    if (!at) await keep(source, path, bytes, f.name);
    else hold(source, path, bytes, f.name);
  }
}

/** Files held in the page because they could not be written when they were added, written now where that works. */
export async function writeHeld(source: Source): Promise<void> {
  for (const [path, name] of Object.entries(source.held ?? {})) {
    const bytes = served.get(source)?.get(path);
    if (bytes) await keep(source, path, bytes, name);
  }
}

function hold(source: Source, path: string, bytes: Uint8Array, fileName: string): void {
  (source.held ??= {})[path] = fileName;
  serve(source, path, bytes);
}

export interface Stored { path: string; written: boolean; why?: string }

/** Write it beside the house; where that cannot be done it is held in memory and goes with a project archive. */
export async function keep(source: Source, path: string, bytes: Uint8Array, fileName: string): Promise<Stored> {
  let why: string | undefined;
  if (source.writeFile) {
    try {
      await source.writeFile(path, bytes);
      letGo(source, path);
      return { path, written: true };
    } catch (e) { why = (e as Error).message; }
  }
  hold(source, path, bytes, fileName);
  return { path, written: false, why };
}
