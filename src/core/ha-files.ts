// The files of a house (pictures, models, a heights file) here and in Home Assistant (#813): pure, no file, no network.
// A list is path → fingerprint and size. The path is the one the house uses and only a label over there. What Home
// Assistant answers is not trusted: a list is cleaned before anything looks at it.
import { ASSET_EXT, dependencyPaths, contextFile, isCredentialPath, isPrivateName, safeRelativePath } from '../io/project-deps.ts';

export interface FileEntry { sha256: string; size: number }
export type FileList = Record<string, FileEntry>;
export interface FileLimits { file: number; total: number; count: number }
/** What Home Assistant takes at most, and what is ever asked of it. */
export const FILE_LIMITS: FileLimits = { file: 60 * 1024 * 1024, total: 300 * 1024 * 1024, count: 300 };
export const SHA256 = /^[0-9a-f]{64}$/;

const size = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
/** A path a list may hold: inside the house's folder, a picture, model or data file, nothing hidden or private. */
export const listedPath = (p: string): boolean => safeRelativePath(p) && ASSET_EXT.test(p) && !p.split('/').some((s) => s.startsWith('.')) && !isCredentialPath(p) && !isPrivateName(p);

/** Only the entries that are as they should be. */
export function cleanFileList(v: unknown): FileList {
  const out: FileList = Object.create(null);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...out };
  for (const [path, e] of Object.entries(v as Record<string, any>)) {
    if (listedPath(path) && path !== '__proto__' && typeof e?.sha256 === 'string' && SHA256.test(e.sha256) && size(e.size) && e.size <= FILE_LIMITS.file) out[path] = { sha256: e.sha256, size: e.size };
  }
  return { ...out };
}
/** Home Assistant's own limits, never more than ours. */
export function cleanLimits(v: any): FileLimits {
  const least = (k: keyof FileLimits) => (size(v?.[k]) ? Math.min(v[k], FILE_LIMITS[k]) : FILE_LIMITS[k]);
  return { file: least('file'), total: least('total'), count: least('count') };
}

/** The files a house names that may travel. The neighbours' file goes its own way (studio/context). */
export function houseFileNames(raw: unknown): string[] {
  const context = contextFile(raw)?.path;
  return dependencyPaths(raw).filter((p) => p !== context && listedPath(p));
}

/** What is here at a path: its fingerprint, nothing, or something that may not be sent (a link out, a private file). */
export type Here = FileEntry | 'missing' | 'not-allowed';
export type FileState =
  | 'same'
  | 'not-there'      // here, not in Home Assistant
  | 'not-here'       // in Home Assistant, not here
  | 'differs'
  | 'missing'        // the house names it and nobody has it
  | 'too-large'      // over a limit, so it is neither sent nor fetched
  | 'not-allowed';   // outside the folder, through a link, or private: never sent, never written
export interface HouseFile {
  path: string; state: FileState;
  /** bytes; null: not there */
  here: number | null; there: number | null;
  /** differs: which side changed it since the last sync; null: not known */
  side?: 'here' | 'there' | 'both' | null;
}

export function compareFiles(names: readonly string[], here: Record<string, Here>, there: FileList, base: FileList | undefined, limits: FileLimits): HouseFile[] {
  const sorted = [...new Set(names)].sort();
  // over the total or the number, the largest stay behind, so that most of the house arrives
  // the same contents under two names are kept once over there, and count once in the total
  const over = new Set<string>(), held = new Set<string>();
  let total = 0, count = 0;
  const sized = sorted.flatMap((p) => { const e = here[p]; const x = typeof e === 'object' ? e : there[p]; return x ? [{ p, ...x }] : []; });
  for (const { p, size, sha256 } of sized.sort((a, b) => a.size - b.size || (a.p < b.p ? -1 : 1))) {
    const more = held.has(sha256) ? 0 : size;
    if (size > limits.file || total + more > limits.total || count + 1 > limits.count) { over.add(p); continue; }
    total += more; count++; held.add(sha256);
  }
  return sorted.map((path): HouseFile => {
    const h = here[path] ?? 'missing', t = there[path], out = (state: FileState, side?: HouseFile['side']): HouseFile =>
      ({ path, state, here: typeof h === 'object' ? h.size : null, there: t?.size ?? null, ...(side === undefined ? {} : { side }) });
    if (h === 'not-allowed') return out('not-allowed');
    if (h === 'missing') return out(!t ? 'missing' : over.has(path) ? 'too-large' : 'not-here');
    if (t?.sha256 === h.sha256) return out('same');
    if (over.has(path)) return out('too-large');
    if (!t) return out('not-there');
    const b = base?.[path]?.sha256;
    return out('differs', b === undefined ? null : b === t.sha256 ? 'here' : b === h.sha256 ? 'there' : 'both');
  });
}

/** How many of each, for a status. `supported` false: this Home Assistant needs a newer Home Studio integration. */
export interface FileCounts {
  supported: boolean; total: number; same: number;
  notThere: number; notHere: number;
  /** different: changed here, changed there, or on both sides (also when it is not known) */
  changedHere: number; changedThere: number; ask: number;
  missing: number; tooLarge: number; notAllowed: number;
}
export function countFiles(files: readonly HouseFile[], supported: boolean): FileCounts {
  const n = (f: (x: HouseFile) => boolean) => files.filter(f).length, is = (s: FileState) => n((x) => x.state === s);
  const side = (...s: unknown[]) => n((x) => x.state === 'differs' && s.includes(x.side));
  return { supported, total: files.length, same: is('same'), notThere: is('not-there'), notHere: is('not-here'), changedHere: side('here'), changedThere: side('there'), ask: side('both', null),
    missing: is('missing'), tooLarge: is('too-large'), notAllowed: is('not-allowed') };
}

/** Which sides have something the other lacks, the house text and its files taken together. With the same text, a file that
 *  only one side has counts for that side; with different texts such a file follows its text, and only files that differ count. */
export function sides(text: { same: boolean; here: boolean; there: boolean }, c: FileCounts | undefined): { here: boolean; there: boolean } {
  const t = text.same ? { here: false, there: false } : { here: text.here, there: text.there };
  if (!c?.supported) return t;
  return { here: t.here || c.changedHere + c.ask + (text.same ? c.notThere : 0) > 0, there: t.there || c.changedThere + c.ask + (text.same ? c.notHere : 0) > 0 };
}

/** "1.2 MB": sizes in plain words, with the decimal sign of the language. */
export function sizeWords(bytes: number, comma = false): string {
  const say = (n: number, unit: string) => `${n < 10 && unit !== 'kB' ? n.toFixed(1) : Math.round(n)} ${unit}`;
  const s = bytes < 1000 ? `${bytes} B` : bytes < 999_500 ? say(bytes / 1000, 'kB') : say(bytes / 1e6, 'MB');
  return comma ? s.replace('.', ',') : s;
}
/** The name a file has among the things that both sides changed (`--mine file:references/plan.png`). */
export const fileKey = (path: string): string => `file:${path}`;
