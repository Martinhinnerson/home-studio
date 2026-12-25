// Where the open house's design alternatives are (#436): `alts/` in a project folder, `<house>.alts/` beside a loose
// house, the dev server's listing for an example, or the files an archive or restored copy holds. Read only.
import { parseAlt, type Alternative } from '../core/alternatives.ts';
import type { Source } from './files.ts';

const ALT_FILE = /^(alts|[^/]+\.alts)\/[^/]+\.ya?ml$/i;

export interface AltFile { path: string; read: () => Promise<string> }

/** The folder an opened house keeps them in; null when no folder is open. */
export function alternativesFolder(source: Source): { root: FileSystemDirectoryHandle; name: string } | null {
  const root = source.project?.root ?? source.dir;
  return root ? { root, name: source.project?.root ? 'alts' : `${source.name.replace(/\.ya?ml$/i, '')}.alts` } : null;
}

export async function alternativeFiles(source: Source): Promise<AltFile[]> {
  const text = async (path: string) => new TextDecoder().decode(await source.readFile(path));
  const folder = alternativesFolder(source);
  if (folder) {
    const { root, name } = folder;
    let dir: FileSystemDirectoryHandle;
    try { dir = await root.getDirectoryHandle(name); } catch { return []; }
    const out: AltFile[] = [];
    for await (const [file, h] of (dir as any).entries() as AsyncIterable<[string, any]>) {
      if (h.kind === 'file' && /\.ya?ml$/i.test(file)) out.push({ path: `${name}/${file}`, read: async () => (await h.getFile()).text() });
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : 1));
  }
  let paths: string[] = [];
  if (source.example && !source.restored) {
    const r = await fetch(`api/project-files?house=${encodeURIComponent(source.example)}&alts=1`).catch(() => null);
    paths = r?.ok ? await r.json().catch(() => []) : [];
  } else paths = await source.list?.().catch(() => []) ?? [];
  return paths.filter((p) => ALT_FILE.test(p)).sort().map((path) => ({ path, read: () => text(path) }));
}

/** The alternatives that can be read, and the files that cannot. */
export async function readAlternatives(source: Source): Promise<{ alts: Alternative[]; broken: string[] }> {
  const alts: Alternative[] = [], broken: string[] = [];
  for (const f of await alternativeFiles(source)) {
    try { alts.push(parseAlt(await f.read())); } catch { broken.push(f.path); }
  }
  return { alts, broken };
}
