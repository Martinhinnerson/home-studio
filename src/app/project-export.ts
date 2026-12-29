// "Export project archive…" (#304, #398, #819): the open house as one file, "For someone else" (nothing that says where
// or whose it is) or "For myself" (everything but passwords and tokens). What each leaves out is decided in
// src/io/archive-share.ts, as for `home-studio pack`; here the files are gathered. The open house is never changed.
import { parse } from 'yaml';
import { packArchive } from '../io/archive.ts';
import { FOR_ME, FOR_OTHERS, LeftOut, leaveOut } from '../io/archive-share.ts';
import { MANIFEST, manifestText, newManifest, pdfSources, privatePrefixes } from '../io/project-format.ts';
import { HA_SYNC_FILE, contextFile, dependencyPaths, isCredentialPath, isPrivateName, safeRelativePath } from '../io/project-deps.ts';
import { viewPhotoFiles } from '../core/view-photo.ts';
import { dirReader, type Source } from './files.ts';
import { folderName } from './save-project.ts';

export type ExportFor = 'others' | 'me';

/** May this file (by its path in the project folder) leave in an archive for anyone? Asked before the file is read. */
export function exportable(path: string): boolean {
  const low = path.toLowerCase();
  return !isPrivateName(path) && !privatePrefixes('folder').some((p) => low.startsWith(p))
    && !low.startsWith('out/') && !low.split('/').some((s) => s.startsWith('.'));
}
const isHistory = (path: string) => /^(.*\/)?([^/]+\.)?history\//i.test(path);

const today = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface Exported {
  file: string; bytes: Uint8Array;
  missing: string[];      // files the house names that could not be read
  left: LeftOut;          // what was left out on purpose
  /** For myself: this page cannot reach the private files of the house (it has only the file, or a server's copy). */
  unreached: boolean;
}

/** Every file of the house's folder that is not hidden or built, private ones too: names only, nothing is read. Beside a
 *  loose house: the files there, the project folders, and the folders that carry its name (`house.alts/`). */
async function folderFiles(dir: FileSystemDirectoryHandle, loose: string | null, depth = 0, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for await (const [name, at] of (dir as any).entries() as AsyncIterable<[string, any]>) {
    const path = prefix + name;
    if (name.startsWith('.') || path === 'out') continue;
    if (at.kind === 'file') out.push(path);
    else if (depth < 8 && (depth > 0 || loose === null || /^(palettes|references|views|textures|models|assets)$/i.test(name) || name.startsWith(`${loose}.`) && !/\.hstudio$/i.test(name))) out.push(...await folderFiles(at, loose, depth + 1, path + '/'));
  }
  return out;
}

export async function exportArchive(source: Source, text: string, opts: { who?: ExportFor; now?: Date } = {}): Promise<Exported> {
  const project = source.project, now = opts.now ?? new Date(), mine = opts.who === 'me';
  const enc = new TextEncoder(), house = project?.house ?? source.name, prefix = house.slice(0, house.lastIndexOf('/') + 1);
  const files = new Map<string, Uint8Array>([[house, enc.encode(text)]]);
  const root = project?.root ?? (project ? undefined : source.dir), read = root ? dirReader(root) : null;
  // the folder's own project.yaml; a restored draft without the folder gets a new one with the same id
  if (project) files.set(MANIFEST, project.root ? await read!(MANIFEST) : enc.encode(project.text ?? manifestText({ ...newManifest(project.name, now), id: project.id, house })));

  let raw: unknown = null;
  try { raw = parse(text); } catch { /* the house text itself is still archived */ }
  const context = contextFile(raw), left = new LeftOut();
  const named = [...dependencyPaths(raw), ...(mine ? viewPhotoFiles(raw) : []), ...pdfSources(raw).map((r) => r.value.split('#')[0]!).filter(safeRelativePath), ...(context?.safe ? [context.path] : [])];
  const wanted = new Set([...named, ...Object.keys(source.held ?? {})].map((p) => prefix + p));
  if (root) for (const p of await folderFiles(root, project ? null : source.name.replace(/\.ya?ml$/i, ''))) wanted.add(p);
  else for (const p of await source.list?.().catch(() => []) ?? []) wanted.add(prefix + p);
  for (const p of source.extra?.keys() ?? []) wanted.add(p);

  const missing: string[] = [];
  for (const path of wanted) {
    if (files.has(path) || !safeRelativePath(path) || path === MANIFEST && project) continue;
    const local = path.startsWith(prefix) ? path.slice(prefix.length) : null;
    if (HA_SYNC_FILE.test(path)) continue;
    if (isCredentialPath(path)) { left.add('credentials', path); continue; }
    if (isPrivateName(path) || local !== null && isPrivateName(local)) {
      if (!mine) { left.add(isHistory(path) ? 'history' : 'private', path); continue; }
    } else if (!exportable(path) || local !== null && !exportable(local)) continue;
    try {
      // held images are only in the page; everything else is read where the folder has it
      files.set(path, source.extra?.get(path) ?? (local !== null && (!read || source.held?.[local]) ? await source.readFile(local) : await read!(path)));
    } catch { missing.push(path); }
  }
  leaveOut(files, { house, ...(project ? { project: MANIFEST } : {}) }, mine ? FOR_ME : FOR_OTHERS, left);
  const has = (test: (p: string) => boolean) => [...files.keys()].some(test);
  const { bytes, skipped } = await packArchive({ house, files, leftOut: left.kinds, ...(project ? { project: MANIFEST } : {}),
    ...(has((p) => isPrivateName(p) && !isHistory(p)) ? { private: true } : {}), ...(has(isHistory) ? { history: true } : {}) });
  for (const p of skipped) left.add('credentials', p);
  return { file: project ? `${folderName(project.name) || 'project'}-${today(now)}.hstudio` : source.name.replace(/\.ya?ml$/i, '') + '.hstudio', bytes, missing, left,
    unreached: mine && !root && !source.archive && !source.kept && !source.extra };
}
