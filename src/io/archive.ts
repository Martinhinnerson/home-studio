// The .hstudio project archive (N1, #304): a ZIP (stored/deflate, no ZIP64, no encryption) holding a project folder
// and a manifest "hstudio.json" first. Dependency-free: deflate through CompressionStream (Bun, Chrome, Safari 16.4+).
//
//   hstudio.json  {"format":"hstudio","version":1,"house":"house.yaml","files":[{"path","size"}...]}
//                 what was left out on purpose (#819) adds "left_out": ["position", ...], kinds only (archive-share.ts)
//                 a project folder adds "project":"project.yaml", and "private"/"history": true when packed (#398 §7)
//   house.yaml    the house file, bytes as written (comments kept)
//   models/ textures/ palettes/ references/ views/ ...   any other files of the folder, relative paths
//
// Reading never trusts the file: every entry is checked and nothing is returned unless all checks pass, so a caller
// can replace its draft only after `unpackArchive` resolved.

import { isCredentialPath, safeRelativePath } from './project-deps.ts';

export const ARCHIVE_FORMAT = 'hstudio';
export const ARCHIVE_VERSION = 1;
export const MANIFEST = 'hstudio.json';
export const ARCHIVE_EXT = '.hstudio';

export interface ArchiveLimits { maxEntries: number; maxFileBytes: number; maxTotalBytes: number; maxRatio: number }
export const DEFAULT_LIMITS: ArchiveLimits = { maxEntries: 5000, maxFileBytes: 256 << 20, maxTotalBytes: 1 << 30, maxRatio: 1000 };

export interface Manifest {
  format: typeof ARCHIVE_FORMAT;
  version: number;
  house: string;
  /** A project folder archive (#398): its project.yaml. Absent for a loose house. */
  project?: string;
  /** Whether private/ (or a loose house's private sidecars) and history/ were packed (--private, --history). */
  private?: boolean;
  history?: boolean;
  /** What was left out when it was made (#819): kinds of thing (LEFT_KINDS, archive-share.ts), never what or how many. Older readers
   *  ignore it, and an older archive has none. */
  left_out?: string[];
  files: { path: string; size: number }[];
}

export class ArchiveError extends Error {
  constructor(message: string) { super(message); this.name = 'ArchiveError'; }
}

const te = new TextEncoder(), td = new TextDecoder('utf-8', { fatal: true });

// --- CRC-32 ---------------------------------------------------------------------------------------
let table: Uint32Array | undefined;
export function crc32(data: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// --- deflate --------------------------------------------------------------------------------------
async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Inflates, stopping as soon as more than `max` bytes come out. */
async function inflate(data: Uint8Array, max: number, name: string): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > max) { await reader.cancel(); throw new ArchiveError(`${name}: expands past its declared size`); }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    throw new ArchiveError(`${name}: damaged compressed data`);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// --- writing --------------------------------------------------------------------------------------
export interface PackInput { house: string; files: Map<string, Uint8Array>; project?: string; private?: boolean; history?: boolean; leftOut?: readonly string[] }

/** Builds the archive. `files` holds the project (paths relative to the folder, including `house`). Credentials are dropped. */
export async function packArchive(input: PackInput): Promise<{ bytes: Uint8Array; manifest: Manifest; skipped: string[] }> {
  if (!safeRelativePath(input.house) || !input.files.has(input.house)) throw new ArchiveError(`house file ${input.house} is not in the project`);
  const skipped: string[] = [];
  const paths: string[] = [];
  for (const p of [...input.files.keys()].sort()) {
    if (p === MANIFEST) continue;
    if (!safeRelativePath(p)) throw new ArchiveError(`${p}: not a path inside the project folder`);
    if (isCredentialPath(p)) { skipped.push(p); continue; }
    paths.push(p);
  }
  if (input.project !== undefined && !input.files.has(input.project)) throw new ArchiveError(`${input.project} is not in the project`);
  const manifest: Manifest = {
    format: ARCHIVE_FORMAT, version: ARCHIVE_VERSION, house: input.house,
    ...(input.project !== undefined ? { project: input.project } : {}),
    ...(input.private ? { private: true } : {}), ...(input.history ? { history: true } : {}),
    ...(input.leftOut?.length ? { left_out: [...input.leftOut] } : {}),
    files: paths.map((p) => ({ path: p, size: input.files.get(p)!.length })) };
  const entries: [string, Uint8Array][] = [[MANIFEST, te.encode(JSON.stringify(manifest, null, 2) + '\n')], ...paths.map((p) => [p, input.files.get(p)!] as [string, Uint8Array])];
  return { bytes: await zipEntries(entries), manifest, skipped };
}

/** The zip container only (no checks): exported for tests that need hand-made archives. */
export async function zipEntries(entries: [string, Uint8Array][]): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = te.encode(name);
    let packed = data.length ? await deflate(data) : data;
    let method = 8;
    if (packed.length >= data.length) { packed = data; method = 0; }
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, method, true);
    local.setUint16(10, 0, true); local.setUint16(12, 0x21, true);          // 1980-01-01, so the same input gives the same bytes
    local.setUint32(14, crc, true); local.setUint32(18, packed.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true); cd.setUint16(10, method, true);
    cd.setUint16(12, 0, true); cd.setUint16(14, 0x21, true); cd.setUint32(16, crc, true);
    cd.setUint32(20, packed.length, true); cd.setUint32(24, data.length, true); cd.setUint16(28, nameBytes.length, true);
    cd.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, packed);
    central.push(new Uint8Array(cd.buffer), nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const bytes = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of all) { bytes.set(c, o); o += c.length; }
  return bytes;
}

// --- reading --------------------------------------------------------------------------------------
export interface Unpacked { manifest: Manifest; files: Map<string, Uint8Array> }

interface Ent { name: string; method: number; crc: number; csize: number; size: number; off: number }

/** Every entry of a zip, checked against the limits before anything is unpacked. `foreign`: a zip another program wrote
 *  (entry names need not be UTF-8, and one that looks like a credential is no reason to refuse it: nobody reads it). */
function zipDirectory(bytes: Uint8Array, L: ArchiveLimits, what: string, foreign = false): { ents: Ent[]; cdOff: number } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new ArchiveError(`not a ${what} (no zip directory)`);
  const count = dv.getUint16(eocd + 10, true), cdSize = dv.getUint32(eocd + 12, true), cdOff = dv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) throw new ArchiveError('ZIP64 archives are not supported');
  if (dv.getUint16(eocd + 4, true) !== 0) throw new ArchiveError('split archives are not supported');
  if (count > L.maxEntries) throw new ArchiveError(`too many entries (${count}, limit ${L.maxEntries})`);
  if (cdOff + cdSize > eocd) throw new ArchiveError('damaged zip directory');

  const ents: Ent[] = [];
  let p = cdOff, total = 0;
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    if (p + 46 > eocd || dv.getUint32(p, true) !== 0x02014b50) throw new ArchiveError('damaged zip directory');
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    if (p + 46 + nlen > eocd) throw new ArchiveError('damaged zip directory');
    let name: string;
    try { name = td.decode(bytes.subarray(p + 46, p + 46 + nlen)); } catch {
      if (!foreign) throw new ArchiveError('an entry name is not valid UTF-8');
      name = new TextDecoder('latin1').decode(bytes.subarray(p + 46, p + 46 + nlen));
    }
    const e: Ent = { name, method, crc: dv.getUint32(p + 16, true), csize: dv.getUint32(p + 20, true), size: dv.getUint32(p + 24, true), off: dv.getUint32(p + 42, true) };
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;                                       // folder entries carry nothing
    if (flags & 1) throw new ArchiveError(`${name}: encrypted entries are not supported`);
    if (method !== 0 && method !== 8) throw new ArchiveError(`${name}: unsupported compression (${method})`);
    if (!safeRelativePath(name)) throw new ArchiveError(`unsafe path in archive: ${JSON.stringify(name)}`);
    if (!foreign && isCredentialPath(name)) throw new ArchiveError(`${name}: archives never carry credentials`);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new ArchiveError(`${name}: listed twice`);
    seen.add(key);
    if (e.size > L.maxFileBytes) throw new ArchiveError(`${name}: ${e.size} bytes is over the ${L.maxFileBytes} byte limit`);
    if (e.csize > 0 && e.size / e.csize > L.maxRatio) throw new ArchiveError(`${name}: suspicious compression ratio`);
    total += e.size;
    if (total > L.maxTotalBytes) throw new ArchiveError(`archive expands past ${L.maxTotalBytes} bytes`);
    if (e.off + 30 > cdOff) throw new ArchiveError(`${name}: damaged entry offset`);
    ents.push(e);
  }
  return { ents, cdOff };
}

/** One entry's bytes, its size and checksum compared with the directory. */
async function unpackEntry(bytes: Uint8Array, e: Ent, cdOff: number): Promise<Uint8Array> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(e.off, true) !== 0x04034b50) throw new ArchiveError(`${e.name}: damaged entry`);
  const start = e.off + 30 + dv.getUint16(e.off + 26, true) + dv.getUint16(e.off + 28, true);
  if (start + e.csize > cdOff) throw new ArchiveError(`${e.name}: damaged entry`);
  const raw = bytes.subarray(start, start + e.csize);
  const data = e.method === 0 ? raw.slice() : await inflate(raw, e.size, e.name);
  if (data.length !== e.size) throw new ArchiveError(`${e.name}: size does not match its directory entry`);
  if (crc32(data) !== e.crc) throw new ArchiveError(`${e.name}: checksum mismatch`);
  return data;
}

/** One file out of a zip another program wrote (#504): the first entry `pick` chooses from the names, or null. The whole
 *  directory is checked (size, count, ratio, paths); the other entries are never unpacked. */
export async function unpackOne(bytes: Uint8Array, pick: (names: string[]) => string | undefined, limits: ArchiveLimits, maxBytes: number): Promise<Uint8Array | null> {
  const { ents, cdOff } = zipDirectory(bytes, limits, 'zip file', true);
  const name = pick(ents.map((e) => e.name)), e = ents.find((x) => x.name === name);
  if (!e) return null;
  if (e.size > maxBytes) throw new ArchiveError(`${e.name}: ${e.size} bytes is over the ${maxBytes} byte limit`);
  return unpackEntry(bytes, e, cdOff);
}

/** Reads and fully validates an archive. Throws ArchiveError before returning anything when a check fails. */
export async function unpackArchive(bytes: Uint8Array, limits: Partial<ArchiveLimits> = {}): Promise<Unpacked> {
  const L = { ...DEFAULT_LIMITS, ...limits };
  const { ents, cdOff } = zipDirectory(bytes, L, '.hstudio archive');
  const files = new Map<string, Uint8Array>();
  let actual = 0;
  for (const e of ents) {
    const data = await unpackEntry(bytes, e, cdOff);
    actual += data.length;
    if (actual > L.maxTotalBytes) throw new ArchiveError(`archive expands past ${L.maxTotalBytes} bytes`);
    files.set(e.name, data);
  }

  const mf = files.get(MANIFEST);
  if (!mf) throw new ArchiveError(`missing ${MANIFEST}: not a .hstudio archive`);
  let manifest: Manifest;
  try { manifest = JSON.parse(td.decode(mf)); } catch { throw new ArchiveError(`${MANIFEST} is not valid JSON`); }
  if (manifest?.format !== ARCHIVE_FORMAT) throw new ArchiveError(`${MANIFEST}: not a ${ARCHIVE_FORMAT} archive`);
  if (!Number.isInteger(manifest.version) || manifest.version < 1) throw new ArchiveError(`${MANIFEST}: bad version`);
  if (manifest.version > ARCHIVE_VERSION) throw new ArchiveError(`archive version ${manifest.version} is newer than this editor reads (${ARCHIVE_VERSION}): update home-studio`);
  if (typeof manifest.house !== 'string' || !files.has(manifest.house)) throw new ArchiveError(`missing required entry: the house file ${JSON.stringify(manifest.house)}`);
  if (manifest.project !== undefined && (typeof manifest.project !== 'string' || !files.has(manifest.project))) throw new ArchiveError(`missing required entry: the project file ${JSON.stringify(manifest.project)}`);
  if (!Array.isArray(manifest.files)) throw new ArchiveError(`${MANIFEST}: no file list`);
  for (const f of manifest.files) if (!files.has(f?.path)) throw new ArchiveError(`missing required entry: ${f?.path}`);
  return { manifest, files };
}

/** A reader (the editor's ReadFile) over unpacked files. */
export function memoryReader(files: Map<string, Uint8Array>): (path: string) => Promise<Uint8Array> {
  return async (path) => {
    const key = path.split('/').filter((s) => s && s !== '.').join('/');
    const f = files.get(key);
    if (!f) throw new Error(`Missing model ${path}: not in the archive`);
    return f;
  };
}
