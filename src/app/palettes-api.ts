// The palette list of the dev server (task #187, docs/paint-palettes.md §3):
//   GET /api/palettes[?q=<text>]   {palettes, warnings} and, with q, {matches} from searchPalettes
// With ?house=<name> the open house's own <house folder>/palettes/*.json is read first (task #205): a vendor there
// hides the same vendor in the config folder. The response then also has `own`: the vendors that come from the house.
//   POST /api/palettes/import?house=<name>&file=<file name>[&vendor=<id>]   body: the file's bytes
// writes <vendor>.json into that house's palettes folder and nothing else; it needs the header `x-home-studio: 1`.
//   GET /api/palettes/template.csv   the CSV template
// Reads ~/.config/home-studio/palettes/*.json (HOME_STUDIO_CONFIG moves the config folder) on each request.
// Read only, and never a file path: a bad file is skipped and named by its file name in `warnings`.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, parse } from 'node:path';
import { configDir } from '../ha/config.ts';
import { PALETTE_CSV_TEMPLATE, formatIssues, mergePalettes, parsePalette, searchPalettes, type Palette } from '../core/palette.ts';
import { PaletteCliError, importPalette } from '../cli/palette.ts';

const MAX_FILE = 1024 * 1024;
const MAX_QUERY = 100;

export interface PaletteWarning { file: string; message: string }
export interface PaletteApiOptions {
  /** The palettes folder itself. Default: <config folder>/palettes. */
  dir?: string;
  /** The open house's folder (not its palettes folder): its palettes/ is read first, and import writes there. */
  houseDir?: string;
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
  const user = loadPalettes(paletteDir(o));
  const own = o.houseDir ? loadPalettes(join(o.houseDir, 'palettes')) : { palettes: [], warnings: [] };
  const palettes = mergePalettes(own.palettes, user.palettes);
  const warnings = [...own.warnings, ...user.warnings];
  const body: Record<string, unknown> = { palettes, warnings, ...(o.houseDir ? { own: own.palettes.map((p) => p.vendor) } : {}) };
  const q = new URL(req.url).searchParams.get('q');
  if (q !== null) {
    body.query = q.slice(0, MAX_QUERY);
    body.matches = searchPalettes(palettes, body.query as string).map((m) => ({ vendor: m.vendor, rank: m.rank, colour: m.colour }));
  }
  return Response.json(body, { headers });
}

const MAX_UPLOAD = 5 * 1024 * 1024;

/** A vendor id from a file name: "My Paints (2).csv" -> my_paints_2. Empty when nothing is left. */
export function vendorFromFile(file: string): string {
  return parse(file).name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** GET /api/palettes/template.csv */
export function handleTemplate(): Response {
  return new Response(PALETTE_CSV_TEMPLATE, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="palette-template.csv"', 'cache-control': 'no-store' } });
}

/**
 * POST /api/palettes/import. Writes only <houseDir>/palettes/<vendor>.json, where the vendor is a-z0-9_ (from `vendor`, or the
 * file name). `houseDir` comes from the server's own house list, never from the request. A custom header is required, so a
 * web page on another site cannot make the browser send this (it would need a CORS preflight, which is refused).
 */
export async function handleImport(req: Request, o: PaletteApiOptions): Promise<Response> {
  const headers = { 'cache-control': 'no-store' };
  const fail = (error: string, status = 400) => Response.json({ ok: false, error }, { status, headers });
  if (req.method !== 'POST') return fail('POST only', 405);
  if (req.headers.get('x-home-studio') !== '1') return fail('missing x-home-studio header', 403);
  if (!o.houseDir) return fail('this house has no folder on the server, so it has no palettes folder: open it from the examples list or a folder served by the dev server', 409);
  const q = new URL(req.url).searchParams;
  const file = (q.get('file') ?? '').slice(0, 200);
  const vendor = q.get('vendor') || vendorFromFile(file);
  if (!/^[a-z0-9_]+$/.test(vendor)) return fail('could not make a palette name from the file name: give one with letters and digits');
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_UPLOAD) return fail('larger than 5 MiB', 413);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_UPLOAD) return fail('larger than 5 MiB', 413);
  if (!bytes.length) return fail('the file is empty');
  try {
    const r = importPalette(bytes, { outDir: join(o.houseDir, 'palettes'), vendor, file, label: q.get('label') || undefined });
    return Response.json({ ok: true, vendor: r.palette.vendor, kept: r.kept, skipped: r.skipped, warnings: r.warnings }, { headers });
  } catch (e) {
    return fail(e instanceof PaletteCliError || e instanceof Error ? e.message : String(e), 422);
  }
}
