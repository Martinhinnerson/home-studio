// Importing a palette file into the open house (task #205, docs/paint-palettes.md "How to add your colours").
// The file goes to POST /api/palettes/import, which writes <house folder>/palettes/<name>.json on the dev server.
// Used by the "Import file" button of the palette picker and by dropping a file on the editor.
import type { Editor } from './editor.ts';
import { t, tn } from './i18n.ts';

/** File types the importer reads. */
export const PALETTE_FILE = /\.(csv|tsv|json|ase|gpl)$/i;
/** Fired on `document` after a palette was written, so open pickers reload. */
export const PALETTES_CHANGED = 'palettes-changed';

export interface ImportOutcome { vendor: string; kept: number; skipped: number; warnings: number }

/** The query string that names the open house to the palette API ('' when it is not a house on the server). */
export const houseQuery = (ed: Editor) => (ed.source?.example ? `house=${encodeURIComponent(ed.source.example)}` : '');

/** Send one file. Throws an Error with the server's message (a readable reason) when it was refused. */
export async function importPaletteFile(ed: Editor, file: File): Promise<ImportOutcome> {
  const house = houseQuery(ed);
  if (!house) throw new Error(t('This house is not a folder on the dev server, so there is no palettes folder to import into. Open it from the examples list, or import with the command line.'));
  const r = await fetch(`/api/palettes/import?${house}&file=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'x-home-studio': '1' }, body: file });
  const body = await r.json().catch(() => ({} as any));
  if (!r.ok || !body.ok) throw new Error(body.error ?? t('import failed (HTTP {status})', { status: r.status }));
  document.dispatchEvent(new CustomEvent(PALETTES_CHANGED));
  return { vendor: body.vendor, kept: body.kept, skipped: body.skipped?.length ?? 0, warnings: body.warnings?.length ?? 0 };
}

/** Import files one by one and say what happened in a toast each. */
export async function importPaletteFiles(ed: Editor, files: File[]): Promise<void> {
  for (const f of files) {
    try {
      const o = await importPaletteFile(ed, f);
      ed.toast(tn(o.kept, 'Imported {n} colour as “{vendor}” into this house\'s palettes', 'Imported {n} colours as “{vendor}” into this house\'s palettes', { vendor: o.vendor })
        + (o.skipped ? ' ' + t('({n} rows skipped)', { n: o.skipped }) : ''));
    } catch (e) {
      ed.toast(`${f.name}: ${(e as Error).message}`);
    }
  }
}

/** Dropping .csv, .json, .ase or .gpl files anywhere on the editor imports them. Other drags are left alone. */
export function installPaletteDrop(ed: Editor, target: Document = document): void {
  const has = (ev: DragEvent) => !!ev.dataTransfer?.types.includes('Files');
  target.addEventListener('dragover', (ev) => { if (has(ev)) { ev.preventDefault(); if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy'; } });
  target.addEventListener('drop', (ev) => {
    const list = [...(ev.dataTransfer?.files ?? [])].filter((f) => PALETTE_FILE.test(f.name));
    if (!list.length) return;
    ev.preventDefault();
    void importPaletteFiles(ed, list);
  });
}
