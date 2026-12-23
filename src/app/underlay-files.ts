// Where an underlay's image lives (#224): next to the house file when the source can write there,
// otherwise in this page's memory with a clear instruction. Never inside the YAML.
import { imageSize } from '../io/asset-inventory.ts';
import { safeRelativePath } from '../io/project-deps.ts';
import type { Source } from './files.ts';
import { t } from './i18n.ts';

export type ImageKind = 'png' | 'jpg' | 'webp';

/** The kind of a PNG, JPEG or WebP by its bytes; null for anything else (a PDF, a renamed file). */
export function imageKind(b: Uint8Array): ImageKind | null {
  if (!imageSize(b)) return null;
  return b[0] === 0x89 ? 'png' : b[0] === 0xff ? 'jpg' : 'webp';
}

/** `base`: "assets/" in a project folder, where the house's files live (#398). */
export function underlayName(fileName: string, kind: ImageKind, n = 1, base = ''): string {
  const stem = fileName.replace(/\.[^.]*$/, '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  // a name that reads as a credential would be left out of project archives
  const name = stem && !/(^|-)(token|tokens|secret|secrets|credential|credentials|password|passwords)(-|$)/.test(stem) ? stem : 'plan';
  return `${base}references/${name}${n > 1 ? `-${n}` : ''}.${kind}`;
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

export interface Stored { path: string; written: boolean; why?: string }

/** Puts the picked image beside the house under references/ (assets/references/ in a project). Never overwrites a different file. */
export async function storeImage(source: Source, fileName: string, bytes: Uint8Array): Promise<Stored> {
  const kind = imageKind(bytes);
  if (!kind) throw new Error(t('Choose a PNG, JPEG or WebP image. PDF pages are not supported yet: export the page as an image.'));
  let path = '', existing = false;
  for (let n = 1; ; n++) {
    path = underlayName(fileName, kind, n, source.project ? 'assets/' : '');
    let at: Uint8Array | null = null;
    try { at = await source.readFile(path); } catch { /* free */ }
    if (!at) break;
    if (same(at, bytes)) { existing = true; break; }
    if (n > 99) throw new Error(t('too many images of that name in references/'));
  }
  if (!safeRelativePath(path)) throw new Error(`cannot store ${path}`);
  if (existing) return { path, written: !source.held?.[path] };
  let why: string | undefined;
  if (source.writeFile) {
    try {
      await source.writeFile(path, bytes);
      return { path, written: true };
    } catch (e) { why = (e as Error).message; }
  }
  hold(source, path, bytes, fileName);
  return { path, written: false, why };
}

/** Serve `bytes` as `path` from this source, so it shows now and File > Export project archive includes it. */
function hold(source: Source, path: string, bytes: Uint8Array, fileName: string): void {
  (source.held ??= {})[path] = fileName;
  const read = source.readFile;
  source.readFile = async (p) => (p === path ? bytes : read(p));
}

export const heldMessage = (path: string, fileName: string) =>
  t('The image could not be saved next to the house. Copy {fileName} to {path} in the house\'s folder (or File > Export project archive, which includes it), else it is gone when the page closes.', { fileName, path });
