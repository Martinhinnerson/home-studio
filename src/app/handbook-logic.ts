// The editor's "House handbook..." (File menu, #329): the handbook of src/export/handbook.ts made in the page from the
// house as it is now, as one PDF or one zip of web pages. No DOM: test/app-handbook.test.ts.
//
// The contractor copy goes through the same redact() as the command. Files are read only when the finished handbook
// names them, and never a private one: the editor does not read private/ (#398).
import type { House } from '../core/spec.ts';
import type { Records } from '../core/records.ts';
import type { Renovation } from '../core/renovation.ts';
import { handbook, handbookHtml, handbookPdf, redact, CONTRACTOR_RULES, type Copy, type Handbook, type SectionId } from '../export/handbook.ts';
import { zipEntries } from '../io/archive.ts';
import { cleanPath, isCredentialPath, isPrivateName, safeRelativePath } from '../io/project-deps.ts';
import type { ReadFile } from '../io/contracts.ts';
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
};
export const leftOut = (say: (english: string) => string): string => CONTRACTOR_RULES.map((r) => say(LEFT_OUT[r.id] ?? r.what)).join(', ');

export interface BundleInput {
  house: House; raw: any; records?: Records; renovations?: { name: string; r: Renovation }[];
  sections: readonly SectionId[]; copy: Copy; format: Format;
  /** The owner's own copy only: serial numbers, prices, warranty and notes too. Ignored for a contractor. */
  includePrivate?: boolean;
  address?: string; date?: string;
  readFile: ReadFile;
}

export interface Bundle {
  name: string; type: string; bytes: Uint8Array; hb: Handbook;
  /** Files the pages would carry that could not be read, and private ones the editor does not read. */
  missing: string[]; privateLeft: string[];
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
    includePrivate: copy === 'owner' && !!input.includePrivate, address: input.address, date: input.date, resolveFile });
  const hb = copy === 'contractor' ? redact(full) : full;

  const missing = new Set<string>(), privateLeft = new Set<string>(), read = new Map<string, Uint8Array>();
  /** The file's bytes, or why there are none. */
  const load = async (path: string): Promise<Uint8Array | 'missing' | 'private'> => {
    if (isPrivateName(path)) { privateLeft.add(path); return 'private'; }
    try {
      const bytes = read.get(path) ?? await input.readFile(path);
      read.set(path, bytes);
      return bytes;
    } catch { missing.add(path); return 'missing'; }
  };
  for (const s of hb.sections) {
    for (const t of s.tables) for (const r of t.rows) for (const c of r.cells) {
      for (const l of c.links ?? []) {
        // the command's own wording names a flag the editor does not have
        if (!l.from && !l.href && l.text.startsWith('private file (')) l.text = 'private file (not included)';
        if (!l.from) continue;
        // the PDF lists a file by its name; only the web pages carry it
        const got = format === 'html' ? await load(l.from) : isPrivateName(l.from) ? 'private' : null;
        if (got === 'private' || got === 'missing') { l.text = `${l.text} (${got === 'private' ? 'private file, not included' : 'missing'})`; l.href = ''; delete l.from; }
      }
    }
    if (format !== 'html') continue;
    const kept = [];
    for (const f of s.figures) if (!f.from || typeof await load(f.from) !== 'string') kept.push(f);
    s.figures = kept;
  }

  let bytes: Uint8Array;
  if (format === 'pdf') bytes = handbookPdf(hb);
  else {
    const out = handbookHtml(hb), te = new TextEncoder();
    const entries: [string, Uint8Array][] = [...out.files].map(([name, text]) => [name, te.encode(text)]);
    for (const c of out.copies) entries.push([c.to, read.get(c.from)!]);
    bytes = await zipEntries(entries);
  }
  return { name: handbookFileName(input.house.name ?? '', copy, format), type: format === 'pdf' ? 'application/pdf' : 'application/zip', bytes, hb,
    missing: [...missing], privateLeft: [...privateLeft] };
}
