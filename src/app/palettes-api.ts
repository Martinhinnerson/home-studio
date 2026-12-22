// The palette list of the dev server (task #187, docs/paint-palettes.md §3):
//   GET /api/palettes[?q=<text>]   {palettes, warnings} and, with q, {matches} from searchPalettes
// Reads ~/.config/home-studio/palettes/*.json (HOME_STUDIO_CONFIG moves the config folder) on each request.
// Read only, and never a file path: a bad file is skipped and named by its file name in `warnings`.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { configDir } from '../ha/config.ts';
import { formatIssues, parsePalette, searchPalettes, type Palette } from '../core/palette.ts';

const MAX_FILE = 1024 * 1024;
const MAX_QUERY = 100;

export interface PaletteWarning { file: string; message: string }
export interface PaletteApiOptions {
  /** The palettes folder itself. Default: <config folder>/palettes. */
  dir?: string;
  env?: Record<string, string | undefined>;
}

export const paletteDir = (o: PaletteApiOptions = {}) => o.dir ?? join(configDir({ env: o.env }), 'palettes');

/** Every *.json palette in the folder, in name order. Files that fail to parse are left out, with a warning. */
export function loadPalettes(dir: string): { palettes: Palette[]; warnings: PaletteWarning[] } {
  const palettes: Palette[] = [];
  const warnings: PaletteWarning[] = [];
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort();
  } catch {
    return { palettes, warnings };             // no folder yet: no palettes, no warnings
  }
  for (const file of names) {
    const p = join(dir, file);
    try {
      const st = statSync(p);
      if (!st.isFile()) continue;
      if (st.size > MAX_FILE) { warnings.push({ file, message: 'larger than 1 MiB: skipped' }); continue; }
      const r = parsePalette(readFileSync(p, 'utf8'));
      if (!r.ok) { warnings.push({ file, message: `skipped: ${formatIssues(r.errors)}` }); continue; }
      palettes.push(r.palette);
      for (const w of r.warnings) warnings.push({ file, message: formatIssues([w]) });
    } catch {
      warnings.push({ file, message: 'could not be read: skipped' });
    }
  }
  return { palettes, warnings };
}

/** GET /api/palettes. Only GET and HEAD; anything else is refused. */
export function handlePalettes(req: Request, o: PaletteApiOptions = {}): Response {
  const headers = { 'cache-control': 'no-store' };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return Response.json({ error: 'read only' }, { status: 405, headers });
  }
  const { palettes, warnings } = loadPalettes(paletteDir(o));
  const body: Record<string, unknown> = { palettes, warnings };
  const q = new URL(req.url).searchParams.get('q');
  if (q !== null) {
    body.query = q.slice(0, MAX_QUERY);
    body.matches = searchPalettes(palettes, body.query as string).map((m) => ({ vendor: m.vendor, rank: m.rank, colour: m.colour }));
  }
  return Response.json(body, { headers });
}
