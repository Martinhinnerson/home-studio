import { lstat, open, readFile, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

export class CommitConflict extends Error {}

// All cooperating writers use the same exclusive lock. External editors can
// still race the final read and rename. Never steal a possibly live lock.
export async function commitHouse(file: string, original: Buffer, updated: string | Buffer) {
  const lockPath = file + '.home-studio.lock';
  const lock = await open(lockPath, 'wx', 0o600).catch(e => {
    if (e.code === 'EEXIST') throw new CommitConflict('writer lock exists. Check for an active writer before removing ' + lockPath);
    throw e;
  });
  try {
    await lock.writeFile(String(process.pid));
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
    if (original.equals(typeof updated === 'string' ? Buffer.from(updated) : updated)) return;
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
      await verify();
      await rename(path, file);
      renamed = true;
    } finally { if (!renamed) await unlink(path); }
  } finally {
    try { await lock.close(); } finally { await unlink(lockPath); }
  }
}
