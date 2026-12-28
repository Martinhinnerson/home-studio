// Where an underlay's image lives (#224): next to the house file when the source can write there,
// otherwise in this page's memory and the browser's draft, with a clear instruction. Never inside the YAML.
import { imageSize } from '../io/asset-inventory.ts';
import { assetName, freePath, keep, type Stored } from './house-files.ts';
import { canPickDir, type Source } from './files.ts';
import { filesGoWithSave, inHomeAssistant } from './hosted.ts';
import { t } from './i18n.ts';

export type ImageKind = 'png' | 'jpg' | 'webp';

/** The kind of a PNG, JPEG or WebP by its bytes; null for anything else (a PDF, a renamed file). */
export function imageKind(b: Uint8Array): ImageKind | null {
  if (!imageSize(b)) return null;
  return b[0] === 0x89 ? 'png' : b[0] === 0xff ? 'jpg' : 'webp';
}

/** `base`: "assets/" in a project folder, where the house's files live (#398). */
export const underlayName = (fileName: string, kind: ImageKind, n = 1, base = ''): string => assetName('references', fileName, kind, 'plan', n, base);

/** Puts the picked image beside the house under references/ (assets/references/ in a project). Never overwrites a different file. */
export async function storeImage(source: Source, fileName: string, bytes: Uint8Array): Promise<Stored> {
  const kind = imageKind(bytes);
  if (!kind) throw new Error(t('Choose a PNG, JPEG or WebP image, or a PDF.'));
  const { path, existing } = await freePath(source, 'references', fileName, kind, 'plan', bytes);
  return existing ? { path, written: !source.held?.[path] } : keep(source, path, bytes, fileName);
}

/** Keeps the picked PDF beside the house, so another page can be chosen later: its path, or null where nothing
 *  can be written. Never held in memory as a house file: the house needs only the page's picture. */
export async function storePdf(source: Source, fileName: string, bytes: Uint8Array): Promise<string | null> {
  try {
    const { path, existing } = await freePath(source, 'references', fileName, 'pdf', 'plan', bytes);
    if (existing) return source.held?.[path] ? null : path;
    if (!source.writeFile) return null;
    await source.writeFile(path, bytes);
    return path;
  } catch { return null; }
}

/** A picture or model that is in no folder yet (#709). `kept`: whether the browser's draft has it (DraftQueue.keeps);
 *  never claimed before it is so. Then how to keep it with the house: saving as a project needs a folder to pick,
 *  which Home Assistant and some browsers lack. */
export function heldMessage(what: 'picture' | 'model', kept: boolean | undefined): string {
  const picture = what === 'picture';
  if (filesGoWithSave()) return picture ? t('The picture goes to Home Assistant when you save.') : t('The model goes to Home Assistant when you save.');
  const now = kept === true
    ? (picture ? t('The picture is kept in this browser for now.') : t('The model is kept in this browser for now.'))
    : kept === false
      ? (picture ? t('The picture is lost when this page is closed, unless the house is saved as a project.') : t('The model is lost when this page is closed, unless the house is saved as a project.'))
      : (picture ? t('The picture is not in a file yet.') : t('The model is not in a file yet.'));
  return `${now} ${canPickDir && !inHomeAssistant() ? t('Use Save as project… in the File menu.') : t('Use Export project archive… in the File menu.')}`;
}
