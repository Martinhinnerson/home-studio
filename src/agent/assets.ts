// The house's own files for a chat conversation (#273). The draft names models and textures beside the house file, so
// without them `health` calls them missing and a 3D preview fails. They are copied (never linked), read-only, into the
// conversation's house folder: only files the draft names, only from inside the served house's folder (a link that
// leads out is refused), only asset types, within size and count limits.
import { chmod, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { parse } from 'yaml';
import { isCredentialPath, referencedFiles, safeRelativePath } from '../io/project-deps.ts';

export const ASSET_LIMITS = { files: 300, file: 32 << 20, total: 128 << 20 };
// no .json, .csv or .yaml: the agent's tools can read those, and no preview needs them
const TYPES = /\.(glb|gltf|bin|png|jpe?g|webp|svg|ktx2|hdr|exr|pdf)$/i;
const allowed = (p: string) => safeRelativePath(p) && TYPES.test(p) && !isCredentialPath(p) && !p.split('/').some((s) => s.startsWith('.'));

/** What is in the conversation's folder now: path -> source file, size and time. */
export type Copied = Map<string, string>;

/** Makes `target` hold the files `draft` names, as they are under `source`. Returns what the agent should be told. */
export async function syncAssets(draft: string, source: string | undefined, target: string, copied: Copied, limits = ASSET_LIMITS): Promise<string[]> {
  let paths: string[] = [];
  try { paths = [...new Set(referencedFiles(parse(draft)).map((d) => d.path))].filter((p) => TYPES.test(p)).sort(); }
  catch { /* a draft that does not parse: the agent's tools say why */ }
  const root = source ? await realpath(source).catch(() => undefined) : undefined;
  const left: string[] = [], wanted = new Set<string>();
  let total = 0;
  for (const p of root ? paths : []) {
    if (!allowed(p)) { left.push(`${p} (not a file inside the house folder)`); continue; }
    const real = await realpath(join(root!, p)).catch(() => null);
    if (!real) continue;                       // the person does not have it either: health reports it
    const rel = relative(root!, real).split(sep).join('/');
    if (!allowed(rel)) { left.push(`${p} (a link leading out of the house folder or to another kind of file)`); continue; }
    try {
      const s = await stat(real);
      if (!s.isFile()) continue;
      if (wanted.size >= limits.files || s.size > limits.file || total + s.size > limits.total) { left.push(`${p} (too large to copy)`); continue; }
      const key = `${real}\n${s.size}\n${s.mtimeMs}`, to = join(target, p);
      if (copied.get(p) !== key) {
        const bytes = await readFile(real);
        if (bytes.length > limits.file) { left.push(`${p} (too large to copy)`); continue; }
        await mkdir(dirname(to), { recursive: true, mode: 0o700 });
        await rm(to, { force: true });
        await writeFile(to, bytes, { mode: 0o600, flag: 'wx' });
        await chmod(to, 0o400);
        copied.set(p, key);
      }
      total += s.size;
      wanted.add(p);
    } catch { left.push(`${p} (could not be copied)`); }
  }
  for (const p of [...copied.keys()]) if (!wanted.has(p)) { await rm(join(target, p), { force: true }); copied.delete(p); }
  if (!root) return paths.length ? ['the house names model or texture files that are not in your copy: health and preview may report them missing although the person has them'] : [];
  return left.length ? [`not in your copy, though the person may have them: ${left.slice(0, 5).join(', ')}${left.length > 5 ? ` and ${left.length - 5} more` : ''}`] : [];
}
