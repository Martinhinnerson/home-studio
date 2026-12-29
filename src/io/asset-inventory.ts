// Asset inventory and bulk relink (N4, #307). Pure: bytes in, numbers out; the CLI and a later editor panel do the I/O.
// Builds on project-deps.ts (which strings of a house file name a file) and archive.ts (crc32).
import { HouseDocument, type Path } from '../core/document.ts';
import { crc32 } from './archive.ts';
import { ASSET_EXT, cleanPath, isCredentialPath, safeRelativePath } from './project-deps.ts';

export interface AssetRef { path: Path; at: string; value: string; file: string | null; lib: string | null }

const LIB_RE = /^lib(rary)?:(.+)$/i;
const NOT_FILE = /^(http|https|data|blob|file|ha):/i;

/** Every string of the house file that names a project file or a library model, with its exact YAML path. */
export function assetRefs(raw: unknown): AssetRef[] {
  const out: AssetRef[] = [];
  const walk = (v: unknown, path: Path) => {
    if (typeof v === 'string') {
      if (v.length > 400) return;
      const at = path.join('.');
      if (LIB_RE.test(v)) out.push({ path, at, value: v, file: null, lib: v.replace(/^library:/i, 'lib:') });
      else if (ASSET_EXT.test(v) && !NOT_FILE.test(v)) out.push({ path, at, value: v, file: cleanPath(v), lib: null });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if ((path.length || k !== 'models') && k !== 'provenance') walk(x, [...path, k]);   // models: is data only (#418); provenance source is free text
  };
  walk(raw, []);
  return out;
}

// ---- cheap facts from file headers ----------------------------------------------------------------------------

export interface ImageInfo { width: number; height: number }

/** Width and height from the header of a PNG, JPEG or WebP; undefined for anything else. */
export function imageSize(b: Uint8Array): ImageInfo | undefined {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 24 && dv.getUint32(0) === 0x89504e47) return { width: dv.getUint32(16), height: dv.getUint32(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let o = 2;
    while (o + 9 < b.length) {
      if (b[o] !== 0xff) { o++; continue; }
      const m = b[o + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: dv.getUint16(o + 5), width: dv.getUint16(o + 7) };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { o += 2; continue; }
      o += 2 + dv.getUint16(o + 2);
    }
    return undefined;
  }
  if (b.length >= 30 && dv.getUint32(0) === 0x52494646 && dv.getUint32(8) === 0x57454250) {   // RIFF....WEBP
    const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (kind === 'VP8X') return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    if (kind === 'VP8L') { const v = dv.getUint32(21, true); return { width: 1 + (v & 0x3fff), height: 1 + ((v >> 14) & 0x3fff) }; }
    if (kind === 'VP8 ') return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff };
  }
  return undefined;
}

/** GPU memory of a decoded RGBA texture with a full mip chain, in bytes. */
export function textureBytes(i: ImageInfo): number { return Math.round(i.width * i.height * 4 * (4 / 3)); }

export interface ModelStats { triangles: number; meshes: number; textures: number; textureBytes: number; licence?: string }

/** Triangles and texture memory of a .glb, from its JSON chunk and the image headers: no mesh is decoded. undefined when it is not a GLB. */
export function glbStats(b: Uint8Array): ModelStats | undefined {
  if (b.length < 20) return undefined;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return undefined;
  let o = 12, json: any, bin: Uint8Array | undefined;
  while (o + 8 <= b.length) {
    const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true);
    const body = b.subarray(o + 8, o + 8 + len);
    if (type === 0x4e4f534a) { try { json = JSON.parse(new TextDecoder().decode(body)); } catch { return undefined; } }
    else if (type === 0x004e4942 && !bin) bin = body;
    o += 8 + len;
  }
  if (!json) return undefined;
  const acc = (i: number) => json.accessors?.[i]?.count ?? 0;
  let triangles = 0;
  for (const m of json.meshes ?? []) for (const p of m.primitives ?? []) {
    const n = p.indices !== undefined ? acc(p.indices) : acc(p.attributes?.POSITION);
    const mode = p.mode ?? 4;
    triangles += mode === 4 ? Math.floor(n / 3) : mode === 5 || mode === 6 ? Math.max(0, n - 2) : 0;
  }
  let textures = 0, tex = 0;
  for (const im of json.images ?? []) {
    textures++;
    let bytes: Uint8Array | undefined;
    if (im.bufferView !== undefined && bin) {
      const bv = json.bufferViews?.[im.bufferView];
      if (bv) bytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    }
    const size = bytes && imageSize(bytes);
    if (size) tex += textureBytes(size);
  }
  return { triangles, meshes: (json.meshes ?? []).length, textures, textureBytes: tex, licence: json.asset?.extras?.license ?? json.asset?.extras?.licence ?? json.asset?.copyright };
}

// ---- inventory ---------------------------------------------------------------------------------------------

export interface LibraryEntry { id: string; model: string; name: string; licence: string; crc?: number; size?: number }

export interface AssetEntry {
  path: string;                         // project-relative, "/" separators
  usedAt: string[];                     // YAML paths that name it
  status: 'ok' | 'missing' | 'unsafe';
  bytes?: number;
  kind: 'model' | 'texture' | 'other';
  triangles?: number;
  textureBytes?: number;
  licence?: string;
  duplicateOf?: string[];               // other project files with identical content
  replacement?: { model: string; name: string; licence: string; why: 'identical' | 'same-name' };
}
export interface LibraryUse { model: string; usedAt: string[]; found: boolean; name?: string; licence?: string }
export interface Inventory {
  assets: AssetEntry[];
  library: LibraryUse[];
  unused: string[];                     // files in the project folders no key refers to
  totals: { files: number; missing: number; unsafe: number; bytes: number; triangles: number; textureBytes: number; duplicateBytes: number };
}

const kindOf = (p: string): AssetEntry['kind'] => /\.(glb|gltf)$/i.test(p) ? 'model' : /\.(png|jpe?g|webp|ktx2|hdr|exr)$/i.test(p) ? 'texture' : 'other';
const stem = (p: string) => p.split('/').pop()!.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** `files`: every file of the project folder (relative path -> bytes); a missing key means the file is not there. */
export function inventory(raw: unknown, files: ReadonlyMap<string, Uint8Array>, library: readonly LibraryEntry[] = [], projectFiles: readonly string[] = [...files.keys()]): Inventory {
  const refs = assetRefs(raw);
  const byPath = new Map<string, string[]>();
  const libUse = new Map<string, string[]>();
  for (const r of refs) {
    if (r.file !== null) byPath.set(r.file, [...(byPath.get(r.file) ?? []), r.at]);
    else if (r.lib) libUse.set(r.lib, [...(libUse.get(r.lib) ?? []), r.at]);
  }
  const sig = new Map<string, string[]>();
  for (const [p, b] of files) sig.set(`${b.length}:${crc32(b)}`, [...(sig.get(`${b.length}:${crc32(b)}`) ?? []), p]);

  const assets: AssetEntry[] = [];
  for (const [path, usedAt] of [...byPath].sort(([a], [b]) => a.localeCompare(b))) {
    const kind = usedAt.every((a) => /\.underlay\.image$|^views\.\d+\.photo$/.test(a)) ? 'other' : kindOf(path);   // a traced plan image (#224) or a view's photo (#934) is not a texture
    const safe = safeRelativePath(path) && !isCredentialPath(path);
    const b = safe ? files.get(path) : undefined;
    const e: AssetEntry = { path, usedAt, kind, status: !safe ? 'unsafe' : b ? 'ok' : 'missing' };
    if (b) {
      e.bytes = b.length;
      if (kind === 'model') { const s = glbStats(b); if (s) { e.triangles = s.triangles; e.textureBytes = s.textureBytes; if (s.licence) e.licence = s.licence; } }
      else if (kind === 'texture') { const s = imageSize(b); if (s) e.textureBytes = textureBytes(s); }
      const same = (sig.get(`${b.length}:${crc32(b)}`) ?? []).filter((p) => p !== path);
      if (same.length) e.duplicateOf = same;
      if (kind === 'model') {
        const c = crc32(b);
        const hit = library.find((l) => l.crc === c && l.size === b.length);
        const near = hit ?? library.find((l) => l.id === stem(path));
        if (near) e.replacement = { model: near.model, name: near.name, licence: near.licence, why: hit ? 'identical' : 'same-name' };
      }
    }
    assets.push(e);
  }
  const libraryUse: LibraryUse[] = [...libUse].map(([model, usedAt]) => {
    const l = library.find((x) => x.model === model);
    return { model, usedAt, found: !!l, ...(l ? { name: l.name, licence: l.licence } : {}) };
  }).sort((a, b) => a.model.localeCompare(b.model));
  const used = new Set(byPath.keys());
  const unused = projectFiles.filter((p) => /^(models|textures)\//.test(p) && ASSET_EXT.test(p) && !used.has(p)).sort();
  const dupBytes = new Set<string>();
  let duplicateBytes = 0;
  for (const [, ps] of sig) if (ps.length > 1) { const size = files.get(ps[0])!.length; duplicateBytes += size * (ps.length - 1); ps.forEach((p) => dupBytes.add(p)); }
  const sum = (f: (a: AssetEntry) => number | undefined) => assets.reduce((n, a) => n + (f(a) ?? 0), 0);
  return {
    assets, library: libraryUse, unused,
    totals: { files: assets.length, missing: assets.filter((a) => a.status === 'missing').length, unsafe: assets.filter((a) => a.status === 'unsafe').length,
      bytes: sum((a) => a.bytes), triangles: sum((a) => a.triangles), textureBytes: sum((a) => a.textureBytes), duplicateBytes },
  };
}

// ---- bulk relink -------------------------------------------------------------------------------------------

export interface RelinkChange { at: string; path: Path; from: string; to: string }
export interface RelinkPlan { changes: RelinkChange[]; warnings: string[] }

/** What `relink from -> to` would change. `from` matches a whole reference; end it with "/" to move a folder's references. Nothing is written. */
export function planRelink(raw: unknown, from: string, to: string, exists?: (p: string) => boolean): RelinkPlan {
  const warnings: string[] = [];
  const isLib = LIB_RE.test(to);
  if (!from || !to) throw new Error('relink needs a --from and a --to');
  if (from === to) throw new Error('--from and --to are the same');
  if (!isLib && (NOT_FILE.test(to) || !safeRelativePath(cleanPath(to)) || isCredentialPath(to))) throw new Error(`'${to}' is not a safe project-relative path (no absolute paths, "..", or credential names)`);
  const folder = from.endsWith('/');
  const f = LIB_RE.test(from) ? from : folder ? from : cleanPath(from);
  const changes: RelinkChange[] = [];
  for (const r of assetRefs(raw)) {
    const cur = r.lib ?? r.file!;
    const target = folder ? (cur.startsWith(f) ? to.replace(/\/?$/, '/') + cur.slice(f.length) : undefined) : cur === f ? (isLib ? to : cleanPath(to)) : undefined;
    if (target !== undefined && target !== r.value) changes.push({ at: r.at, path: r.path, from: r.value, to: target });
  }
  if (!changes.length) warnings.push(`nothing refers to '${from}'`);
  if (exists) for (const t of new Set(changes.map((c) => c.to))) if (!LIB_RE.test(t) && !exists(t)) warnings.push(`'${t}' does not exist yet`);
  return { changes, warnings };
}

/** Applies the plan to the house text through HouseDocument, so comments and layout stay. All or nothing: on any error the original text is returned in `error`. */
export function applyRelink(text: string, plan: RelinkPlan): { text: string; error?: string } {
  try {
    const doc = HouseDocument.parse(text);
    for (const c of plan.changes) {
      if (doc.get(c.path) !== c.from) throw new Error(`${c.at} no longer reads '${c.from}'`);
      doc.set(c.path, c.to);
    }
    return { text: doc.toString() };
  } catch (e) {
    return { text, error: e instanceof Error ? e.message : String(e) };
  }
}
