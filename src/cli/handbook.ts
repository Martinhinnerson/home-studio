// home-studio handbook <house> -o DIR [--pdf FILE] [--copy owner|contractor] [--sections a,b] [--lang en|sv] [--costs]  (Q7, #329)
// The house handbook as an offline HTML folder (index.html, a page per section, relative links only) and one PDF.
// The contractor copy goes through redact() (src/export/handbook.ts, CONTRACTOR_RULES).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadHouse, problemText } from '../core/index.ts';
import { parseRecords, type Records } from '../core/records.ts';
import { openProject, privateMatch } from '../io/project.ts';
import { savePdf } from './pdf-fonts.ts';
import { contractorRules, handbook, handbookHtml, handbookPages, redact, SECTION_IDS, type Copy, type RenovationInput, type SectionId } from '../export/handbook.ts';
import { readyFiles } from '../export/handbook-files.ts';

const HELP = `usage: home-studio handbook <house> -o DIR [--pdf FILE] [--copy owner|contractor] [--sections plans,rooms,...] [--address TEXT] [--date D] [--lang en|sv] [--costs]
The house handbook: plans, rooms and finishes, devices, maintenance, renovation, electrical, materials, costs, photos.
DIR gets an offline HTML folder (open index.html); --pdf one PDF. --copy contractor (default owner) leaves out the
address, people, HA entity ids, network details, codes, security devices' details, private/ files, notes and the
cost schedule (--costs puts the schedule in: the house file's own prices).
Records: only name, model, maker, size, manuals, installed unless --include-private (owner copy: serial, price, warranty,
notes, and what is marked private: an element's info.private, a record's private).
The PDF's pictures are scaled to 1600 px JPEG; neither format carries a picture's position or camera data.
--lang: the handbook's language (default en), the words on the drawings included.
The address: --address, else the house file's _address or project.yaml's address.`;

export async function runHandbook(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--include-private') opt['include-private'] = '1';
    else if (a === '--costs') opt.costs = '1';
    else if (a === '-o') opt.out = argv[++i] ?? '';
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (!pos[0] || (!opt.out && !opt.pdf)) { console.error(HELP); return 1; }
  const copy = (opt.copy ?? 'owner') as Copy;
  if (copy !== 'owner' && copy !== 'contractor') { console.error('--copy: owner or contractor'); return 1; }
  if (copy === 'contractor' && opt['include-private']) { console.error('--include-private is for the owner copy only'); return 1; }
  const lang = opt.lang ?? 'en';
  if (lang !== 'en' && lang !== 'sv') { console.error('--lang: en or sv'); return 1; }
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
  const renovations: RenovationInput[] = [];
  if ((sections.includes('renovation') || sections.includes('costs')) && existsSync(project.paths.alts)) {
    const { listAlts, loadAlt } = await import('./alt.ts'), { phaseTexts } = await import('./renovation.ts'), { renovation } = await import('../core/renovation.ts');
    for (const a of (await listAlts(file)).alternatives) {
      if (a.adopted) continue;
      try {
        const t = await phaseTexts(file, a.name), after = loadHouse(t.proposed, { dir, lenient: true });
        renovations.push({ name: a.name, r: renovation(t.existing, t.proposed, { dir }), proposed: { house: after.house, raw: after.document.raw() }, costs: (await loadAlt(file, a.name)).costs });
      }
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

  const full = handbook({ house: loaded.house, raw, records, includePrivate: copy === 'owner' && 'include-private' in opt, renovations, sections: sections as SectionId[], address, date: opt.date, lang, resolveFile });
  const hb = copy === 'contractor' ? redact(full, contractorRules('costs' in opt)) : full;
  const read = async (from: string) => { try { return new Uint8Array(await readFile(from)); } catch { return 'missing' as const; } };
  const failed = new Map<string, string>();

  if (opt.out) {
    const out = resolve(opt.out), web = await readyFiles(hb, 'html', read), html = handbookHtml(web.hb);
    for (const [rel, text] of html.files) { await mkdir(dirname(join(out, rel)), { recursive: true }); await writeFile(join(out, rel), text); }
    for (const c of html.copies) { await mkdir(dirname(join(out, c.to)), { recursive: true }); await writeFile(join(out, c.to), web.files.get(c.from)!); }
    for (const f of web.failed) failed.set(f.name, f.why);
    console.log(`html: ${html.files.size + html.copies.length} files -> ${join(out, 'index.html')}`);
  }
  if (opt.pdf) {
    const { recodePicture } = await import('./picture-recode.ts'), pdf = await readyFiles(hb, 'pdf', read, recodePicture);
    await mkdir(dirname(resolve(opt.pdf)), { recursive: true });
    const made = handbookPages(pdf.hb, pdf.pictures);
    await savePdf(resolve(opt.pdf), made.svgs, made.title);
    for (const f of pdf.failed) failed.set(f.name, f.why);
    console.log(`pdf -> ${resolve(opt.pdf)}`);
  }
  for (const [name, why] of failed) console.log(`picture not included: ${name} (${why})`);
  console.log(`${copy} copy: ${hb.sections.map((s) => s.id).join(', ')}${hb.redactions ? `; removed ${hb.redactions.map((r) => `${r.rule} ${r.removed}`).join(', ')}` : ''}`);
  return 0;
}
