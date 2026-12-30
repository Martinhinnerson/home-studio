// "Save as project…" (#398): gather what the house uses through its Source, then make a new Name.hstudio folder.
// The originals are only read. Nothing that was there before is written over or removed.
import { parse, stringify } from 'yaml';
import { revisionOf } from '../core/sha256.ts';
import { MANIFEST, newManifest, parseManifest, projectFiles, relinkAssets, writeProjectFiles, type ProjectFile } from '../io/project-format.ts';
import { HA_SYNC_FILE, PROJECT_DIRS, contextFile, dependencyPaths, isCredentialPath, isPrivateName, referencedFiles, safeRelativePath } from '../io/project-deps.ts';
import { viewPhotoFiles } from '../core/view-photo.ts';
import type { Source } from './files.ts';

export interface Gathered {
  assets: Map<string, Uint8Array>;   // what goes under assets/, by its path relative to the house
  alts: Map<string, Uint8Array>;     // a project's own design alternatives (alts/)
  context?: { path: string; bytes: Uint8Array };   // site.context (#740): the neighbours' GeoJSON, kept at its path beside house.yaml
  extras?: Map<string, Uint8Array>;  // everything else that came in its archive (#819), by its path in the new folder
  missing: string[];                 // the house or its folder names them, but they cannot be copied
}

export const inAssets = (p: string) => (p.startsWith('assets/') ? p : `assets/${p}`);
const parsed = (text: string): unknown => { try { return parse(text); } catch { return null; } };
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
const wanted = (p: string) => safeRelativePath(p) && !isPrivateName(p) && !isCredentialPath(p);

/** Every file to copy: those the house names, held underlay images, and the folder's models, images and palettes. */
export async function gatherProject(source: Source, text: string): Promise<Gathered> {
  const raw = parsed(text);
  const paths = new Set([...dependencyPaths(raw), ...viewPhotoFiles(raw).filter(wanted), ...Object.keys(source.held ?? {}).filter(wanted)]);
  const alts: string[] = [];
  for (const p of await source.list?.() ?? []) {
    if (!wanted(p) || !p.includes('/')) continue;
    const top = p.split('/')[0]!;
    if (top === 'assets' || (PROJECT_DIRS as readonly string[]).includes(top)) paths.add(p);
    else if (top === 'alts' && (source.project || source.restored)) alts.push(p);
  }
  const out: Gathered = { assets: new Map(), alts: new Map(), missing: [...new Set(referencedFiles(raw).filter((d) => !d.safe).map((d) => d.path))] };
  const taken = new Map<string, Uint8Array>();     // models/a.glb and assets/models/a.glb end up as one file
  for (const p of [...paths].sort()) {
    let bytes: Uint8Array;
    try { bytes = await source.readFile(p); } catch { out.missing.push(p); continue; }
    const there = taken.get(inAssets(p));
    if (there && !same(there, bytes)) { out.missing.push(p); continue; }
    taken.set(inAssets(p), bytes);
    out.assets.set(p, bytes);
  }
  const ctx = contextFile(raw);
  if (ctx) {
    out.assets.delete(ctx.path);
    if (!ctx.safe) out.missing.push(ctx.path);
    else try { out.context = { path: ctx.path, bytes: await source.readFile(ctx.path) }; } catch { out.missing.push(ctx.path); }
  }
  for (const p of alts) {
    try { out.alts.set(p, await source.readFile(p)); } catch { out.missing.push(p); }
  }
  if (source.archive || source.extra) out.extras = await archiveExtras(source, out);
  return out;
}

const PRIVATE_BESIDE: [RegExp, string][] = [[/^[^/]+\.(records|measure|garden)\.(ya?ml)$/i, 'private/$1.yaml'], [/^[^/]+\.(links|annotations|mesh)\.json$/i, 'private/$1.json'],
  [/^[^/]+\.(measure|capture|attachments|automations)\//i, 'private/$1/'], [/^[^/]+\.history\//i, 'history/'], [/^[^/]+\.alts\//i, 'alts/'], [/^register\.json$/i, 'private/register.json']];
/** Where a file beside a loose house belongs in a project folder; one that has no place of its own stays beside it. */
export function projectPath(path: string): string {
  for (const [from, to] of PRIVATE_BESIDE) if (from.test(path)) return path.replace(from, to);
  return path;
}

/** The archive may be the only copy there is: what the house does not name goes along too. */
async function archiveExtras(source: Source, found: Gathered): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>(), relink = relinker(found.assets.keys());
  const take = (path: string, bytes: Uint8Array) => {
    const to = projectPath(path);
    if (!safeRelativePath(path) || isCredentialPath(path) || HA_SYNC_FILE.test(path) || path.split('/').some((s) => s.startsWith('.')) || to.startsWith('out/')) return;
    out.set(to, to !== path && to.startsWith('alts/') ? relinkAlternative(bytes, found, relink) : bytes);
  };
  for (const p of await source.list?.() ?? []) {
    if (p === source.name || p === MANIFEST || found.assets.has(p) || found.alts.has(p) || p === found.context?.path) continue;
    await source.readFile(p).then((b) => take(p, b), () => found.missing.push(p));
  }
  for (const [p, b] of source.extra ?? []) take(p, b);
  return out;
}

/** A design kept beside a loose house names the house's files as that house did. */
function relinkAlternative(bytes: Uint8Array, found: Gathered, relink: (text: string) => string): Uint8Array {
  try {
    const a = parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), base = relink(a.base.text);
    const ops = (v: any): any => (typeof v === 'string' ? (found.assets.has(v) ? inAssets(v) : v) : Array.isArray(v) ? v.map(ops)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ops(x)])) : v);
    const next = { ...a, base: { ...a.base, revision: a.base.revision === revisionOf(a.base.text) ? revisionOf(base) : a.base.revision, text: base },
      ...(typeof a.text === 'string' ? { text: relink(a.text) } : {}), ...(a.ops ? { ops: ops(a.ops) } : {}), ...(a.look ? { look: ops(a.look) } : {}) };
    return new TextEncoder().encode(stringify(next, { lineWidth: 0 }));
  } catch { return bytes; }
}

/** The same rewrite the new house.yaml got, for the other versions of the house (unsaved edits, undo and redo). */
export function relinker(assets: Iterable<string>): (text: string) => string {
  const copied = new Set([...assets].map(inAssets));
  return (text) => relinkAssets(text, 'in', (p) => copied.has(inAssets(p))).text;
}

/** A name as a folder or file name can carry it. */
export const folderName = (name: string) => name.trim().replace(/\.hstudio$/i, '')
  .replace(/[/\\:*?"<>|\u0000-\u001f]/g, '-').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80);

/** Is there already something of that name? Such a folder is never written into. */
export async function exists(parent: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try { await parent.getDirectoryHandle(name); return true; } catch (e) {
    if ((e as Error).name === 'NotFoundError') return false;
    if ((e as Error).name === 'TypeMismatchError') return true;
    throw e;
  }
}

export class NameTaken extends Error {}
/** Writing failed half way. `left`: what this run made and could not remove again. */
export class WriteFailed extends Error {
  constructor(message: string, readonly left: string[]) { super(message); }
}

/** project.yaml, the files under assets/ and house.yaml (last), as the CLI's `project new` writes them. */
export function newProjectFiles(name: string, text: string, found: Gathered, from?: string): ProjectFile[] {
  const files = projectFiles({ name, houseText: text, assets: found.assets, ...(from ? { manifest: carried(name, from) } : {}) });
  files.splice(-1, 0, ...[...found.alts].map(([path, bytes]) => ({ path, bytes })), ...(found.context ? [found.context] : []));
  const there = new Set(files.map((f) => f.path.toLowerCase()));
  files.splice(-1, 0, ...[...found.extras ?? []].filter(([path]) => !there.has(path.toLowerCase())).map(([path, bytes]) => ({ path, bytes })));
  return files;
}
/** A project of its own (a new id) with the units, settings and first day of the one it came from. `from`: that one's project.yaml. */
function carried(name: string, from: string) {
  const fresh = newManifest(name);
  try {
    const { units, settings, created } = parseManifest(from).manifest;
    return { ...fresh, ...(units !== undefined ? { units } : {}), ...(settings !== undefined ? { settings } : {}), ...(created !== undefined ? { created } : {}) };
  } catch { return fresh; }
}

/** Make `folder` in `parent` and write the files in order. On a failure, only what this call created is removed. */
export async function writeNewProject(parent: FileSystemDirectoryHandle, folder: string, files: ProjectFile[]): Promise<FileSystemDirectoryHandle> {
  if (await exists(parent, folder)) throw new NameTaken(folder);
  const made: { in: FileSystemDirectoryHandle; name: string; path: string }[] = [];
  try {
    const root = await parent.getDirectoryHandle(folder, { create: true });
    made.push({ in: parent, name: folder, path: folder });
    const dirs = new Map([['', root]]);
    const dirAt = async (path: string) => {
      let dir = root, at = '';
      for (const name of path.split('/').filter(Boolean)) {
        at += (at ? '/' : '') + name;
        let next = dirs.get(at);
        if (!next) {
          next = await dir.getDirectoryHandle(name, { create: true });
          made.push({ in: dir, name, path: `${folder}/${at}` });
          dirs.set(at, next);
        }
        dir = next;
      }
      return dir;
    };
    await writeProjectFiles(files, {
      dir: async (path) => { await dirAt(path); },
      file: async (path, bytes) => {
        const cut = path.lastIndexOf('/'), dir = await dirAt(path.slice(0, cut + 1)), name = path.slice(cut + 1);
        const handle = await dir.getFileHandle(name, { create: true });
        made.push({ in: dir, name, path: `${folder}/${path}` });
        const out = await handle.createWritable();
        try {
          await out.write(bytes as BufferSource);
          await out.close();
        } catch (e) {
          await out.abort().catch(() => {});
          throw e;
        }
      },
    });
    return root;
  } catch (e) {
    const left: string[] = [];
    // newest first and never recursive: a folder someone else put something in stays
    for (const m of made.reverse()) await m.in.removeEntry(m.name).catch(() => left.push(m.path));
    throw new WriteFailed((e as Error).message, left);
  }
}
