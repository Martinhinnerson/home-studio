// The files of a house between its folder here and Home Assistant (#813): what is here, sending, and fetching. What they
// are and how they compare: core/ha-files.ts. Rules for fetching. Only into the house's own folder, never through a link,
// never over the house, a private file or a credential, and nothing is ever deleted. Every file is fetched beside its
// place and held against its size and fingerprint before any of them is moved in, so a lost connection leaves the folder
// as it was. A file that is replaced is kept in History first.
import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, readFile, rename, rmdir, stat, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { compareFiles, FILE_LIMITS, houseFileNames, listedPath, type FileEntry, type FileLimits, type FileList, type Here, type HouseFile } from '../core/ha-files.ts';
import { isPrivatePath, openProject } from '../io/project.ts';
import { HaTargetError, type HaDraftInfo, type HaTarget } from '../io/publish-target.ts';
import { DraftError } from './draft-error.ts';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const codeOf = (e: unknown) => String((e as NodeJS.ErrnoException)?.code ?? '');

/** The files that a house text names and that may travel; none when it cannot be read. */
export function filesOf(text: string | null): string[] {
  try { return text === null ? [] : houseFileNames(parse(text)); } catch { return []; }
}

const known = new Map<string, { as: string; sha256: string }>();     // a status is asked for often: a file is read again only when it changed
async function hereAt(at: string): Promise<Here> {
  try {
    const s = await stat(at);
    if (!s.isFile()) return 'not-allowed';
    if (s.size > FILE_LIMITS.file) return { sha256: '', size: s.size };          // never sent: not worth reading
    const as = [s.ino, s.size, s.mtimeMs, s.ctimeMs].join(), had = known.get(at);
    if (had?.as === as) return { sha256: had.sha256, size: s.size };
    const bytes = await readFile(at), sha256 = sha(bytes);
    if (bytes.length === s.size) known.set(at, { as, sha256 });
    return { sha256, size: bytes.length };
  } catch (e) { return ['ENOENT', 'ENOTDIR'].includes(codeOf(e)) ? 'missing' : 'not-allowed'; }
}
export async function localFiles(house: string, names: readonly string[]): Promise<Record<string, Here>> {
  const out: Record<string, Here> = {}, project = openProject(house);
  for (const p of names) { const at = join(dirname(house), p); out[p] = isPrivatePath(project, at) ? 'not-allowed' : await hereAt(at); }
  return out;
}

/** Both sides' files, as they were when they were looked at. */
export interface FilesLook {
  /** false: the integration is older than the files of a house */
  supported: boolean; limits: FileLimits;
  /** named by the house here, by the draft, and by either */
  mine: string[]; theirs: string[]; all: string[];
  here: Record<string, Here>; there: FileList; base?: FileList;
}
export async function lookAtFiles(house: string, local: string, draft: HaDraftInfo, base: FileList | undefined, t: HaTarget): Promise<FilesLook> {
  const mine = filesOf(local), theirs = draft.text === local ? mine : filesOf(draft.text), all = [...new Set([...mine, ...theirs])].sort();
  const info = all.length && draft.files ? await t.info() : null;
  return { supported: !!info?.files || (!all.length && !!draft.files), limits: info?.limits ?? FILE_LIMITS, mine, theirs, all, here: await localFiles(house, all), there: draft.files ?? {}, ...(base ? { base } : {}) };
}
export const compared = (f: FilesLook, names: readonly string[]): HouseFile[] => compareFiles(names, f.here, f.there, f.base, f.limits);
/** The files that say which side is newer: of the text that will stand, of both when both changed. */
export const namesFor = (f: FilesLook, text: { same: boolean; here: boolean; there: boolean }): string[] => (text.same || (text.here && !text.there) ? f.mine : text.there && !text.here ? f.theirs : f.all);

/** What the draft lists after a send: ours, and theirs for a file that is not here. */
export function listToSend(f: FilesLook, files: readonly HouseFile[]): { list: FileList; sent: string[] } {
  const list: FileList = {}, sent: string[] = [];
  for (const { path, state } of files) {
    const ours = state === 'same' || state === 'not-there' || state === 'differs';
    const e = ours ? f.here[path] as FileEntry : f.there[path];
    if (e) list[path] = { sha256: e.sha256, size: e.size };
    if (state === 'not-there' || state === 'differs') sent.push(path);
  }
  return { list, sent };
}

const lost = (what: string, e: unknown): never => {
  if (e instanceof DraftError) throw e;
  throw new DraftError(`${what}: ${(e as Error).message}`, 1, { cause: e, ...(e instanceof HaTargetError && e.reason === 'other_bytes' ? { code: 'bytes' as const } : {}) });
};
/** Sends what Home Assistant does not hold yet of these files. After a lost connection the next run goes on where this one
 *  stopped. Nothing refers to them before the draft is saved. */
export async function upload(house: string, t: HaTarget, list: FileList, paths: readonly string[], bytesOf = (p: string): Promise<Uint8Array> => readFile(join(dirname(house), p))): Promise<void> {
  try {
    const lacks = await t.lacks([...new Set(paths.map((p) => list[p]!.sha256))]);
    for (const p of paths) {
      const e = list[p]!;
      if (!lacks.has(e.sha256)) continue;
      const bytes = await bytesOf(p).catch(() => null);
      if (!bytes || sha(bytes) !== e.sha256) throw new DraftError(`${p} changed while it was being sent; nothing was saved. Run it again`, 2, { code: 'changed' });
      await t.putHouseFile(e.sha256, bytes);
      lacks.delete(e.sha256);
    }
  } catch (e) { lost('cannot send the files of the house; nothing was saved', e); }
}

/** One file of Home Assistant's, held against its size and fingerprint. */
export async function fetchFile(t: HaTarget, e: FileEntry, path = 'a file'): Promise<Uint8Array> {
  const bytes = await t.getHouseFile(e.sha256, e.size).catch((x) => lost('cannot fetch the files of the house; nothing was changed', x));
  if (bytes.length !== e.size || sha(bytes) !== e.sha256) throw new DraftError(`${path} came from Home Assistant with other contents than it says; nothing was changed`, 1, { code: 'bytes' });
  return bytes;
}

const linkAt = (p: string) => { try { return lstatSync(p); } catch { return null; } };
/** Why a file from Home Assistant may not be written at this path, or null. */
export function mayNotWrite(house: string, path: string): string | null {
  if (!listedPath(path)) return 'not a plain path inside the house\'s folder';
  const dir = resolve(dirname(house)), at = join(dir, path);
  if (at.toLowerCase() === resolve(house).toLowerCase()) return 'the house itself';
  if (isPrivatePath(openProject(house), at)) return 'private, or outside the house\'s folder';
  let p = dir;
  const parts = path.split('/');
  for (const [i, part] of parts.entries()) {
    const s = linkAt(p = join(p, part));
    if (!s) return null;
    if (s.isSymbolicLink()) return 'a link, which is not written through';
    if (i < parts.length - 1 ? !s.isDirectory() : !s.isFile()) return 'something else has that name';
  }
  return null;
}
function place(house: string, path: string): string {
  const why = mayNotWrite(house, path);
  if (why) throw new DraftError(`${path} is not written: ${why}`, 2, { code: 'path' });
  return join(resolve(dirname(house)), path);
}

/** Fetches the files, and then does it all at once: `keep` keeps the version (given the files that will be replaced),
 *  the new files come in, `commit` writes the house, and the replaced files follow. When `commit` refuses, the files that
 *  came in go away again. `over`: replace the file that is here. */
export async function bringFiles(house: string, t: HaTarget, f: FilesLook, paths: readonly string[], over: readonly string[], keep: (old: Map<string, Uint8Array>) => void, commit: () => Promise<void>): Promise<void> {
  const files = paths.map((path) => ({ path, at: place(house, path), entry: f.there[path]!, over: over.includes(path), tmp: '', made: undefined as string | undefined, came: '' as '' | 'link' | 'copy' }));
  const current = async (at: string) => { const b = await readFile(at).catch(() => null); return b && { bytes: b, sha256: sha(b) }; };
  try {
    for (const x of files) {
      const folder = dirname(x.at);
      x.made = await mkdir(folder, { recursive: true });
      place(house, x.path);                                    // again, now that its folder is there
      const tmp = join(folder, `.${basename(x.at).slice(0, 80)}.${randomUUID()}.tmp`);
      const h: FileHandle = await open(tmp, 'wx');              // before it is fetched: a folder that takes nothing says so at once
      x.tmp = tmp;
      try {
        await h.writeFile(await fetchFile(t, x.entry, x.path));
        await h.sync();
      } finally { await h.close(); }
    }
    const old = new Map<string, Uint8Array>(), was = (p: string) => (f.here[p] as FileEntry).sha256;
    for (const x of files) if (x.over) {
      const now = await current(x.at);
      if (now?.sha256 !== was(x.path)) throw new DraftError(`${x.path} changed since it was looked at; nothing was changed. Look again`, 2, { code: 'changed' });
      old.set(x.path, now.bytes);
    }
    keep(old);
    try {
      for (const x of files) if (!x.over) {
        place(house, x.path);
        // whole, and never over a file that appeared meanwhile; a disk without hard links gets an exclusive copy
        try { await link(x.tmp, x.at); x.came = 'link'; } catch (e) {
          if (codeOf(e) !== 'EEXIST') { await copyFile(x.tmp, x.at, constants.COPYFILE_EXCL); x.came = 'copy'; }
          else if ((await current(x.at))?.sha256 !== x.entry.sha256) throw new DraftError(`${x.path} appeared here meanwhile; nothing was changed. Look again`, 2, { code: 'changed' });
        }
      }
      await commit();
    } catch (e) {
      for (const x of files) if (x.came) {                       // only what came in just now
        const [a, b] = await Promise.all([lstat(x.at).catch(() => null), lstat(x.tmp).catch(() => null)]);
        if (a && b && (x.came === 'link' ? a.ino === b.ino : (await current(x.at))?.sha256 === x.entry.sha256)) await unlink(x.at).catch(() => {});
      }
      throw e;
    }
    for (const x of files) if (x.over) {
      place(house, x.path);
      if ((await current(x.at))?.sha256 !== was(x.path)) throw new DraftError(`${x.path} changed just now, so it was left as it is. Look again`, 2, { code: 'changed' });
      await rename(x.tmp, x.at);
    }
  } catch (e) {
    const code = codeOf(e);
    if (['EACCES', 'EPERM', 'EROFS'].includes(code)) throw new DraftError(`this computer does not allow writing in the house's folder (${code})`, 1, { code: 'denied' });
    if (['ENOSPC', 'EDQUOT'].includes(code)) throw new DraftError(`there is no room left for the files in the house's folder (${code})`, 1, { code: 'full' });
    lost('cannot fetch the files of the house', e);
  } finally {
    for (const x of files) if (x.tmp) await unlink(x.tmp).catch(() => {});
    // the folders made for them, while they are empty
    for (const x of files.reverse()) if (x.made) for (let d = dirname(x.at); d.length >= x.made.length && await rmdir(d).then(() => true, () => false); d = dirname(d)) { /* the next one up */ }
  }
}
