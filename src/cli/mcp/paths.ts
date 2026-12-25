// `mcp` serves one project folder. Every file a tool names goes through here.
import { scenarioDir } from '../scenario.ts';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { CliFailure } from '../failure.ts';
import { proposalDir } from '../proposal-store.ts';
import { altDir } from '../../core/alternatives.ts';
import { isProjectFolder, openProject } from '../../io/project.ts';

const refuse = (message: string) => new CliFailure(2, { code: 'path_refused', message });
const inside = (root: string, path: string) => path.startsWith(root.endsWith(sep) ? root : root + sep);

/** The real path of a house file named relative to `root` (itself a real path). Refuses anything that leaves the
 *  folder, lexically or through a symlink, and for writing also a file that is itself a symlink (as `edit` does). */
export async function housePath(root: string, name?: string, write = false): Promise<string> {
  name ??= isProjectFolder(root) ? openProject(root).manifest!.house : 'house.yaml';   // a project folder's manifest names it (#398)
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

/** The real path of a file a call reads inside `root`: it ends as `ext` says, is a regular file and not too large. */
async function filePath(root: string, name: string, ext: RegExp, what: string, ends: string): Promise<string> {
  const path = resolve(root, name), short = name.slice(0, 200);
  if (name.includes('\0') || (!isAbsolute(name) && name.split(/[\\/]/).includes('..')) || !inside(root, path))
    throw refuse(`'${short}' is outside the project folder. Name a file inside it, without '..'`);
  if (!ext.test(path)) throw refuse(`${what} ends in ${ends}`);
  const real = await realpath(path).catch(() => { throw new CliFailure(1, { code: 'read_failed', message: `no file '${short}' in the project folder` }); });
  if (!inside(root, real)) throw refuse(`'${short}' is a link that leads outside the project folder`);
  const there = await lstat(real);
  if (!ext.test(real) || !there.isFile()) throw refuse(`${what} is a regular ${ends} file`);
  if (there.size > MAX_DATA) throw refuse(`'${short}' is larger than ${MAX_DATA} bytes`);
  return real;
}
const MAX_DATA = 16 << 20;

/** A Home Assistant snapshot, confirmed links or a marks legend. */
export const dataPath = (root: string, name: string) => filePath(root, name, /\.json$/i, 'a snapshot, links or legend file', '.json');
/** The image a marks legend was written for. */
export const imagePath = (root: string, name: string) => filePath(root, name, /\.(png|svg)$/i, 'a marked image', '.png or .svg');

/** A folder of stored files is used only through real folders inside the project, and no file among them is a link. */
async function checkStore(root: string, dirs: string[], what: string): Promise<void> {
  for (const path of dirs) {
    const there = await lstat(path).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
    if (!there) return;
    if (!inside(root, await realpath(path).catch(() => ''))) throw refuse(`'${path.slice(root.length + 1, root.length + 201)}' is a link that leads outside the project folder`);
  }
  const link = (await readdir(dirs.at(-1)!, { withFileTypes: true })).find((e) => e.isSymbolicLink());
  if (link) throw refuse(`the ${what} folder holds a symlink, '${link.name.slice(0, 100)}'. Remove it first`);
}

/** .home-studio/proposals of a house from housePath, which may not exist yet. */
export const checkProposalDir = (root: string, house: string) => checkStore(root, [dirname(proposalDir(house)), proposalDir(house)], 'proposals');
/** <house>.alts, where alternatives and trial layouts are kept. */
export const checkAltDir = (root: string, house: string) => checkStore(root, [altDir(house)], 'alternatives');
/** The project's scenarios folder (#327). */
export const checkScenarioDir = (root: string, house: string) => checkStore(root, [scenarioDir(house)], 'scenarios');
/** The automation drafts folder (#286): private/automations of a project folder, `<stem>.automations` of a loose house. */
export function checkAutomationDir(root: string, house: string): Promise<void> {
  const dir = openProject(house).paths.automations;
  return checkStore(root, dirname(dir) === root ? [dir] : [dirname(dir), dir], 'automations');
}
