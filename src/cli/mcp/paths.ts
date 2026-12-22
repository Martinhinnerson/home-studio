// `mcp` serves one project folder. Every file a tool names goes through here.
import { lstat, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, resolve, sep } from 'node:path';
import { CliFailure } from '../failure.ts';

const refuse = (message: string) => new CliFailure(2, { code: 'path_refused', message });
const inside = (root: string, path: string) => path.startsWith(root.endsWith(sep) ? root : root + sep);

/** The real path of a house file named relative to `root` (itself a real path). Refuses anything that leaves the
 *  folder, lexically or through a symlink, and for writing also a file that is itself a symlink (as `edit` does). */
export async function housePath(root: string, name = 'house.yaml', write = false): Promise<string> {
  const path = resolve(root, name);
  if (name.includes('\0') || (!isAbsolute(name) && name.split(/[\\/]/).includes('..')) || !inside(root, path))
    throw refuse(`'${name.slice(0, 200)}' is outside the project folder. Name a file inside it, without '..'`);
  if (!/\.ya?ml$/i.test(path)) throw refuse('a house file ends in .yaml or .yml');
  let real: string;
  try { real = await realpath(path); }
  catch {
    const here = (await readdir(root).catch(() => [])).filter((f) => /\.ya?ml$/i.test(f)).slice(0, 20);
    throw new CliFailure(1, { code: 'read_failed', message: `no file '${name.slice(0, 200)}' in the project folder. YAML files at its top: ${here.join(', ') || 'none'}` });
  }
  if (!inside(root, real)) throw refuse(`'${name.slice(0, 200)}' is a link that leads outside the project folder`);
  if (!/\.ya?ml$/i.test(real)) throw refuse('a house file ends in .yaml or .yml');
  if (write && (await lstat(path)).isSymbolicLink()) throw refuse('write requires a regular house file, not a symlink');
  return real;
}
