import { lstat, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { keepReplaced } from '../io/snapshots.ts';

export class CommitConflict extends Error {}

/** Why a lock file refuses a write. It is called safe to remove only when its writer is certainly gone; anything
 *  else (a live pid, which may also be a reused one, no permission to look, an empty or unreadable lock, a lock from
 *  another computer) may be live. The lock is never cleared here: between looking and unlinking, another writer could
 *  clear it too and take a new one, which this one would then remove. */
export async function lockRefusal(lockPath: string): Promise<string> {
  const read = async () => {
    const s = await lstat(lockPath);
    return s.isFile() && s.size <= 512 ? readFile(lockPath, 'utf8') : '';
  };
  const unsure = 'writer lock exists. Check for an active writer before removing ' + lockPath;
  try {
    const text = await read(), m = /^([1-9]\d{0,9})(?: (\S+)\n)?$/.exec(text);   // "<pid> <host>\n"; before #563 only "<pid>"
    if (!m) return unsure;
    const pid = Number(m[1]), host = m[2];
    if (host && host !== hostname()) return `writer lock exists, made by process ${pid} on ${host}. Check for an active writer there before removing ${lockPath}`;
    try { process.kill(pid, 0); return `process ${pid} is writing this file, or has the number of a writer that crashed. Check it before removing ${lockPath}`; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') return unsure; }
    // a writer removes its lock before it exits: the same lock still here means it crashed, a different one is another writer's
    if (await read() !== text) return unsure;
    return host ? `a writer crashed and left its lock: process ${pid} is gone. Safe to remove: ${lockPath}`
      : `writer lock exists; its process ${pid} is not running on this computer. Unless another computer is writing this file, remove ${lockPath}`;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'another writer held the lock and has just finished. Inspect again before retrying' : unsure;
  }
}

// All cooperating writers use the same exclusive lock. External editors can
// still race the final read and rename. Never steal a possibly live lock.
// What is replaced is kept in the house's history when no version holds it (#896); `keep: false` for a caller that has
// seen to that itself. A version that cannot be kept is said and does not stop the write.
export async function commitHouse(file: string, original: Buffer, updated: string | Buffer, o: { keep?: boolean } = {}) {
  const lockPath = file + '.home-studio.lock';
  const lock = await open(lockPath, 'wx', 0o600).catch(async e => {
    if (e.code === 'EEXIST') throw new CommitConflict(await lockRefusal(lockPath));
    throw e;
  });
  try {
    await lock.writeFile(`${process.pid} ${hostname()}\n`);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('write requires a regular house file without symlinks or hard links');
    const verify = async () => {
      const current = await lstat(file);
      if (current.dev !== stat.dev || current.ino !== stat.ino || current.mode !== stat.mode ||
          current.nlink !== 1 || !(await readFile(file)).equals(original)) {
        throw new CommitConflict('source changed. Inspect again before retrying');
      }
    };
    await verify();
    const bytes = typeof updated === 'string' ? Buffer.from(updated) : updated;
    if (original.equals(bytes)) return;
    // Do not bypass a read-only source via writable parent directory.
    if (!(stat.mode & 0o222)) throw new Error('source is read-only');
    const writable = await open(file, 'r+');
    await writable.close();
    const path = file + '.' + randomUUID() + '.tmp';
    const tmp = await open(path, 'wx', 0o600);
    let renamed = false;
    try {
      try {
        await tmp.writeFile(updated);
        await tmp.chmod(stat.mode & 0o777);
        await tmp.sync();
      } finally { await tmp.close(); }
      const kept = o.keep === false ? null : keepReplaced(file);
      if (kept?.error) console.error(`warning: the text this replaces was not kept in history: ${kept.error}`);
      await verify();
      await rename(path, file);
      renamed = true;
      kept?.written(bytes);
    } finally { if (!renamed) await unlink(path); }
  } finally {
    try { await lock.close(); } finally { await unlink(lockPath); }
  }
}

/** The bytes of a file a command is about to replace whole, or null where there is no regular file (nothing, or a device such as /dev/stdout). */
export async function existingFile(file: string): Promise<Buffer | null> {
  const s = await stat(file).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
  return s?.isFile() ? readFile(file) : null;
}

/** Replaces a whole house file: over `old` (from existingFile) as commitHouse does; where there was none, only if there still is none. */
export async function writeOver(file: string, old: Buffer | null, text: string) {
  if (old) return commitHouse(file, old, text);
  const s = await stat(file).catch(() => null);
  if (s?.isFile()) throw new CommitConflict('the file appeared meanwhile. Nothing was written: ' + file);
  await writeFile(file, text, { flag: s ? 'w' : 'wx' }).catch((e) => {
    if (e.code === 'EEXIST') throw new CommitConflict('the file appeared meanwhile. Nothing was written: ' + file);
    throw e;
  });
}
