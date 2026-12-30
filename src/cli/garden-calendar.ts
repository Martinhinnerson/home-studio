// home-studio garden calendar|gaps <house.yaml> [--bed <name|uid>] [--json]: the garden's year in thirds of a month and
// the stretches when nothing flowers or is worth a look, and the peaks when nearly everything does (#1014). Read only. The working out is src/core/garden-calendar.ts.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { calendarGaps, calendarPeaks, calendarText, CHART_KINDS, gapsText, gardenCalendar, rowStrip, type CalendarBed, type CalendarGap, type CalendarPeak, type CalendarRow, type CalendarSummary, type GardenCalendar } from '../core/garden-calendar.ts';
import { formatThird, type Period } from '../core/garden-plants.ts';
import { loadHouse } from '../core/index.ts';
import { loadPlants } from '../io/garden-plants-load.ts';

export const CALENDAR_HELP = `usage: home-studio garden calendar <house.yaml> [--bed <name|uid>] [--json]
       home-studio garden gaps     <house.yaml> [--json]
calendar: the garden's year, one line per plant with 36 characters, one for each third of a month from early January
(* in bloom, o berries, a autumn colour, f leaves, w winter interest, . nothing), grouped by drawn bed; what stands in no
bed is "elsewhere in the garden". Under each bed and for the whole garden: how many plants are in bloom, and how many
offer anything, in each third (. none, 1-9, + more), the gaps and the peak. --bed: one bed only, by its uid or name.
gaps: the stretches of at least two thirds (about three weeks) when a bed, or the whole garden, has nothing in bloom
(looked for from April to September) or nothing at all to look at (April to October), and whether there is anything in
winter (November to February), one plain sentence each. A stretch with nothing at all is said once, not also as no bloom.
March is in neither question: early flowers are a bonus and their lack is no gap.
Beside the gaps, both say when a bed or the garden peaks: at least 3 plants and 60% of those that flower are in bloom at
the same time, for at most three months, while the same bed has a stretch from April to September with nothing in bloom;
or at least 3 plants and 80% do all their flowering within two months. At most one peak a bed, the fullest.
A plant that is not in library/plants keeps its line (????) and is listed as unknown; it is not counted. A thing in a
planned part of the house, or with a planting date after today, counts and is marked "not planted yet".
PERIODS ARE FOR GROWING ZONE 3, the zone the plant library is written for; they are not yet moved to the plot's own zone
(site.climate), and every output says so. Nothing is changed.
--json: {version, reference: {zone, site_zone, differs, note}, beds: [{bed, name, rows: [{plant, known, names, type,
count, cultivars, planned, strip, bloom|foliage|autumn|berries|winter: {periods: [[from, to]], colours, what, guessed},
things: [{uid, src, kind, name, cultivar, planted, count, planned, future}]}], summary: {plants, bloom, interest}, gaps, peaks}],
garden: {plants, bloom, interest}, gaps: [{bed, name, kind: bloom|interest|winter, from, to, thirds, text}],
peaks: [{bed, name, kind: together|span, from, to, thirds, plants: [id], of, gap: {from, to}|null, text}], unknown,
planted, unnamed}; thirds are written may-3 (late May); bloom and interest are 36 counts. gaps --json: {version, reference,
gaps, peaks, unknown}, every bed's and the garden's in one list.
Exit codes: 0 done, 1 wrong usage, 2 the house or the plant library cannot be read, 4 no such bed.`;

const span = (p: Period) => [formatThird(p[0]), formatThird(p[1])];
const gapJson = (g: CalendarGap) => ({ ...g, from: formatThird(g.from), to: formatThird(g.to) });
const peakJson = (p: CalendarPeak) => ({ ...p, from: formatThird(p.from), to: formatThird(p.to), gap: p.gap && { from: formatThird(p.gap.from), to: formatThird(p.gap.to) } });
const rowJson = (r: CalendarRow) => ({
  plant: r.plant, known: r.known, names: r.names, type: r.type, count: r.count, cultivars: r.cultivars, planned: r.planned,
  strip: r.known ? rowStrip(r) : null,
  ...Object.fromEntries(CHART_KINDS.flatMap((k) => { const l = r.lanes[k]; return l ? [[k, { periods: l.periods.map(span), colours: l.colours, ...(l.what ? { what: l.what } : {}), guessed: l.guessed }]] : []; })),
  things: r.things,
});
const bedJson = (b: CalendarBed) => ({ bed: b.bed, name: b.name, rows: b.rows.map(rowJson), summary: b.summary as CalendarSummary, gaps: b.gaps.map(gapJson), peaks: b.peaks.map(peakJson) });
/** The calendar as the CLI prints it with --json. */
export const calendarJson = (cal: GardenCalendar) => ({ version: 1, reference: cal.reference, beds: cal.beds.map(bedJson), garden: cal.garden, gaps: cal.gaps.map(gapJson), peaks: cal.peaks.map(peakJson), unknown: cal.unknown, planted: cal.planted, unnamed: cal.unnamed });

export async function runGardenCalendar(argv: string[]): Promise<number> {
  const usage = (why?: string) => { console.error(why ? `${why}\n${CALENDAR_HELP}` : CALENDAR_HELP); return 1; };
  let json = false, bed: string | undefined;
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') json = true;
    else if (a === '--bed') { bed = argv[++i]; if (bed === undefined) return usage('--bed needs a bed: its uid or name'); }
    else if (a.startsWith('--bed=')) bed = a.slice(6);
    else if (a.startsWith('-')) return usage(`unknown option ${a}`);
    else words.push(a);
  }
  const [what, path, ...more] = words;
  if ((what !== 'calendar' && what !== 'gaps') || !path || more.length) return usage();
  if (what === 'gaps' && bed !== undefined) return usage('gaps has no --bed: it lists every bed and the whole garden');
  const file = resolve(path);
  let house, plants;
  try { house = loadHouse(await readFile(file, 'utf8'), { dir: dirname(file), lenient: true }).house; }
  catch (e) { console.error(`${file}: ${e instanceof Error ? e.message : e}`); return 2; }
  try { plants = loadPlants(); } catch (e) { console.error(`the plant library cannot be read:\n${e instanceof Error ? e.message : e}`); return 2; }
  const today = new Date().toISOString().slice(0, 10);
  const cal = gardenCalendar(house, plants, { today, bed });
  if (bed !== undefined && !cal.beds.length) {
    const all = gardenCalendar(house, plants, { today }).beds.filter((b) => b.bed !== null);
    console.error(`no bed with a named plant is called '${bed}'` + (all.length ? `; there ${all.length === 1 ? 'is' : 'are'}: ${all.map((b) => `${b.name} (${b.bed})`).join(', ')}` : '; no bed of this garden has a named plant'));
    return 4;
  }
  if (what === 'gaps') console.log(json ? JSON.stringify({ version: 1, reference: cal.reference, gaps: calendarGaps(cal).map(gapJson), peaks: calendarPeaks(cal).map(peakJson), unknown: cal.unknown }, null, 1) : gapsText(cal));
  else console.log(json ? JSON.stringify(calendarJson(cal), null, 1) : calendarText(cal));
  return 0;
}
