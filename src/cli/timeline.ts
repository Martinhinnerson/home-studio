// home-studio timeline <house.yaml> [--at DATE [-o plan.svg|png|glb]] [--json]   (Q6, #328)
// The dated physical timeline: built, past changes, devices, future phases; and the house at a date, drawn or built.
// Logic: core/timeline.ts. Writes only the -o file (and, for `built` and `mark`, the house file or the alternative).
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HouseDocument } from '../core/index.ts';
import { AltError, stringifyAlt } from '../core/alternatives.ts';
import { houseAt, PHASE_STATUSES, timelineDate, timelineEvents, TimelineError, type HouseAt, type PhaseStatus, type TimelinePhase } from '../core/timeline.ts';
import { altPath, altText, listAlts, loadAlt } from './alt.ts';
import { commitHouse } from './commit.ts';

const HELP = `usage: home-studio timeline <house.yaml> [--json]          dated events: built, changes, devices, phases
       home-studio timeline <house.yaml> --at YYYY[-MM[-DD]] [-o plan.svg|.png|.glb] [--floor F] [--json]
       home-studio timeline <house.yaml> built YYYY[-MM[-DD]]
       home-studio timeline <house.yaml> mark <alt> --status done|scheduled|approved|proposed [--date D|--planned D]
--at: the house as it was or will be (done alternatives after it taken back, devices then in place, planned phases up
to it taken on; proposals dashed). Unknowns are listed, never guessed. Nothing but -o is written.`;

/** The alternatives on the timeline (those with a status), as core/timeline needs them. */
export async function timelinePhases(house: string): Promise<TimelinePhase[]> {
  const out: TimelinePhase[] = [];
  for (const { name } of (await listAlts(house)).alternatives) {
    const a = await loadAlt(house, name);
    if (!a.status) continue;
    out.push({ name, status: a.status, date: a.date != null ? String(a.date) : undefined, planned: a.planned != null ? String(a.planned) : undefined, base: a.base.text, text: altText(a) });
  }
  return out;
}

export async function timelineAt(house: string, at: string): Promise<HouseAt> {
  return houseAt(await readFile(house, 'utf8'), await timelinePhases(house), at, { dir: dirname(house) });
}

async function render(file: string, t: HouseAt, out: string, floor?: string): Promise<string> {
  const ext = extname(out).toLowerCase();
  if (ext === '.glb') {
    const { build, writeHouseGlb } = await import('../build.ts'), { exportReader } = await import('../io/project.ts');
    const lib = resolve(dirname(fileURLToPath(import.meta.url)), '../../library'), dir = dirname(file);
    const read = async (p: string) => new Uint8Array(await readFile(p.startsWith('library:') ? join(lib, p.slice(8)) : resolve(dir, p)));
    const r = await build(t.house, { readFile: exportReader(file, read), register: null });
    await writeFile(out, writeHouseGlb(r));
    return `3D preview at ${t.at} -> ${out}`;
  }
  if (ext !== '.svg' && ext !== '.png') throw new TimelineError(`-o: a .svg, .png or .glb file, not '${ext || out}'`);
  const { drawingSvg } = await import('../export/drawing.ts');
  const proposed = t.applied.length ? { view: 'proposed' as const, marks: t.added, proposals: t.proposals } : undefined;
  const note = `At ${t.at}${t.applied.length ? ` · planned: ${t.applied.map((a) => a.alt).join(', ')}` : ''}${t.undone.length ? ` · before ${t.undone.join(', ')}` : ''}`;
  const d = drawingSvg(t.house, { floor, phase: proposed, note, date: t.at });
  if (ext === '.svg') await writeFile(out, d.svg);
  else {
    const { findFont, rasterise } = await import('./render-plan.ts');
    await writeFile(out, await rasterise(d.svg, Math.round(d.width / 25.4 * 150), findFont()));
  }
  return `plan of ${d.floor} at ${t.at} -> ${out}`;
}

export async function runTimeline(argv: string[]): Promise<number> {
  const pos: string[] = [], opt: Record<string, string> = {};
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { console.log(HELP); return 0; }
    if (a === '--json') json = true;
    else if (a === '-o') opt.out = argv[++i] ?? '';
    else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i] ?? '';
    else pos.push(a);
  }
  if (!pos[0]) { console.error(HELP); return 1; }
  const file = resolve(pos[0]);
  try {
    if (pos[1] === 'built') {
      const d = timelineDate(pos[2], 'built'), bytes = await readFile(file), doc = HouseDocument.parse(bytes.toString('utf8'));
      doc.set(['timeline', 'built'], d);
      await commitHouse(file, bytes, doc.toString());
      console.log(`built ${d}`);
      return 0;
    }
    if (pos[1] === 'mark') {
      const a = await loadAlt(file, pos[2] ?? ''), s = opt.status as PhaseStatus;
      if (!PHASE_STATUSES.includes(s)) throw new TimelineError(`--status: ${PHASE_STATUSES.join(', ')}`);
      if (s === 'done' && !opt.date) throw new TimelineError('--status done: give --date (when it was built)');
      a.status = s;
      if (opt.date) a.date = timelineDate(opt.date); else delete a.date;
      if (opt.planned) a.planned = timelineDate(opt.planned, 'planned'); else if (s === 'done') delete a.planned;
      await writeFile(altPath(file, a.name), stringifyAlt(a));
      console.log(`${a.name}: ${s}${a.date ? ` ${a.date}` : ''}${a.planned ? `, planned ${a.planned}` : ''}`);
      return 0;
    }
    if (pos[1]) { console.error(HELP); return 1; }
    if (!opt.at) {
      const ev = timelineEvents(await readFile(file, 'utf8'), await timelinePhases(file));
      if (json) console.log(JSON.stringify({ events: ev }, null, 1));
      else for (const e of ev) console.log(`${(e.date ?? '?').padEnd(10)}  ${e.status === 'done' ? '' : `[${e.status}] `}${e.what}`);
      return 0;
    }
    const t = await timelineAt(file, opt.at);
    if (!t.exists) { console.error(`${t.at}: before the house was built (${t.built})`); return 2; }
    const msg = opt.out ? await render(file, t, resolve(opt.out), opt.floor) : '';
    if (json) console.log(JSON.stringify({ at: t.at, built: t.built, undone: t.undone, applied: t.applied, added: t.added, removed: t.removed, tags: t.tags, unknowns: t.unknowns, ...(opt.out ? { out: resolve(opt.out) } : {}) }, null, 1));
    else {
      console.log(`${t.at}: ${t.undone.length ? `before ${t.undone.join(', ')}` : 'as built and recorded'}${t.applied.length ? `; planned: ${t.applied.map((a) => `${a.alt} (${a.status} ${a.planned})`).join(', ')}` : ''}`);
      for (const u of t.unknowns) console.log(`unknown: ${u.what}`);
      if (msg) console.log(msg);
    }
    return 0;
  } catch (e) {
    if (e instanceof TimelineError || e instanceof AltError) { console.error((e as Error).message); return 2; }
    throw e;
  }
}
