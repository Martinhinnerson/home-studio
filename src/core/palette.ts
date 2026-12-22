// Paint palette files (task #184, docs/paint-palettes.md §3). Pure: no DOM, no I/O.
// A palette is a list of paint colours a user imported for their own use. Each colour carries its own sRGB hex;
// the NCS notation is a label for search and display only and is never converted to a colour.

export const PALETTE_FORMAT = 'home-studio-palette/1';

export interface PaletteColour {
  /** Maker's code. A string, since leading zeros matter. */
  code: string;
  name?: string;
  /** Names by language, e.g. {sv: 'Vågskum', en: 'Wave foam'}. */
  names?: Record<string, string>;
  /** sRGB, lowercase '#rrggbb'. */
  hex: string;
  ncs?: string;
  /** Light reflectance value, 0–100. */
  lrv?: number;
  collection?: string;
}

export interface Palette {
  format: typeof PALETTE_FORMAT;
  /** Lowercase `a-z0-9_`. */
  vendor: string;
  label?: string;
  source?: string;
  colours: PaletteColour[];
}

export interface PaletteIssue {
  /** Where, e.g. `colours[3].hex` or `vendor`. */
  path: string;
  message: string;
}

export type PaletteResult =
  | { ok: true; palette: Palette; warnings: PaletteIssue[] }
  | { ok: false; errors: PaletteIssue[] };

/** An LRV further than this from the hex's luminance (both on a 0–100 scale) is reported as a warning. */
export const LRV_TOLERANCE = 10;

const VENDOR_RE = /^[a-z0-9_]+$/;
const HEX_RE = /^#[0-9a-f]{6}$/i;
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]+)*$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Relative luminance (CIE Y) of an sRGB '#rrggbb' as 0–100, comparable to an LRV. */
export function hexLuminance(hex: string): number {
  const lin = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 100 * (0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5));
}

/** Warning text when the LRV and the hex luminance disagree by more than `tolerance`, else undefined. */
export function lrvMismatch(hex: string, lrv: number, tolerance = LRV_TOLERANCE): string | undefined {
  const y = hexLuminance(hex);
  if (Math.abs(y - lrv) <= tolerance) return undefined;
  return `lrv ${lrv} differs from the luminance of ${hex} (${y.toFixed(1)}) by more than ${tolerance}: a wrong column or a bad row?`;
}

function optString(row: Record<string, unknown>, key: string, at: string, errors: PaletteIssue[]): string | undefined {
  const v = row[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.trim() === '') { errors.push({ path: `${at}.${key}`, message: `${key} must be a non-empty string` }); return undefined; }
  return v.trim();
}

/** Parse and validate a palette from JSON text or an already parsed value. Collects every error, with a path per field. */
export function parsePalette(input: unknown): PaletteResult {
  let data = input;
  if (typeof input === 'string') {
    try { data = JSON.parse(input); } catch (e) { return { ok: false, errors: [{ path: '', message: `not valid JSON: ${(e as Error).message}` }] }; }
  }
  if (!isObject(data)) return { ok: false, errors: [{ path: '', message: 'a palette must be a JSON object' }] };

  const errors: PaletteIssue[] = [];
  const warnings: PaletteIssue[] = [];

  if (data.format !== PALETTE_FORMAT) errors.push({ path: 'format', message: `format must be "${PALETTE_FORMAT}"` });
  let vendor = '';
  if (typeof data.vendor !== 'string' || !VENDOR_RE.test(data.vendor)) errors.push({ path: 'vendor', message: 'vendor must be lowercase letters, digits and underscores (a-z0-9_)' });
  else vendor = data.vendor;
  const label = optString(data, 'label', '', errors);
  const source = optString(data, 'source', '', errors);

  const colours: PaletteColour[] = [];
  if (!Array.isArray(data.colours)) errors.push({ path: 'colours', message: 'colours must be a list' });
  else {
    const seen = new Map<string, number>();
    data.colours.forEach((row, i) => {
      const at = `colours[${i}]`;
      if (!isObject(row)) { errors.push({ path: at, message: 'a colour must be an object' }); return; }
      const before = errors.length;

      let code = '';
      if (typeof row.code !== 'string' || row.code.trim() === '') errors.push({ path: `${at}.code`, message: typeof row.code === 'number' ? 'code must be a string (leading zeros matter): write "0123", not a number' : 'code is required, a non-empty string' });
      else code = row.code.trim();

      let hex = '';
      if (typeof row.hex !== 'string' || !HEX_RE.test(row.hex)) errors.push({ path: `${at}.hex`, message: 'hex is required, as "#rrggbb"' });
      else hex = row.hex.toLowerCase();

      const name = optString(row, 'name', at, errors);
      const ncs = optString(row, 'ncs', at, errors);
      const collection = optString(row, 'collection', at, errors);

      let names: Record<string, string> | undefined;
      if (row.names !== undefined) {
        if (!isObject(row.names)) errors.push({ path: `${at}.names`, message: 'names must be an object of language to name' });
        else {
          names = {};
          for (const [lang, n] of Object.entries(row.names)) {
            if (!LANG_RE.test(lang)) errors.push({ path: `${at}.names.${lang}`, message: `"${lang}" is not a language code such as sv, no or en` });
            else if (typeof n !== 'string' || n.trim() === '') errors.push({ path: `${at}.names.${lang}`, message: 'a name must be a non-empty string' });
            else names[lang] = n.trim();
          }
        }
      }

      let lrv: number | undefined;
      if (row.lrv !== undefined) {
        if (typeof row.lrv !== 'number' || !Number.isFinite(row.lrv) || row.lrv < 0 || row.lrv > 100) errors.push({ path: `${at}.lrv`, message: 'lrv must be a number from 0 to 100' });
        else lrv = row.lrv;
      }

      if (code) {
        const first = seen.get(code);
        if (first !== undefined) warnings.push({ path: `${at}.code`, message: `code "${code}" repeats colours[${first}]` });
        else seen.set(code, i);
      }
      if (hex && lrv !== undefined) {
        const m = lrvMismatch(hex, lrv);
        if (m) warnings.push({ path: `${at}.lrv`, message: m });
      }
      if (errors.length > before) return;

      const c: PaletteColour = { code, hex };
      if (name !== undefined) c.name = name;
      if (names && Object.keys(names).length) c.names = names;
      if (ncs !== undefined) c.ncs = ncs;
      if (lrv !== undefined) c.lrv = lrv;
      if (collection !== undefined) c.collection = collection;
      colours.push(c);
    });
  }

  if (errors.length) return { ok: false, errors };
  const palette: Palette = { format: PALETTE_FORMAT, vendor, colours };
  if (label !== undefined) palette.label = label;
  if (source !== undefined) palette.source = source;
  return { ok: true, palette, warnings };
}

/** One line per issue: `colours[3].hex: hex is required…`. */
export function formatIssues(issues: PaletteIssue[]): string {
  return issues.map((e) => (e.path ? `${e.path}: ${e.message}` : e.message)).join('\n');
}

/** Lowercase, accents removed (Vågskum → vagskum), runs of whitespace collapsed. NCS spacing is also dropped by `compact`. */
export function foldText(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[øØ]/g, 'o').replace(/[æÆ]/g, 'ae').replace(/ß/g, 'ss').toLowerCase().replace(/\s+/g, ' ').trim();
}
const compact = (s: string) => foldText(s).replace(/[\s-]/g, '');

export interface PaletteMatch {
  vendor: string;
  colour: PaletteColour;
  /** Lower is better: 0 code equals query, 1 name equals, 2 starts with, 3 contains. */
  rank: number;
}

/**
 * Find colours whose name (any language), code or NCS notation contains every word of `query`, ignoring accents and
 * case. NCS matches ignore spaces and hyphens ("s0502y" finds "S 0502-Y"). Best matches first, then palette order.
 */
export function searchPalettes(palettes: Palette[], query: string): PaletteMatch[] {
  const words = foldText(query).split(' ').filter(Boolean);
  if (!words.length) return [];
  const q = words.join(' ');
  const out: (PaletteMatch & { order: number })[] = [];
  let order = 0;
  for (const p of palettes) {
    for (const colour of p.colours) {
      const names = [colour.name, ...Object.values(colour.names ?? {})].filter((n): n is string => !!n).map(foldText);
      const code = foldText(colour.code);
      const ncs = colour.ncs ? compact(colour.ncs) : '';
      const fields = [...names, code];
      const hit = (w: string) => fields.some((f) => f.includes(w)) || (ncs !== '' && ncs.includes(w.replace(/[\s-]/g, '')));
      if (!words.every(hit)) continue;
      const rank = code === q || names.includes(q) ? (code === q ? 0 : 1) : fields.some((f) => f.startsWith(q)) ? 2 : 3;
      out.push({ vendor: p.vendor, colour, rank, order: order++ });
    }
  }
  return out.sort((a, b) => a.rank - b.rank || a.order - b.order).map(({ order: _o, ...m }) => m);
}

export interface PaletteDrift {
  /** The house material id. */
  id: string;
  vendor: string;
  code: string;
  /** The material's colour now, and the palette's hex for its paint code. */
  color: string;
  hex: string;
}

/**
 * House materials whose `paint` points at a loaded palette entry (same vendor and code) with a different hex than the
 * material's `color` (task #190). Materials whose vendor or code is not in a loaded palette are left out: no palette,
 * no drift. Never changes anything; the caller offers `material.set`.
 */
export function paletteDrift(materials: unknown, palettes: Palette[]): PaletteDrift[] {
  const out: PaletteDrift[] = [];
  if (!materials || typeof materials !== 'object') return out;
  for (const [id, m] of Object.entries<any>(materials as Record<string, any>)) {
    const paint = m?.paint;
    if (!paint || typeof paint.vendor !== 'string' || paint.code === undefined || paint.code === null) continue;
    const code = String(paint.code);
    const entry = palettes.find((p) => p.vendor === paint.vendor)?.colours.find((c) => c.code === code);
    if (!entry || typeof m.color !== 'string') continue;
    if (entry.hex.toLowerCase() !== m.color.toLowerCase()) out.push({ id, vendor: paint.vendor, code, color: m.color, hex: entry.hex });
  }
  return out;
}

/**
 * The palettes a house sees (task #205): its own palettes/ folder first, then the user's. A vendor that is in both comes
 * from the house only; the user's file of that vendor is shadowed, not merged.
 */
export function mergePalettes(house: Palette[], user: Palette[]): Palette[] {
  const own = new Set(house.map((p) => p.vendor));
  return [...house, ...user.filter((p) => !own.has(p.vendor))];
}

/** The CSV template users fill in: a header and two made-up rows. Optional columns may be left empty or deleted. */
export const PALETTE_CSV_TEMPLATE = 'code,name,hex,ncs\n0101,Example Foam,#e4e7e2,S 1002-G\n0102,Example Chalk,#efece4,S 0804-Y10R\n';
