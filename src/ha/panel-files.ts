// The house's own files (plan pictures, models, the heights file) in Home Assistant, as the editor in the panel reads
// and sends them (#813). Home Assistant keeps the bytes once each under their SHA-256; the draft has a list of path ->
// {sha256, size}, where the path is the one the house text uses. No page and no messages here: `FileIo` is the panel's
// side (panel-host.ts), so all of this is tested without one.

import { sha256 as sha256js } from '../core/sha256.ts';
import type { BuiltBy } from '../core/built-by.ts';
import { cleanBuiltBy } from '../core/built-by.ts';
import { ASSET_EXT, contextFile, dependencyPaths, safeRelativePath } from '../io/project-deps.ts';
import { t } from '../app/i18n.ts';

export interface FileEntry { sha256: string; size: number }
export type FileList = Record<string, FileEntry>;
export interface Limits { file: number; total: number; count: number }

/** What this Home Assistant can do: its integration (studio/info) and its panel page (the op 'features') together. */
export interface Support { files: boolean; builtBy: boolean; editor: { version: string; commit: string } | null; limits: Limits }

const LIMITS: Limits = { file: 62_914_560, total: 314_572_800, count: 300 };
const HASH = /^[0-9a-f]{64}$/;

export const NO_SUPPORT: Support = { files: false, builtBy: false, editor: null, limits: LIMITS };

/** `info`: the answer of studio/info; `panel`: what the panel page says it can do. */
export function supportOf(info: any, panel: readonly unknown[] = []): Support {
  const has = (f: string) => Array.isArray(info?.features) && info.features.includes(f);
  const n = (k: keyof Limits) => (Number.isFinite(info?.limits?.[k]) && info.limits[k] > 0 ? Number(info.limits[k]) : LIMITS[k]);
  const e = info?.editor;
  const editor = e && typeof e.version === 'string' && e.version ? { version: e.version, commit: typeof e.commit === 'string' ? e.commit : '' } : null;
  return { files: has('files') && panel.includes('files'), builtBy: has('built_by'), editor, limits: { file: n('file'), total: n('total'), count: n('count') } };
}

/** A list from Home Assistant, with only what is a file of a house in it. */
export function cleanList(v: unknown): FileList {
  const out: FileList = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [path, e] of Object.entries(v as Record<string, any>)) {
    if (!safeRelativePath(path) || !ASSET_EXT.test(path) || !HASH.test(String(e?.sha256)) || !Number.isInteger(e?.size) || e.size < 0) continue;
    out[path] = { sha256: e.sha256, size: e.size };
  }
  return out;
}

/** The files of the house that go to Home Assistant. The neighbours' file (site.context) goes its own way. */
export function wantedFiles(raw: unknown): string[] {
  const context = contextFile(raw)?.path;
  return dependencyPaths(raw).filter((p) => p !== context);
}

const hashes = new WeakMap<Uint8Array, Promise<string>>();
/** Home Assistant is often opened over plain http, where the browser has no crypto.subtle: then it is worked out here. */
export function hashOf(bytes: Uint8Array): Promise<string> {
  let h = hashes.get(bytes);
  if (!h) {
    const subtle = globalThis.crypto?.subtle;
    h = (async () => [...(subtle ? new Uint8Array(await subtle.digest('SHA-256', bytes as BufferSource)) : sha256js(bytes))].map((b) => b.toString(16).padStart(2, '0')).join(''))();
    hashes.set(bytes, h);
  }
  return h;
}

export interface FileIo {
  get(sha256: string): Promise<ArrayBuffer>;
  put(sha256: string, bytes: Uint8Array): Promise<{ sha256: string; size: number }>;
  /** Which of these Home Assistant does not have. */
  have(sha256: string[]): Promise<string[]>;
}

/** The files read from Home Assistant or sent there, each once while the page is open, and a few at a time. */
export class FileStore {
  private kept = new Map<string, Promise<Uint8Array>>();
  private running = 0;
  private waiting: (() => void)[] = [];
  constructor(private io: FileIo, private atOnce = 3) {}

  private async turn<T>(run: () => Promise<T>): Promise<T> {
    if (this.running >= this.atOnce) await new Promise<void>((go) => this.waiting.push(go));      // the one that ends hands its turn over
    else this.running++;
    try { return await run(); } finally { const next = this.waiting.shift(); if (next) next(); else this.running--; }
  }

  keep(sha256: string, bytes: Uint8Array): void { this.kept.set(sha256, Promise.resolve(bytes)); }

  /** The bytes, checked. A read that fails is made again next time. */
  read(path: string, e: FileEntry): Promise<Uint8Array> {
    let got = this.kept.get(e.sha256);
    if (!got) {
      got = this.turn(async () => {
        const bytes = new Uint8Array(await this.io.get(e.sha256));
        if (bytes.length !== e.size || await hashOf(bytes) !== e.sha256) throw new Error(t('{path}: the copy in Home Assistant is damaged', { path }));
        return bytes;
      });
      this.kept.set(e.sha256, got);
      got.catch(() => this.kept.delete(e.sha256));
    }
    return got;
  }

  missing(list: FileList): Promise<string[]> {
    const all = [...new Set(Object.values(list).map((e) => e.sha256))];
    return all.length ? this.io.have(all) : Promise.resolve([]);
  }

  async send(sha256: string, bytes: Uint8Array): Promise<void> {
    await this.turn(async () => {
      const r = await this.io.put(sha256, bytes);
      if (r?.sha256 !== sha256 || r.size !== bytes.length) throw new Error(t('Home Assistant did not keep the whole file'));
    });
    this.keep(sha256, bytes);
  }
}

export interface Sending {
  /** The files the house now refers to (wantedFiles). */
  paths: string[];
  /** What Home Assistant's list has for the open house, but for a path this page holds something else at. */
  known(path: string): FileEntry | undefined;
  /** The bytes, from where the house was opened or from this page. */
  read(path: string): Promise<Uint8Array>;
  limits: Limits;
  progress?(n: number, of: number): void;
}

/** Why Home Assistant did not take a file: the codes its panel gives, in the person's language. */
function refusedWords(e: unknown): string {
  switch ((e as { code?: string }).code) {
    case 'too_large': return t('it is too large');
    case 'no_room': return t('there is no room left there');
    case 'not_admin': return t('only administrators can save files there');
    default: return (e as Error).message;
  }
}

const mb = (n: number) => Math.max(1, Math.ceil(n / 1_048_576));

/** Everything the house refers to is in Home Assistant when this returns: the whole new list for the save, and the
 *  files that could not be read anywhere (the house keeps naming them). Throws, in words for the person, when a file
 *  does not fit or was not taken: then nothing may be saved. */
export async function sendFiles(store: FileStore, s: Sending): Promise<{ files: FileList; missing: string[] }> {
  const files: FileList = {}, missing: string[] = [], mine = new Map<string, Uint8Array>();
  for (const path of s.paths) {
    const known = s.known(path);
    if (known) { files[path] = known; continue; }
    let bytes: Uint8Array;
    try { bytes = await s.read(path); } catch { missing.push(path); continue; }
    if (bytes.length > s.limits.file) throw new Error(t('Not saved: {path} is {size} MB, and Home Assistant takes at most {max} MB for one file.', { path, size: mb(bytes.length), max: Math.floor(s.limits.file / 1_048_576) }));
    const sha256 = await hashOf(bytes);
    files[path] = { sha256, size: bytes.length };
    mine.set(sha256, bytes);
  }
  const list = Object.values(files), total = list.reduce((n, e) => n + e.size, 0);
  if (list.length > s.limits.count) throw new Error(t('Not saved: the house uses {n} files, and Home Assistant takes at most {max}.', { n: list.length, max: s.limits.count }));
  if (total > s.limits.total) throw new Error(t('Not saved: the house’s files are {size} MB together, and Home Assistant takes at most {max} MB.', { size: mb(total), max: Math.floor(s.limits.total / 1_048_576) }));

  const lacks = await store.missing(files);
  let n = 0;
  if (lacks.length) s.progress?.(0, lacks.length);
  await Promise.all(lacks.map(async (sha256) => {
    const named = Object.keys(files).filter((p) => files[p]!.sha256 === sha256), path = named[0]!;
    let bytes = mine.get(sha256);
    // listed, but cleaned away there since: from this page's memory, if it was read
    if (!bytes) try { bytes = await store.read(path, files[path]!); } catch {
      for (const p of named) { delete files[p]; missing.push(p); }
      return;
    }
    try { await store.send(sha256, bytes); } catch (e) {
      throw new Error(t('Not saved: {path} could not be sent to Home Assistant ({message}). Your changes are still here; try Save again.', { path, message: refusedWords(e) }));
    }
    s.progress?.(++n, lacks.length);
  }));
  return { files, missing: missing.sort() };
}

// --- who built it (#814) -------------------------------------------------------------------------------------------

/** What Publish in the panel says of itself; null when the integration does not know which editor it serves. */
export const panelBuiltBy = (editor: Support['editor']): BuiltBy | null =>
  editor && cleanBuiltBy({ app: 'home-studio', version: editor.version, commit: editor.commit, where: 'panel' });

/** "Home Studio 0.9 (a1b2c3d)" */
export function buildWords(b: { app?: string; version: string; commit: string }): string {
  const app = !b.app || b.app === 'home-studio' ? 'Home Studio' : b.app;
  return `${app} ${b.version}${b.commit ? ` (${b.commit.slice(0, 7)})` : ''}`;
}

/** The same build of Home Studio: by commit where both have one (one may be shortened), else by version. */
export function sameBuild(a: { version: string; commit: string }, b: { version: string; commit: string }): boolean {
  if (a.commit && b.commit) return a.commit.startsWith(b.commit) || b.commit.startsWith(a.commit);
  return a.version === b.version;
}
