// Where a house's register (register.json: the wishes people wrote, and what the card keeps about each element) is,
// and the one way it is written, shared by `home-studio notes` and the editor (#396).
import { chmodSync, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { openProject } from './project.ts';

/** The register of a house file or project folder: the first that exists of private/register.json (a project folder),
 *  register.json beside the house and out/register.json (where the legacy `serve` keeps it). None: the first of these,
 *  where a new one is made. `name` is relative to the project, for messages. */
export function registerOf(houseOrFolder: string): { path: string; name: string } {
  const p = openProject(houseOrFolder), dir = dirname(p.housePath);
  const places = [...(p.paths.private ? [join(p.paths.private, 'register.json')] : []), join(dir, 'register.json'), join(p.paths.out, 'register.json')];
  const path = places.find((f) => existsSync(f)) ?? places[0]!;
  return { path, name: relative(p.root, path).split('\\').join('/') };
}

/** --register given a house file or a folder means that house's register. */
export function registerArg(arg: string): string {
  let folder = false;
  try { folder = statSync(arg).isDirectory(); } catch { /* not there */ }
  return folder || /\.ya?ml$/i.test(arg) ? registerOf(arg).path : arg;
}

const read = (path: string): string | null => (existsSync(path) ? readFileSync(path, 'utf8') : null);

/** Reads the register, applies `change` and writes what it returns. Nothing waits in between, and a file that changed
 *  meanwhile is read again, so another program's change is not written over. No file: `change` gets null. Throws
 *  SyntaxError when the file is not JSON. A link is followed: the file it points to is written, the link stays. */
export function updateRegister(given: string, change: (register: unknown) => unknown): unknown {
  const path = existsSync(given) ? realpathSync(given) : given;
  for (let tries = 0; ; tries++) {
    const text = read(path);
    const next = change(text === null ? null : JSON.parse(text));
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.${process.pid}.tmp`;
    try {
      // a new file is the owner's alone; one that is there keeps the access it has
      writeFileSync(tmp, JSON.stringify(next, null, 1) + '\n', { mode: 0o600 });
      if (text !== null) chmodSync(tmp, statSync(path).mode & 0o777);
      if (read(path) === text) { renameSync(tmp, path); return next; }
    } finally { rmSync(tmp, { force: true }); }
    if (tries >= 4) throw new Error('the register keeps changing; try again');
  }
}
