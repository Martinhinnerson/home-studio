// home-studio handbook <house> -o DIR [--pdf FILE] [--copy owner|contractor] [--sections a,b] [--address TEXT]  (Q7, #329)
// The house handbook as an offline HTML folder (index.html, a page per section, relative links only) and one PDF.
// The contractor copy goes through redact() (src/export/handbook.ts, CONTRACTOR_RULES).
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { parseRecords, type Records } from '../core/records.ts';
import { openProject, privateMatch } from '../io/project.ts';
import { handbook, handbookHtml, handbookPdf, redact, SECTION_IDS, type Copy, type SectionId } from '../export/handbook.ts';
import type { Renovation } from '../core/renovation.ts';

const HELP = `usage: home-studio handbook <house> -o DIR [--pdf FILE] [--copy owner|contractor] [--sections plans,rooms,...] [--address TEXT] [--date D]
The house handbook: plans, rooms and finishes, devices, maintenance, renovation, electrical, materials, photos.
DIR gets an offline HTML folder (open index.html); --pdf one PDF. --copy contractor (default owner) leaves out the
address, people, HA entity ids, network details, codes, security devices' details, private/ files and notes.
Records: only name, model, maker, size, manuals, installed unless --include-private (owner copy: serial, price, warranty, notes).
The address: --address, else the house file's _address or project.yaml's address.`;

export async function runHandbook(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--include-private') opt['include-private'] = '1';
    else if (a === '-o') opt.out = argv[++i] ?? '';
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (!pos[0] || (!opt.out && !opt.pdf)) { console.error(HELP); return 1; }
  const copy = (opt.copy ?? 'owner') as Copy;
  if (copy !== 'owner' && copy !== 'contractor') { console.error('--copy: owner or contractor'); return 1; }
  if (copy === 'contractor' && opt['include-private']) { console.error('--include-private is for the owner copy only'); return 1; }
  const sections = opt.sections ? opt.sections.split(',').map((s) => s.trim()).filter(Boolean) : [...SECTION_IDS];
  const bad = sections.filter((s) => !(SECTION_IDS as readonly string[]).includes(s));
  if (bad.length) { console.error(`--sections: unknown ${bad.join(', ')} (${SECTION_IDS.join(', ')})`); return 1; }

  const project = openProject(resolve(pos[0]));
  const file = project.housePath, dir = dirname(file);
  let loaded;
  try { loaded = loadHouse(await readFile(file, 'utf8'), { dir, lenient: true }); }
  catch (e) { console.error(`${file}: ${(e as Error).message}`); return 2; }
  if (loaded.problems.length) { console.error(`${file}: ${problemText(loaded.problems)}`); return 2; }
  const raw = loaded.document.raw() as any;

  let records: Records = {};
  if (existsSync(project.paths.records)) {
    try { records = parseRecords(await readFile(project.paths.records, 'utf8')).records; }
    catch (e) { console.error(`${project.paths.records}: ${(e as Error).message}`); return 2; }
  }
  const renovations: { name: string; r: Renovation }[] = [];
  if (sections.includes('renovation') && existsSync(project.paths.alts)) {
    const { listAlts } = await import('./alt.ts'), { renovationFor } = await import('./renovation.ts');
    for (const a of (await listAlts(file)).alternatives) {
      if (a.adopted) continue;
      try { renovations.push({ name: a.name, r: await renovationFor(file, a.name) }); }
      catch (e) { console.error(`renovation ${a.name}: left out (${(e as Error).message})`); }
    }
  }
  let address = opt.address ?? (typeof raw._address === 'string' ? raw._address : undefined);
  if (!address && project.manifest && typeof project.manifest.address === 'string') address = project.manifest.address;
  const resolveFile = (p: string) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(p)) return null;
    const abs = resolve(dir, p);
    try { if (!statSync(abs).isFile()) return null; } catch { return null; }
    const why = privateMatch(project, abs);
    if (why === 'outside') return null;        // never a file from outside the project, in either copy
    return { abs, private: why !== null };
  };

  const full = handbook({ house: loaded.house, raw, records, includePrivate: copy === 'owner' && 'include-private' in opt, renovations, sections: sections as SectionId[], address, date: opt.date, resolveFile });
  const hb = copy === 'contractor' ? redact(full) : full;

  if (opt.out) {
    const out = resolve(opt.out), html = handbookHtml(hb);
    for (const [rel, text] of html.files) { await mkdir(dirname(join(out, rel)), { recursive: true }); await writeFile(join(out, rel), text); }
    for (const c of html.copies) { await mkdir(dirname(join(out, c.to)), { recursive: true }); await copyFile(c.from, join(out, c.to)); }
    console.log(`html: ${html.files.size + html.copies.length} files -> ${join(out, 'index.html')}`);
  }
  if (opt.pdf) { await mkdir(dirname(resolve(opt.pdf)), { recursive: true }); await writeFile(resolve(opt.pdf), handbookPdf(hb)); console.log(`pdf -> ${resolve(opt.pdf)}`); }
  console.log(`${copy} copy: ${hb.sections.map((s) => s.id).join(', ')}${hb.redactions ? `; removed ${hb.redactions.map((r) => `${r.rule} ${r.removed}`).join(', ')}` : ''}`);
  return 0;
}
