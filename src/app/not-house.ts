// "Open file…" given something that is no house (#690): a photo, a PDF of the plan, a zip, some other YAML. Said in
// plain words before the open house is replaced: such a file used to open as a house that cannot be built, an empty
// sky with no start page, or leave a parser's English line in a toast for a few seconds. Pure: no DOM.
import { HouseDocument } from '../core/document.ts';
import { t } from './i18n.ts';

export type NotHouse = 'pdf' | 'picture' | 'archive' | 'other' | 'broken';

/** What the file is when it is not a house file; null for a house file. `error`: the parser's own words. */
export function notHouse(name: string, text: string): { kind: NotHouse; error?: string } | null {
  if (/\.pdf$/i.test(name) || text.startsWith('%PDF')) return { kind: 'pdf' };
  if (/\.(png|jpe?g|webp|gif|heic|heif|bmp|tiff?|svg)$/i.test(name) || /^(\uFFFDPNG|\uFFFD\uFFFD\uFFFD|GIF8)/.test(text)) return { kind: 'picture' };
  if (/\.(zip|hstudio)$/i.test(name) || text.startsWith('PK\u0003\u0004')) return { kind: 'archive' };
  if (text.includes('\0') || !text.trim()) return { kind: 'other' };
  let raw: unknown;
  try { raw = HouseDocument.parse(text).raw(); } catch (e) {
    const error = (e as Error).message;
    return /must be a mapping/.test(error) ? { kind: 'other' } : { kind: 'broken', error };     // a list or a word is no house at all
  }
  const floors = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { floors?: unknown }).floors : null;
  return Array.isArray(floors) && floors.length ? null : { kind: 'other' };
}

/** A house file with a mistake: the line in the sentence, the parser's own words only in small print (#703). */
function brokenWords(name: string, error: string): string {
  const line = /^line (\d+)/.exec(error)?.[1];
  return line ? t('{name} cannot be read as a house file: there is a mistake on line {line}. Correct it in a text editor, or open an earlier copy.', { name, line })
    : t('{name} cannot be read as a house file: there is a mistake in it. Correct it in a text editor, or open an earlier copy.', { name });
}

/** The paragraphs that say so. */
export function notHouseWords(name: string, why: { kind: NotHouse; error?: string }): string[] {
  const first = why.kind === 'pdf' ? t('{name} is a PDF, not a house file. To draw from a plan, make a new house and add the PDF with the Underlay image tool.', { name })
    : why.kind === 'picture' ? t('{name} is a picture, not a house file. To draw from a plan, make a new house and add the picture with the Underlay image tool.', { name })
    : why.kind === 'archive' ? t('{name} is a zip file, not a house file. A project archive (.hstudio) opens with File > Open project archive.', { name })
    : why.kind === 'broken' ? brokenWords(name, why.error ?? '')
    : t('{name} is not a house file. A house file is a .yaml file that Home Studio saved, with the floors of the house in it. A room scan (.json) or a Live Home 3D project (.lhzd) opens too.', { name });
  return [first, t('Nothing in the house has changed.')];
}
