// home-studio share <house> --out DIR [--single-file] [--name TEXT]  (#631)
// A read-only 3D view of the house as a folder or one .html file: no editing, no Home Assistant, nothing fetched.
// What goes in is src/share/model.ts's allow-list.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadHouse, problemText } from '../core/index.ts';
import { exportReader, nodeWriter, openProject } from '../io/project.ts';
import { folderFiles, shareFileName, singleFile, SHARE_MARK, WARN_BYTES } from '../share/files.ts';
import { shareModel, shareReader } from '../share/model.ts';
import { shareRuntime } from '../share/bundle.ts';
import { SHARE_LEFT_OUT } from '../app/share-words.ts';

const HELP = `usage: home-studio share <house> --out DIR [--single-file] [--name TEXT]
A read-only 3D view to send to someone who installs nothing. DIR gets index.html, house.js and share.js; open
index.html from disk or put the folder on any web server. --single-file writes one .html instead (DIR/<name>-view.html,
or the file when --out ends in .html). Never in it: ${SHARE_LEFT_OUT.join('; ')}.
The house's, floors', rooms' and saved views' names are shown; --name shows another name for the house.
DIR must be new, empty or an earlier share; nothing else is written over.`;

const LIBRARY = resolve(dirname(fileURLToPath(import.meta.url)), '../../library');

/** The page at `path` was written by this command (or the editor): it may be written over. */
const ours = (path: string): boolean => { try { return readFileSync(path, 'utf8').includes(SHARE_MARK); } catch { return false; } };
const size = (n: number) => (n < 1024 * 1024 ? `${Math.ceil(n / 1024)} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export async function runShare(argv: string[]): Promise<number> {
  const pos: string[] = [];
  let out = '', name = '', single = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    else if (a === '--single-file') single = true;
    else if (a === '--out' || a === '-o') out = argv[++i] ?? '';
    else if (a === '--name') name = argv[++i] ?? '';
    else if (a.startsWith('-')) { console.error(`unknown option ${a}\n${HELP}`); return 1; }
    else pos.push(a);
  }
  if (pos.length !== 1 || !out) { console.error(HELP); return 1; }

  const file = openProject(resolve(pos[0]!)).housePath, dir = dirname(file);
  let loaded;
  try { loaded = loadHouse(await readFile(file, 'utf8'), { dir, lenient: true }); }
  catch (e) { console.error(`${file}: ${(e as Error).message}`); return 2; }
  if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }

  const read = async (p: string) => new Uint8Array(await readFile(p.startsWith('library:') ? join(LIBRARY, p.slice(8)) : resolve(dir, p)));
  let model;
  try { model = await shareModel(loaded.house, { readFile: shareReader(exportReader(file, read), read), name }); }
  catch (e) { console.error((e as Error).message); return 2; }

  let target = resolve(out);
  const asFile = single && /\.html?$/i.test(target);
  const folder = asFile ? dirname(target) : target;
  if (existsSync(folder) && !statSync(folder).isDirectory()) { console.error(`${folder} is not a folder`); return 2; }
  const runtime = await shareRuntime();
  let files: Map<string, string>;
  if (single) {
    const fileName = asFile ? target.slice(folder.length + 1) : shareFileName(model.name);
    target = join(folder, fileName);
    if (existsSync(target) && !ours(target)) { console.error(`${target} exists and was not written by share; choose another --out`); return 2; }
    files = new Map([[fileName, singleFile(model, runtime)]]);
  } else {
    if (existsSync(folder) && readdirSync(folder).some((n) => !n.startsWith('.')) && !ours(join(folder, 'index.html'))) {
      console.error(`${folder} is not empty and not an earlier share; choose a new or empty folder`);
      return 2;
    }
    files = folderFiles(model, runtime);
  }
  const writer = nodeWriter(folder);
  writer.dir('.');
  let total = 0;
  for (const [rel, text] of files) {
    const bytes = new TextEncoder().encode(text);
    total += bytes.length;
    writer.file(rel, bytes);
    console.log(`${join(folder, rel)}  ${size(bytes.length)}`);
  }
  console.log(`view of "${model.name}": ${size(total)}`);
  if (total > WARN_BYTES) console.log(`warning: over 25 MB, too large for most email attachments`);
  console.log(`left out: ${SHARE_LEFT_OUT.join('; ')}`);
  if (model.security) console.log(`removed ${model.security} camera, alarm or lock object(s)`);
  return 0;
}
