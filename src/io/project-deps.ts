// Which files a house file points at: pure, no I/O. Shared by the .hstudio archive (N1, #304) and later
// the dependency diagnostics (N4, #307). Paths are relative to the house file, with "/" separators.

export const ASSET_EXT = /\.(glb|gltf|bin|png|jpe?g|webp|svg|ktx2|hdr|exr|pdf|json|csv)$/i;
/** Folders of a project that belong in an archive even when no YAML key names their files. */
export const PROJECT_DIRS = ['palettes', 'references', 'views', 'textures', 'models'] as const;

export interface Dependency {
  path: string;      // cleaned relative path ("models/chair.glb")
  at: string;        // where in the YAML ("floors.0.items.2.model")
  safe: boolean;     // false: absolute, outside the folder, private (#398) or otherwise not allowed in an archive
}

/** A relative path that stays inside the project folder: no "..", no absolute or drive paths, no backslashes. */
export function safeRelativePath(p: string): boolean {
  if (!p || p.length > 240 || p.startsWith('/') || p.includes('\\') || /^[a-z]:/i.test(p)) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(p)) return false;
  return p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

/** Files that must never travel in a shared archive: credentials, keys, VCS and dependency folders. */
export function isCredentialPath(p: string): boolean {
  const parts = p.split('/');
  if (parts.some((s) => s === '.git' || s === 'node_modules' || s === '.ssh')) return true;
  const name = parts[parts.length - 1].toLowerCase();
  if (name.startsWith('.env') || name === '.netrc' || name === '.npmrc') return true;
  if (/\.(pem|key|p12|pfx|keystore)$/.test(name) || /^id_(rsa|dsa|ecdsa|ed25519)/.test(name)) return true;
  return /(^|[-_.])(token|tokens|secret|secrets|credential|credentials|password|passwords)([-_.]|$)/.test(name);
}

// Private files of a project (#398): a folder's private/ and history/, and loose sidecars of any house beside it.
// register.json: the wishes and notes people wrote about the house (the card's register, #396).
export const PRIVATE_FILE = /(\.(records\.ya?ml|measure\.ya?ml|links\.json|annotations\.json|placement\.json|mesh\.json|garden\.ya?ml(\.\d+\.tmp)?)|\.ha-draft\.(json|base\.txt)(\.\d+\.tmp)?|^register\.json)$/;
export const PRIVATE_DIR = /\.(measure|capture|attachments|history|automations)$/;
/** What `ha draft` keeps about the last sync with Home Assistant (#288, #811), also half-written: in no archive, whatever is asked for. */
export const HA_SYNC_FILE = /(^|[/.])ha-draft\.(json|base\.txt)(\.\d+\.tmp)?$/i;
/** Lexical, case-insensitive: a relative path names a private file. src/io/project.ts isPrivatePath also follows links. */
export function isPrivateName(p: string): boolean {
  const segs = p.toLowerCase().split('/');
  if (segs[0] === 'private' || segs[0] === 'history') return true;
  return segs.some((s, i) => (i < segs.length - 1 ? PRIVATE_DIR.test(s) : PRIVATE_FILE.test(s)));
}

/** Collapses "./" and "a//b"; leaves ".." in place so safeRelativePath can refuse it. */
export function cleanPath(p: string): string {
  return p.split('/').filter((s) => s !== '' && s !== '.').join('/');
}

/** Where a saved view, or an operation that makes one, stands in a file. */
const OF_VIEW = /^(views|ops)\.\d+$/;
/** Every string in the document that names a file next to the house file. Library and URL references are not files of the project.
 *  Not a saved view's photo (#934): it stays with the person's own copy, and what keeps that one asks viewPhotoFiles. */
export function referencedFiles(raw: unknown): Dependency[] {
  const out: Dependency[] = [];
  const seen = new Set<string>();
  const walk = (v: unknown, at: string) => {
    if (typeof v === 'string') {
      if (!ASSET_EXT.test(v) || /^(lib|library|http|https|data|blob|file|ha):/i.test(v) || v.length > 400) return;
      const path = cleanPath(v);
      if (seen.has(path + '\0' + at)) return;
      seen.add(path + '\0' + at);
      out.push({ path, at, safe: safeRelativePath(path) && !isCredentialPath(path) && !isPrivateName(path) });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, at ? `${at}.${i}` : String(i)));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if ((at || k !== 'models') && k !== 'provenance' && !(k === 'photo' && OF_VIEW.test(at))) walk(x, at ? `${at}.${k}` : k);   // models: is data only (#418); provenance source is free text
  };
  walk(raw, '');
  return out;
}

/** The distinct, safe paths of `referencedFiles`. */
export function dependencyPaths(raw: unknown): string[] {
  return [...new Set(referencedFiles(raw).filter((d) => d.safe).map((d) => d.path))].sort();
}

/** The file `site.context` names (the neighbouring buildings, #406; #740): a cleaned path next to the house. `safe` is
 *  false for one outside the folder, a credential or private file, which no archive or project copy takes. Not in
 *  `dependencyPaths` (a .geojson is no asset): archives leave it out unless --location. */
export function contextFile(raw: unknown): { path: string; safe: boolean } | undefined {
  const site = raw && typeof raw === 'object' ? (raw as { site?: unknown }).site : undefined;
  const c = site && typeof site === 'object' ? (site as { context?: unknown }).context : undefined;
  if (typeof c !== 'string' || !c.trim()) return undefined;
  const path = cleanPath(c.trim());
  return { path, safe: safeRelativePath(path) && !isCredentialPath(path) && !isPrivateName(path) };
}
