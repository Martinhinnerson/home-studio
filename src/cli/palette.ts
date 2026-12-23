// home-studio palette import|list|search|remove (task #186, docs/paint-palettes.md §3, §6).
// Palettes live in <config>/palettes/<vendor>.json (config: HOME_STUDIO_CONFIG, else ~/.config/home-studio).
// The user brings the file; nothing is fetched. Readers produce loose rows; parsePalette validates the result.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { configDir, type HaConfigOptions } from '../ha/config.ts';
import { PALETTE_CSV_TEMPLATE, PALETTE_FORMAT, formatIssues, mergePalettes, paletteDrift, parsePalette, searchPalettes, type Palette, type PaletteIssue } from '../core/palette.ts';
import { openProject } from '../io/project.ts';

export const palettesDir = (o: HaConfigOptions = {}) => join(configDir(o), 'palettes');
/** The palettes folder beside a house file (task #205): <house folder>/palettes. */
export const housePalettesDir = (houseFile: string) => openProject(houseFile).paths.palettes;

/** A row as read, before validation. `skipped` rows carry the reason. */
export interface RawRow { code?: string; name?: string; hex?: string; ncs?: string; lrv?: number; collection?: string }
export interface ReadResult { rows: RawRow[]; skipped: { where: string; reason: string }[] }
export type PaletteFormat = 'csv' | 'ase' | 'gpl' | 'json' | 'text';

const HEX = /^#?([0-9a-f]{6})$/i;
const toHex = (v: string) => { const m = HEX.exec(v.trim()); return m ? '#' + m[1].toLowerCase() : undefined; };
const byte = (v: string) => { const n = Number(v); return v.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 255 ? n : undefined; };
const rgbHex = (r: number, g: number, b: number) => '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');

// ---- CSV / TSV -------------------------------------------------------------------------------------------------

function splitLine(line: string, d: string): string[] {
  const out: string[] = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === d) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const COLUMN: Record<string, keyof RawRow | 'r' | 'g' | 'b'> = {
  code: 'code', number: 'code', no: 'code', id: 'code', colourcode: 'code', colorcode: 'code',
  name: 'name', colourname: 'name', colorname: 'name', title: 'name',
  hex: 'hex', rgbhex: 'hex', htmlcolor: 'hex', htmlcolour: 'hex', colour: 'hex', color: 'hex',
  r: 'r', red: 'r', g: 'g', green: 'g', b: 'b', blue: 'b',
  ncs: 'ncs', ncscode: 'ncs', lrv: 'lrv', collection: 'collection', group: 'collection', series: 'collection',
};

export function readCsv(text: string): ReadResult {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  const res: ReadResult = { rows: [], skipped: [] };
  if (!lines.length) return res;
  const d = ['\t', ';', ','].find((c) => lines[0].includes(c)) ?? ',';
  const head = splitLine(lines[0], d).map((h) => COLUMN[h.toLowerCase().replace(/[^a-z]/g, '')]);
  if (!head.includes('hex') && !(head.includes('r') && head.includes('g') && head.includes('b'))) throw new Error('csv: the header row needs a hex column (or r, g and b); found: ' + lines[0]);
  if (!head.includes('code')) throw new Error('csv: the header row needs a code column; found: ' + lines[0]);
  lines.slice(1).forEach((line, i) => {
    const where = `line ${i + 2}`;
    const f = splitLine(line, d), v: Record<string, string> = {};
    head.forEach((k, j) => { if (k && v[k] === undefined && f[j] !== undefined && f[j] !== '') v[k] = f[j]; });
    let hex = v.hex !== undefined ? toHex(v.hex) : undefined;
    if (v.hex === undefined || hex === undefined) {
      const r = byte(v.r ?? ''), g = byte(v.g ?? ''), b = byte(v.b ?? '');
      if (r !== undefined && g !== undefined && b !== undefined) hex = rgbHex(r, g, b);
    }
    if (!hex) return void res.skipped.push({ where, reason: 'no valid hex or r,g,b' });
    if (!v.code) return void res.skipped.push({ where, reason: 'no code' });
    const row: RawRow = { code: v.code, hex };
    if (v.name) row.name = v.name;
    if (v.ncs) row.ncs = v.ncs;
    if (v.collection) row.collection = v.collection;
    if (v.lrv !== undefined) { const n = Number(v.lrv.replace(',', '.')); if (Number.isFinite(n)) row.lrv = n; else return void res.skipped.push({ where, reason: `lrv "${v.lrv}" is not a number` }); }
    res.rows.push(row);
  });
  return res;
}

// ---- Adobe Swatch Exchange -------------------------------------------------------------------------------------

/**
 * RGB swatches of an .ase file. A group's name becomes the collection. The swatch name is split into code and name when it
 * starts with a word holding a digit ("4638 Byge" -> code 4638, name Byge); otherwise the whole name is the code.
 * CMYK, Lab and gray swatches are skipped: the colour would have to be converted, and a made-up hex is worse than none.
 */
export function readAse(bytes: Uint8Array): ReadResult {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || String.fromCharCode(...bytes.slice(0, 4)) !== 'ASEF') throw new Error('ase: not an Adobe Swatch Exchange file (no ASEF header)');
  const res: ReadResult = { rows: [], skipped: [] };
  const count = dv.getUint32(8);
  let p = 12, group: string | undefined;
  const name = (at: number) => {
    const n = dv.getUint16(at); let s = '';
    for (let i = 0; i < n - 1; i++) s += String.fromCharCode(dv.getUint16(at + 2 + i * 2));
    return { s: s.trim(), end: at + 2 + n * 2 };
  };
  for (let b = 0; b < count; b++) {
    if (p + 6 > bytes.length) throw new Error(`ase: truncated file at block ${b + 1} of ${count}`);
    const type = dv.getUint16(p), len = dv.getUint32(p + 2), body = p + 6, end = body + len;
    if (end > bytes.length) throw new Error(`ase: truncated file at block ${b + 1} of ${count}`);
    const where = `block ${b + 1}`;
    if (type === 0xc001) group = name(body).s || undefined;
    else if (type === 0xc002) group = undefined;
    else if (type === 0x0001) {
      const { s, end: m } = name(body);
      const model = String.fromCharCode(...bytes.slice(m, m + 4)).trim();
      if (model !== 'RGB') res.skipped.push({ where: `${where} "${s}"`, reason: `${model} swatch (only RGB is read)` });
      else {
        const ch = [0, 1, 2].map((k) => Math.round(Math.min(1, Math.max(0, dv.getFloat32(m + 4 + k * 4))) * 255));
        const row: RawRow = { hex: rgbHex(ch[0], ch[1], ch[2]) };
        const sp = /^(\S*\d\S*)\s+(.+)$/.exec(s);
        if (sp) { row.code = sp[1]; row.name = sp[2]; } else row.code = s;
        if (group) row.collection = group;
        if (!row.code) res.skipped.push({ where, reason: 'swatch has no name' }); else res.rows.push(row);
      }
    }
    p = end;
  }
  return res;
}

// ---- GIMP palette (.gpl) ---------------------------------------------------------------------------------------

/**
 * A GIMP/Inkscape/Krita `.gpl` file: a "GIMP Palette" line, optional Name:/Columns: lines, then "R G B name" per line
 * (`#` starts a comment). The name is split into code and name like an .ase swatch ("4638 Byge"); no name means the hex is the code.
 */
export function readGpl(text: string): ReadResult {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (!/^GIMP Palette\b/.test(lines[0]?.trim() ?? '')) throw new Error('gpl: not a GIMP palette (the first line must be "GIMP Palette")');
  const res: ReadResult = { rows: [], skipped: [] };
  lines.slice(1).forEach((raw, i) => {
    const line = raw.trim(), where = `line ${i + 2}`;
    if (!line || line.startsWith('#') || /^(Name|Columns)\s*:/i.test(line)) return;
    const m = /^(\d+)\s+(\d+)\s+(\d+)(?:\s+(.*))?$/.exec(line);
    const ch = m ? [m[1], m[2], m[3]].map(byte) : [];
    if (!m || ch.some((c) => c === undefined)) return void res.skipped.push({ where, reason: 'not "R G B name" with values 0-255' });
    const hex = rgbHex(ch[0]!, ch[1]!, ch[2]!), s = (m[4] ?? '').trim();
    const row: RawRow = { hex };
    const sp = /^(\S*\d\S*)\s+(.+)$/.exec(s);
    if (sp) { row.code = sp[1]; row.name = sp[2]; } else row.code = s || hex.slice(1);
    res.rows.push(row);
  });
  return res;
}

// ---- Pasted text -----------------------------------------------------------------------------------------------

const NCS_RE = /\bS\s?\d{4}\s?-\s?(?:N|[A-Z]\d{0,2}[A-Z]?(?:\d{2}[A-Z]?)?)(?![A-Za-z0-9])/;
const LRV_RE = /\bLRV\s*[:=]?\s*(\d+(?:[.,]\d+)?)/i;

/** Lines like `4638 BYGE | #657078 | S 6010-R90B` or `4638  Byge  #657078  LRV 12`: a #hex is required, the rest is forgiving. */
export function readText(text: string): ReadResult {
  const res: ReadResult = { rows: [], skipped: [] };
  text.split(/\r?\n/).forEach((raw, i) => {
    let line = raw.trim();
    if (!line) return;
    const where = `line ${i + 1}`;
    const hex = /#([0-9a-f]{6})\b/i.exec(line);
    if (!hex) return void res.skipped.push({ where, reason: 'no #rrggbb hex' });
    line = line.replace(hex[0], ' ');
    const row: RawRow = { hex: '#' + hex[1].toLowerCase() };
    const lrv = LRV_RE.exec(line);
    if (lrv) { row.lrv = Number(lrv[1].replace(',', '.')); line = line.replace(lrv[0], ' '); }
    const ncs = NCS_RE.exec(line);
    if (ncs) { row.ncs = ncs[0].replace(/\s+/g, ' ').trim(); line = line.replace(ncs[0], ' '); }
    const parts = line.split(/[|\t;]|\s{2,}/).map((s) => s.replace(/^[\s,:-]+|[\s,:-]+$/g, '')).filter(Boolean);
    if (!parts.length) return void res.skipped.push({ where, reason: 'no code' });
    let code = parts[0], name = parts.slice(1).join(' ');
    if (parts.length === 1) { const sp = /^(\S+)\s+(.+)$/.exec(code); if (sp) { code = sp[1]; name = sp[2]; } }
    row.code = code;
    if (name) row.name = name;
    res.rows.push(row);
  });
  return res;
}

// ---- Import / list / search / remove ---------------------------------------------------------------------------

export function detectFormat(bytes: Uint8Array, file?: string): PaletteFormat {
  if (bytes.length >= 4 && String.fromCharCode(...bytes.slice(0, 4)) === 'ASEF') return 'ase';
  const ext = file ? extname(file).toLowerCase() : '';
  if (ext === '.csv' || ext === '.tsv') return 'csv';
  if (ext === '.json') return 'json';
  if (ext === '.gpl') return 'gpl';
  const head = new TextDecoder().decode(bytes.slice(0, 4000)).replace(/^\uFEFF/, '').trimStart();
  if (head.startsWith('GIMP Palette')) return 'gpl';
  if (head.startsWith('{')) return 'json';
  const first = head.split(/\r?\n/)[0] ?? '';
  if (/\b(code|hex)\b/i.test(first) && /[,;\t]/.test(first) && !first.includes('#')) return 'csv';
  return 'text';
}

export interface ImportResult { palette: Palette; warnings: PaletteIssue[]; skipped: ReadResult['skipped']; kept: number; file: string }
export class PaletteCliError extends Error { constructor(m: string, readonly issues: PaletteIssue[] = []) { super(m); } }

/** Read, validate and write a palette. Replaces the vendor's file. Throws PaletteCliError (with issues) and writes nothing on errors. */
export function importPalette(bytes: Uint8Array, o: { vendor?: string; label?: string; source?: string; format?: PaletteFormat; file?: string; /** Write here instead of the config folder (a house's palettes folder). */ outDir?: string } & HaConfigOptions): ImportResult {
  const format = o.format ?? detectFormat(bytes, o.file);
  const text = () => new TextDecoder().decode(bytes);
  let data: unknown, skipped: ReadResult['skipped'] = [];
  if (format === 'json') {
    try { data = JSON.parse(text()); } catch (e) { throw new PaletteCliError(`json: ${(e as Error).message}`); }
    if (o.vendor && typeof data === 'object' && data) (data as Record<string, unknown>).vendor = o.vendor;
  } else {
    if (!o.vendor) throw new PaletteCliError('--vendor is required (lowercase letters, digits and underscores)');
    let r: ReadResult;
    try { r = format === 'csv' ? readCsv(text()) : format === 'ase' ? readAse(bytes) : format === 'gpl' ? readGpl(text()) : readText(text()); }
    catch (e) { throw new PaletteCliError((e as Error).message); }
    skipped = r.skipped;
    data = { format: PALETTE_FORMAT, vendor: o.vendor, ...(o.label ? { label: o.label } : {}), ...(o.source ? { source: o.source } : {}), colours: r.rows };
  }
  const parsed = parsePalette(data);
  if (!parsed.ok) throw new PaletteCliError('the palette is not valid:\n' + formatIssues(parsed.errors), parsed.errors);
  if (!parsed.palette.colours.length) throw new PaletteCliError(`no colours found${skipped.length ? ` (${skipped.length} rows skipped, first: ${skipped[0].where}: ${skipped[0].reason})` : ''}`);
  const dir = o.outDir ?? palettesDir(o), file = join(dir, parsed.palette.vendor + '.json'), tmp = file + '.tmp';
  mkdirSync(dir, { recursive: true });
  writeFileSync(tmp, JSON.stringify(parsed.palette, null, 2) + '\n');
  renameSync(tmp, file);
  return { palette: parsed.palette, warnings: parsed.warnings, skipped, kept: parsed.palette.colours.length, file };
}

/** Every valid palette in the config folder; unreadable or invalid files are reported in `problems`. */
export function loadPalettes(o: HaConfigOptions & { house?: string } = {}): { palettes: Palette[]; problems: string[] } {
  const user = loadPaletteDir(palettesDir(o));
  if (!o.house) return user;
  const own = loadPaletteDir(housePalettesDir(o.house));
  return { palettes: mergePalettes(own.palettes, user.palettes), problems: [...own.problems, ...user.problems] };
}

function loadPaletteDir(dir: string): { palettes: Palette[]; problems: string[] } {
  const palettes: Palette[] = [], problems: string[] = [];
  if (!existsSync(dir)) return { palettes, problems };
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const r = parsePalette(readFileSync(join(dir, f), 'utf8'));
    if (r.ok) palettes.push(r.palette); else problems.push(`${f}: ${formatIssues(r.errors).replace(/\n/g, '; ')}`);
  }
  return { palettes, problems };
}

export function removePalette(vendor: string, o: HaConfigOptions & { house?: string } = {}): boolean {
  if (!/^[a-z0-9_]+$/.test(vendor)) throw new PaletteCliError('vendor must be lowercase letters, digits and underscores');
  const file = join(o.house ? housePalettesDir(o.house) : palettesDir(o), vendor + '.json');
  if (!existsSync(file)) return false;
  rmSync(file);
  return true;
}

export const PALETTE_HELP = `usage:
  home-studio palette import <file|-> --vendor <id> [--house <house.yaml>] [--label TEXT] [--source TEXT] [--format csv|ase|gpl|json|text] [--json]
  home-studio palette list [--house <house.yaml>] [--json]
  home-studio palette search <query...> [--house <house.yaml>] [--limit N] [--json]
  home-studio palette remove <vendor> [--house <house.yaml>] [--json]
  home-studio palette template   (prints a CSV template: code,name,hex,ncs)
  home-studio palette drift <house.yaml> [--fix] [--json]
Palettes are stored in ~/.config/home-studio/palettes/<vendor>.json (HOME_STUDIO_CONFIG overrides the folder).
With --house <house.yaml> they are stored in, and read first from, the palettes/ folder beside the house file; a vendor there hides the same vendor in the config folder.
Formats (detected from the content and extension when --format is not given):
  csv   header row with code and hex (or r,g,b); optional name, ncs, lrv, collection. Comma, semicolon or tab.
  ase   Adobe Swatch Exchange, RGB swatches; "4638 Byge" becomes code 4638, name Byge; a group is the collection.
  text  one colour per line, e.g. "4638 BYGE | #657078 | S 6010-R90B" (an optional "LRV 12"); lines without a hex are skipped.
  gpl   GIMP palette: "R G B name" lines; the name splits into code and name like an .ase swatch.
  json  a home-studio-palette/1 file.
drift lists house materials whose colour differs from the palette hex of their paint code; --fix sets the palette colour with material.set.
Import replaces the vendor's file. Nothing is fetched from the web: bring your own file.`;

export interface PaletteIo { stdin?: () => Promise<Uint8Array>; log?: (s: string) => void; err?: (s: string) => void }

/** Returns the exit code. */
export async function runPalette(argv: string[], o: HaConfigOptions & PaletteIo = {}): Promise<number> {
  const log = o.log ?? ((s: string) => console.log(s)), err = o.err ?? ((s: string) => console.error(s));
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json' || argv[i] === '--help' || argv[i] === '--fix') opt[argv[i].slice(2)] = '';
    else if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[++i] ?? '';
    else pos.push(argv[i]);
  }
  const [sub, ...rest] = pos;
  const json = 'json' in opt;
  if (!sub || 'help' in opt) { log(PALETTE_HELP); return sub || 'help' in opt ? 0 : 1; }
  const fail = (m: string, extra: object = {}) => { if (json) log(JSON.stringify({ ok: false, error: m, ...extra })); else err(m); return 1; };
  const cfg = { dir: o.dir, env: o.env, house: opt.house || undefined };

  try {
    if (sub === 'import') {
      if (!rest[0]) return fail('palette import: give a file, or - for standard input');
      const fmt = opt.format as PaletteFormat | undefined;
      if (fmt && !['csv', 'ase', 'gpl', 'json', 'text'].includes(fmt)) return fail(`--format must be csv, ase, gpl, json or text, not "${fmt}"`);
      const bytes = rest[0] === '-' ? await (o.stdin ?? (async () => new Uint8Array(await Bun.stdin.arrayBuffer())))() : new Uint8Array(readFileSync(rest[0]));
      const r = importPalette(bytes, { dir: cfg.dir, env: cfg.env, outDir: cfg.house ? housePalettesDir(cfg.house) : undefined, vendor: opt.vendor, label: opt.label, source: opt.source, format: fmt, file: rest[0] === '-' ? undefined : rest[0] });
      if (json) log(JSON.stringify({ ok: true, vendor: r.palette.vendor, kept: r.kept, skipped: r.skipped, warnings: r.warnings, file: r.file }));
      else {
        for (const s of r.skipped) err(`skipped ${s.where}: ${s.reason}`);
        for (const w of r.warnings) err(`warning ${w.path}: ${w.message}`);
        log(`${r.palette.vendor}: kept ${r.kept} colours, skipped ${r.skipped.length}, ${r.warnings.length} warning(s) -> ${r.file}`);
      }
      return 0;
    }
    if (sub === 'template') { log(PALETTE_CSV_TEMPLATE.trimEnd()); return 0; }
    if (sub === 'list') {
      const { palettes, problems } = loadPalettes(cfg);
      if (json) log(JSON.stringify({ ok: true, palettes: palettes.map((p) => ({ vendor: p.vendor, label: p.label, source: p.source, colours: p.colours.length })), problems }));
      else {
        if (!palettes.length) log(`no palettes in ${palettesDir(cfg)}; import one with: palette import <file> --vendor <id>`);
        for (const p of palettes) log(`${p.vendor.padEnd(14)} ${String(p.colours.length).padStart(5)} colours  ${p.label ?? ''}`.trimEnd());
        for (const m of problems) err(`invalid palette ${m}`);
      }
      return 0;
    }
    if (sub === 'search') {
      if (!rest.length) return fail('palette search: give a query (name, code or NCS)');
      const limit = opt.limit ? Number(opt.limit) : 50;
      if (!Number.isInteger(limit) || limit < 1) return fail('--limit must be a positive whole number');
      const { palettes, problems } = loadPalettes(cfg);
      const all = searchPalettes(palettes, rest.join(' ')), hits = all.slice(0, limit);
      if (json) log(JSON.stringify({ ok: true, total: all.length, matches: hits.map((m) => ({ vendor: m.vendor, ...m.colour })), problems }));
      else {
        for (const m of hits) { const c = m.colour; log([m.vendor, c.code, c.hex, c.name ?? '', c.ncs ?? '', c.lrv !== undefined ? `LRV ${c.lrv}` : ''].filter((x, i) => i < 3 || x).join('  ')); }
        if (all.length > hits.length) log(`… ${all.length - hits.length} more (--limit)`);
        if (!all.length) log('no matches');
        for (const p of problems) err(`invalid palette ${p}`);
      }
      return 0;
    }
    if (sub === 'drift') {
      if (!rest[0]) return fail('palette drift: give a house file');
      const { readFile } = await import('node:fs/promises');
      const { stageCommands } = await import('../app/commands.ts');
      const { commitHouse } = await import('./commit.ts');
      const bytes = await readFile(rest[0]);
      const text = bytes.toString('utf8');
      const { palettes, problems } = loadPalettes({ ...cfg, house: rest[0] });   // the house's own palettes/ first
      const { HouseDocument } = await import('../core/index.ts');
      const drift = paletteDrift((HouseDocument.parse(text).raw() as any).materials, palettes);
      let fixed = false;
      if (drift.length && 'fix' in opt) {
        const next = stageCommands(text, drift.map((d) => ({ op: 'material.set', id: d.id, color: d.hex })) as any, false);
        await commitHouse(rest[0], bytes, next.document.toString());
        fixed = true;
      }
      if (json) log(JSON.stringify({ ok: true, drift, fixed, problems }));
      else {
        for (const d of drift) log(`${d.id}: colour ${d.color}, palette ${d.vendor} ${d.code} is ${d.hex}${fixed ? ' (updated)' : ''}`);
        if (!drift.length) log('no palette drift');
        else if (!fixed) log(`${drift.length} material(s) differ from their palette; run again with --fix to update the colour`);
        for (const p of problems) err(`invalid palette ${p}`);
      }
      return 0;
    }
    if (sub === 'remove') {
      if (!rest[0]) return fail('palette remove: give a vendor id');
      if (!removePalette(rest[0], cfg)) return fail(`no palette "${rest[0]}" in ${cfg.house ? housePalettesDir(cfg.house) : palettesDir(cfg)}`);
      if (json) log(JSON.stringify({ ok: true, removed: rest[0] })); else log(`removed ${rest[0]}`);
      return 0;
    }
    return fail(`unknown palette command "${sub}"\n${PALETTE_HELP}`);
  } catch (e) {
    if (e instanceof PaletteCliError) return fail(e.message, { issues: e.issues });
    return fail(e instanceof Error ? e.message : String(e));
  }
}
