// Reads the files a batch names, from the house file's folder and nowhere else (#765).
import { open, realpath } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { loadBatchFiles } from '../io/batch-files.ts';
import { MAX_FILE } from '../io/heights-file.ts';

/** A regular file of at most 64 MiB, read once. */
export async function readLimited(path: string): Promise<Uint8Array> {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_FILE) throw new Error('survey must be a regular file of at most 64 MiB');
    const data = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error('survey changed while reading');
    return data.subarray(0, offset);
  } finally { await file.close(); }
}

/** `path` (checked as words already) under `dir`; a link that leads out of the folder is refused. */
async function readBeside(dir: string, path: string): Promise<Uint8Array> {
  const root = await realpath(dir);
  const real = await realpath(resolve(root, path)).catch(() => { throw new Error("there is no such file in the house's folder"); });
  if (!real.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error("this is a link that leads outside the house's folder");
  return readLimited(real);
}

export const houseBatchFiles = (houseFile: string, commands: unknown) => loadBatchFiles(commands, (path) => readBeside(dirname(resolve(houseFile)), path));
