// The editor's "House handbook..." (File menu, #329): the handbook of src/export/handbook.ts made in the page from the
// house as it is now, as one PDF or one zip of web pages. No DOM: test/app-handbook.test.ts.
//
// The contractor copy goes through the same redact() as the command. Files are read only when the finished handbook
// names them, and never a private one: the editor does not read private/ (#398). Pictures lose their metadata
// (handbook-files.ts); the page re-encodes them for the PDF.
import type { House } from '../core/spec.ts';
import type { Records } from '../core/records.ts';
import { handbook, handbookHtml, handbookPages, handbookPdf, redact, contractorRules, CONTRACTOR_RULES, type Copy, type Handbook, type Lang, type RenovationInput, type SectionId } from '../export/handbook.ts';
import { readyFiles, type Recode } from '../export/handbook-files.ts';
import { zipEntries } from '../io/archive.ts';
import { cleanPath, isCredentialPath, isPrivateName, safeRelativePath } from '../io/project-deps.ts';
import type { ReadFile } from '../io/contracts.ts';
import { writePdf } from '../export/pdf-write.ts';
import type { PdfFonts } from '../export/pdf-font.ts';
import { msg } from './i18n.ts';

export type Format = 'pdf' | 'html';

/** What each redaction rule leaves out, in a few words for the dialog. A test holds these to CONTRACTOR_RULES. */
export const LEFT_OUT: Record<string, string> = {
  location: msg('address and map position'),
  people: msg('people'),
  'ha-entities': msg('Home Assistant ids'),
  network: msg('network details'),
  codes: msg('codes and passwords'),
  'security-devices': msg('details of alarms, cameras and locks'),
  'private-files': msg('private files'),
  'private-notes': msg('notes'),
  'private-records': msg('private record details such as serial numbers, prices and warranty'),
  costs: msg('the cost schedule'),
};
export const leftOut = (say: (english: string) => string, costs = false): string => contractorRules(costs).map((r) => say(LEFT_OUT[r.id] ?? r.what)).join(', ');

export interface BundleInput {
  house: House; raw: any; records?: Records; renovations?: RenovationInput[];
  sections: readonly SectionId[]; copy: Copy; format: Format;
  /** The owner's own copy only: serial numbers, prices, warranty and notes too. Ignored for a contractor. */
  includePrivate?: boolean;
  address?: string; date?: string; lang?: Lang;
  /** A contractor copy with the cost schedule, which it otherwise leaves out. */
  costs?: boolean;
  /** Writes a picture as the PDF takes it (the page's canvas); without it the PDF names the pictures. */
  recode?: Recode;
  readFile: ReadFile;
  /** The font for letters the PDF's own lacks (#720); without it those letters are replaced. */
  fonts?: () => Promise<PdfFonts>;
}

export interface Bundle {
  name: string; type: string; bytes: Uint8Array; hb: Handbook;
  /** Files that could not be read, and private ones the editor does not read. */
  missing: string[]; privateLeft: string[];
  /** Letters the PDF could not write. */
  letters?: string[];
  /** Pictures the handbook names as not included. */
  failed: { name: string; why: string }[];
}

export function handbookFileName(house: string, copy: Copy, format: Format): string {
  const base = house.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[\s.]+|\s+$/g, '') || 'house';
  return `${base}-handbook-${copy === 'owner' ? 'own' : 'contractor'}.${format === 'pdf' ? 'pdf' : 'zip'}`;
}

/** A path the house file or a record names, as the editor may follow it: null outside the house's folder. */
function resolveFile(p: string): { abs: string; private: boolean } | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(p)) return null;
  const path = cleanPath(p);
  return !p.startsWith('/') && safeRelativePath(path) && !isCredentialPath(path) ? { abs: path, private: isPrivateName(path) } : null;
}

export async function handbookBundle(input: BundleInput): Promise<Bundle> {
  const { copy, format } = input;
  const full = handbook({ house: input.house, raw: input.raw, records: input.records ?? {}, renovations: input.renovations, sections: input.sections,
    includePrivate: copy === 'owner' && !!input.includePrivate, address: input.address, date: input.date, lang: input.lang, resolveFile });
  const redacted = copy === 'contractor' ? redact(full, contractorRules(!!input.costs)) : full;

  const missing = new Set<string>(), privateLeft = new Set<string>();
  const read = async (path: string): Promise<Uint8Array | 'missing' | 'private'> => {
    if (isPrivateName(path)) { privateLeft.add(path); return 'private'; }
    try { return await input.readFile(path); } catch { missing.add(path); return 'missing'; }
  };
  const ready = await readyFiles(redacted, format, read, input.recode);

  let bytes: Uint8Array, letters: string[] = [];
  if (format === 'pdf' && input.fonts) {
    const { svgs, title } = handbookPages(ready.hb, ready.pictures);
    ({ bytes, missing: letters } = await writePdf(svgs, title, input.fonts));
  } else if (format === 'pdf') bytes = handbookPdf(ready.hb, ready.pictures);
  else {
    const out = handbookHtml(ready.hb), te = new TextEncoder();
    const entries: [string, Uint8Array][] = [...out.files].map(([name, text]) => [name, te.encode(text)]);
    for (const c of out.copies) entries.push([c.to, ready.files.get(c.from)!]);
    bytes = await zipEntries(entries);
  }
  return { name: handbookFileName(input.house.name ?? '', copy, format), type: format === 'pdf' ? 'application/pdf' : 'application/zip', bytes, hb: ready.hb,
    missing: [...missing], letters, privateLeft: [...privateLeft], failed: ready.failed };
}
