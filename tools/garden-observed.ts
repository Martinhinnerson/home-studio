#!/usr/bin/env bun
// Makes library/plants-observed/flowering.json (#1022): when plants are reported in flower and in fruit in Sweden, per
// species and latitude band, from Artportalen's records on GBIF. RUN BY HAND, never at run time and never in a test.
//
//   bun tools/garden-observed.ts --fetch <dir>      ask GBIF and keep every answer as a file in <dir> (goes on where it stopped)
//   bun tools/garden-observed.ts --from <dir>       make the table from the files in <dir>, with no network
//   options: --species <file> (default tools/garden-observed-species.txt), --out <file>, --min <records> (default 20),
//   --workers <1 to 8> requests at a time when fetching (default 3; about 14 requests a species). GBIF limits how fast
//   one client may ask: with 6 at a time it went well, a second program asking beside it was told to slow down. The
//   tool waits and tries again when it is told so; run one fetch at a time.
//
// <dir> must be outside the repository: the answers are other people's data and are not committed. Nothing in them is
// run; they are read as JSON only. The requests name a species, Sweden and a whole band of latitude, never a place,
// and carry a general client name. No account is needed: each request asks the occurrence search for a count of
// records per day of the year (facet=startDayOfYear, limit=0), so no record is downloaded at all.
// docs/garden-observed.md: what the table is and how to refresh it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkObservedTable, dayPercentiles, formatDay, observedKey, OBSERVED_FORMAT, OBSERVED_STAGES, type ObservedCell, type ObservedSource, type ObservedSpecies, type ObservedTable } from '../src/core/garden-observed.ts';
import { readPlants } from '../src/io/garden-plants-load.ts';

export const TOOL = 'tools/garden-observed.ts 1';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.gbif.org/v1';
const CLIENT = 'garden-observed-import/1 (open source garden tool)';
const ARTPORTALEN = '38b4c89f-584c-41bb-bd8f-cd1def33e92f';   // https://doi.org/10.15468/kllkyl
const DYNTAXA = 'de8934f4-a136-481c-a87a-b0b202b80a31';       // https://doi.org/10.15468/j43wfc
const BACKBONE = 'd7dddbf4-2cf0-4f39-9b2a-bb099caae36c';      // https://doi.org/10.48580/d477p
const DATASETS = { artportalen: ARTPORTALEN, dyntaxa: DYNTAXA, backbone: BACKBONE };

// Latitude bands, south to north. They follow how the Swedish season moves, in pieces large enough to hold records:
// 55-57 Skåne, Blekinge, south Halland and Småland's coast; 57-58.5 the rest of Götaland with Gotland and Göteborg;
// 58.5-60.5 Mälardalen and south Svealand, the band of reference zone 3 that plant files are written for (and the band
// the research measured, docs/garden-data-sources.md); 60.5-63 Dalarna to Medelpad; 63-66 the Norrland coast to Luleå;
// 66-69.1 north of the Arctic Circle to the northern tip. Height above the sea and coast against inland are not
// separated: within a band the mountains are weeks later than the coast.
export const BANDS: [number, number][] = [[55, 57], [57, 58.5], [58.5, 60.5], [60.5, 63], [63, 66], [66, 69.1]];
// Below 20 records nothing is written. With 20 the 10th and 90th percentile are the 2nd and the 18th record, so each
// end of the window rests on at least two reports and one odd record (a forced branch, a wrong date) cannot set it.
// The count is kept beside every window, so a reader can ask for more.
export const MIN_RECORDS = 20;
const LIFE_STAGE = { flowering: 'Flowering', fruiting: 'Fruiting' } as const;

interface Wanted { name: string; key: string; test: boolean; library: string[] }

/** The names of a species file: one a line, `#` starts a comment, `| test` marks a test plant. */
export function parseSpeciesList(text: string): { name: string; test: boolean }[] {
  return text.split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean).map((l) => {
    const [name, ...tags] = l.split('|').map((s) => s.trim());
    return { name: name!, test: tags.includes('test') };
  });
}

/** What to ask for: the species file and what the plant library holds (a cultivar as its species, a genus as itself). */
function wanted(speciesFile: string): Wanted[] {
  const by = new Map<string, Wanted>();
  const add = (name: string, test: boolean, plant?: string) => {
    const key = observedKey(name), w = by.get(key) ?? { name, key, test: false, library: [] };
    w.test ||= test; if (plant) w.library.push(plant);
    by.set(key, w);
  };
  for (const s of parseSpeciesList(readFileSync(speciesFile, 'utf8'))) add(s.name, s.test);
  for (const p of readPlants().plants) {
    const full = p.names.scientific;
    const bare = full.replace(/'[^']*'|‘[^’]*’|"[^"]*"/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    const words = bare.split(' ').filter((w) => w !== '×');
    // a group with no species in its name (floribunda roses) is not a taxon that has records: nothing to ask for
    if (words.length >= 2 || bare === full.trim()) add(bare, false, p.id);
  }
  return [...by.values()];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let asked = 0;
/** One GET, kept as a file; a file that is there is not asked for again. Waits and tries again when told to slow down. */
async function keep(file: string, url: string): Promise<void> {
  if (existsSync(file)) return;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': CLIENT, Accept: 'application/json' } });
    const text = res.ok ? await res.text() : '';
    // GBIF's "too many requests" is a JSON list: only a JSON object is an answer worth keeping
    const good = res.ok && (() => { try { const v = JSON.parse(text); return typeof v === 'object' && v !== null && !Array.isArray(v); } catch { return false; } })();
    if (good) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); asked++; await sleep(120); return; }
    if ((res.ok || res.status === 429 || res.status >= 500) && attempt < 6) { await sleep(Number(res.headers.get('retry-after') ?? 0) * 1000 || 2000 * 2 ** attempt); continue; }
    throw new Error(`${res.status} ${res.statusText}: ${url}`);
  }
}
const read = (file: string): any => JSON.parse(readFileSync(file, 'utf8'));
async function inTurn<T>(items: T[], workers: number, f: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: workers }, async () => { while (next < items.length) await f(items[next++]!); }));
}

const paths = (dir: string, key: string) => ({
  match: join(dir, 'match', `${key}.json`),
  names: join(dir, 'names', `${key}.json`),
  days: (stage: string, band: number) => join(dir, stage, `${key}.${band}.json`),
});
/** The taxon a name was matched to in the GBIF backbone: a species or a genus, by an exact match only (a synonym goes
 *  to its accepted name). When the backbone holds the name twice (Hosta is two genera) it answers with the names to
 *  choose between: the accepted plant one it trusts most is taken, and `among` says that there was a choice. */
function taxon(match: any): { key: number; rank: 'species' | 'genus'; among: number } | undefined {
  const fits = (m: any) => m && m.matchType === 'EXACT' && m.kingdom === 'Plantae' && typeof (m.acceptedUsageKey ?? m.usageKey) === 'number';
  const rest: any[] = (match?.alternatives ?? []).filter((m: any) => fits(m) && m.status === 'ACCEPTED').sort((a: any, b: any) => (b.confidence ?? 0) - (a.confidence ?? 0));
  const m = fits(match) ? match : rest[0];
  if (!m) return undefined;
  return { key: m.acceptedUsageKey ?? m.usageKey, rank: m.rank === 'GENUS' ? 'genus' : 'species', among: fits(match) ? 1 : rest.length };
}

async function fetchAll(dir: string, list: Wanted[], workers: number): Promise<void> {
  mkdirSync(dir, { recursive: true });
  for (const [id, key] of Object.entries(DATASETS)) await keep(join(dir, `dataset-${id}.json`), `${API}/dataset/${key}`);
  const stamp = join(dir, 'fetched.json');
  if (!existsSync(stamp)) writeFileSync(stamp, JSON.stringify({ started: new Date().toISOString().slice(0, 10), client: CLIENT, api: API }));
  let done = 0;
  await inTurn(list, workers, async (w) => {
    const p = paths(dir, w.key);
    await keep(p.match, `${API}/species/match?kingdom=Plantae&strict=true&verbose=true&name=${encodeURIComponent(w.name)}`);
    const t = taxon(read(p.match));
    if (t) {
      await keep(p.names, `${API}/species/${t.key}/vernacularNames?limit=1000`);
      for (const stage of OBSERVED_STAGES) for (let b = 0; b < BANDS.length; b++) {
        // decimalLatitude takes a closed range: the upper end is lowered a hair so that no record is in two bands
        const q = `datasetKey=${ARTPORTALEN}&country=SE&lifeStage=${LIFE_STAGE[stage]}&taxonKey=${t.key}&decimalLatitude=${BANDS[b]![0]},${BANDS[b]![1] - 0.00001}&facet=startDayOfYear&facetLimit=400&limit=0`;
        await keep(p.days(stage, b), `${API}/occurrence/search?${q}`);
      }
    }
    if (++done % 25 === 0) console.error(`${done}/${list.length} species, ${asked} requests`);
  });
  console.error(`fetched: ${list.length} species, ${asked} new requests, in ${dir}`);
}

/** Records per day of the year from one kept answer, and how many there were. */
function perDay(answer: any): { days: number[]; count: number } {
  const days = new Array<number>(367).fill(0);
  const facet = (answer.facets ?? []).find((f: any) => f.field === 'START_DAY_OF_YEAR');
  for (const c of facet?.counts ?? []) { const d = Number(c.name); if (Number.isInteger(d) && d >= 1 && d <= 366) days[d] = Number(c.count) || 0; }
  return { days, count: Number(answer.count) || 0 };
}
/** The Swedish name Dyntaxa prefers. */
function swedishName(answer: any): string | undefined {
  const mine = (answer?.results ?? []).filter((r: any) => r.language === 'swe' && /dyntaxa/i.test(r.source ?? '') && typeof r.vernacularName === 'string');
  const best = mine.find((r: any) => r.preferred) ?? mine[0];
  return best ? String(best.vernacularName).trim() : undefined;
}
function source(dir: string, id: keyof typeof DATASETS, used_for: string, accessed: string): ObservedSource {
  const d = read(join(dir, `dataset-${id}.json`));
  const licences: Record<string, string> = {
    'http://creativecommons.org/publicdomain/zero/1.0/legalcode': 'CC0 1.0',
    'http://creativecommons.org/licenses/by/4.0/legalcode': 'CC BY 4.0',
  };
  const licence = licences[d.license];
  if (!licence) throw new Error(`${id}: the licence ${d.license} is not one this table may be made from`);
  return { id, name: d.title, url: `https://doi.org/${d.doi}`, licence, licence_url: d.license, citation: String(d.citation?.text ?? '').replace(/accessed via GBIF\.org on \d{4}-\d{2}-\d{2}/, `accessed via GBIF.org on ${accessed}`), accessed, used_for };
}

function build(dir: string, list: Wanted[], min: number): { table: ObservedTable; report: string } {
  const accessed = read(join(dir, 'fetched.json')).started as string;
  const species: Record<string, ObservedSpecies> = {}, notCovered: string[] = [], unmatched: string[] = [], report: string[] = [];
  const totals = new Map<string, number>();
  for (const w of [...list].sort((a, b) => (a.key < b.key ? -1 : 1))) {
    const p = paths(dir, w.key);
    if (!existsSync(p.match)) throw new Error(`${p.match} is missing: run --fetch ${dir} first`);
    const t = taxon(read(p.match));
    if (!t) { unmatched.push(w.name); notCovered.push(w.key); totals.set(w.key, 0); continue; }
    if (t.among > 1) report.push(`${w.name}: the backbone has ${t.among} taxa of this name, key ${t.key} was taken`);
    const row: ObservedSpecies = { name: w.name, gbif: t.key, rank: t.rank, flowering: [] };
    const sv = existsSync(p.names) ? swedishName(read(p.names)) : undefined;
    if (sv) row.sv = sv;
    let any = false, total = 0;
    for (const stage of OBSERVED_STAGES) {
      const cells = BANDS.map((_, b): ObservedCell | null => {
        const { days, count } = perDay(read(p.days(stage, b)));
        if (stage === 'flowering') total += count;
        const at = dayPercentiles(days);
        // the count is of the records that have a day: a record with only a year or a month has none
        return at && at.n >= min ? [at.n, at.p10, at.p50, at.p90] : null;
      });
      if (stage === 'flowering') row.flowering = cells;
      else if (cells.some(Boolean)) row.fruiting = cells;
      any ||= cells.some(Boolean);
    }
    totals.set(w.key, total);
    if (any) species[w.key] = row; else notCovered.push(w.key);
  }
  const table: ObservedTable = {
    format: OBSERVED_FORMAT, made: accessed, tool: TOOL,
    sources: [
      source(dir, 'artportalen', 'The days of the year on which each species was reported in flower or in fruit in Sweden (life stage Flowering, Fruiting), counted per latitude band.', accessed),
      source(dir, 'dyntaxa', 'Swedish names.', accessed),
      source(dir, 'backbone', 'Matching each scientific name to one taxon with its synonyms; the gbif key.', accessed),
    ],
    bands: BANDS, min_records: min,
    notes: [
      'Cells are [records, p10, p50, p90]: the number of records and the 10th, 50th and 90th percentile day of the year (1 to 365) on which the species was reported in that stage. null: fewer records than min_records.',
      'These are the days when people reported the plant in flower, not the day it opened: the true start is a little before p10, and p90 is drawn out by plants that linger and by when people are out.',
      'Mostly wild and naturalised plants. A cultivar in a garden can flower at another time than its species; zone, size, spread and pruning are not here.',
      'All years are counted together, most records are from 2005 and later. Day numbers are as GBIF gives them: in a leap year a day after February is one higher.',
      'A band holds coast and inland, lowland and mountain together.',
      'A genus row (rank genus) counts every species of the genus together.',
    ],
    species, not_covered: notCovered,
  };
  const issues = checkObservedTable(table);
  if (issues.length) throw new Error(`the table is not sound:\n${issues.map((i) => `${i.path}: ${i.message}`).join('\n')}`);
  const test = list.filter((w) => w.test), lib = list.filter((w) => w.library.length);
  const covered = (ws: Wanted[]) => ws.filter((w) => species[w.key]);
  report.push(`${Object.keys(species).length} of ${list.length} taxa have a window in some band; ${notCovered.length} do not.`);
  if (unmatched.length) report.push(`No exact match in the GBIF backbone: ${unmatched.join(', ')}`);
  report.push(`Test plants (${test.length}): ${covered(test).length} in the table; ${test.filter((w) => totals.get(w.key)! >= 100).length} with at least 100 flowering records in Sweden, ${test.filter((w) => totals.get(w.key)! >= 20).length} with at least 20.`);
  report.push(...test.map((w) => `  ${String(totals.get(w.key)).padStart(7)}  ${w.name}`));
  report.push(`Library taxa (${lib.length}): ${covered(lib).length} in the table. Not: ${lib.filter((w) => !species[w.key]).map((w) => w.name).join(', ') || '-'}`);
  const lilac = species['syringa-vulgaris']?.flowering;
  if (lilac) report.push('Lilac, flowering, per band: ' + BANDS.map((b, i) => `${b[0]}-${b[1]}: ${lilac[i] ? `${lilac[i]![0]} records, ${formatDay(lilac[i]![1])} / day ${lilac[i]![2]} (${formatDay(lilac[i]![2])}) / ${formatDay(lilac[i]![3])}` : 'too few'}`).join('; '));
  return { table, report: report.join('\n') };
}

/** The table as text: the head as ordinary JSON, then one species a line so that a refresh reads as a small diff. */
export function tableText(table: ObservedTable): string {
  const { species, not_covered, ...head } = table;
  const rows = Object.entries(species).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  return `${JSON.stringify(head, null, 2).replace(/\n\}$/, '')},\n  "species": {\n${rows.join(',\n')}\n  },\n  "not_covered": ${JSON.stringify(not_covered)}\n}\n`
    .replace(/\[\n\s+([\d.]+),\n\s+([\d.]+)\n\s+\]/g, '[$1, $2]');
}

if (import.meta.main) {
  const argv = process.argv.slice(2), opt = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const fetchDir = opt('--fetch'), from = opt('--from');
  if ((!fetchDir && !from) || argv.includes('--help')) {
    console.log('usage: bun tools/garden-observed.ts --fetch <dir> | --from <dir> [--species <file>] [--out <file>] [--min <records>]\nSee the head of the file and docs/garden-observed.md.');
    process.exit(fetchDir || from ? 0 : 1);
  }
  const dir = resolve((fetchDir ?? from)!);
  if (dir.startsWith(resolve(ROOT) + '/') || dir === resolve(ROOT)) { console.error('the folder of downloads must be outside the repository'); process.exit(1); }
  const list = wanted(resolve(opt('--species') ?? join(ROOT, 'tools/garden-observed-species.txt')));
  if (fetchDir) await fetchAll(dir, list, Math.min(8, Math.max(1, Number(opt('--workers') ?? 3))));
  if (from) {
    const { table, report } = build(dir, list, Number(opt('--min') ?? MIN_RECORDS));
    const out = resolve(opt('--out') ?? join(ROOT, 'library/plants-observed/flowering.json'));
    const text = tableText(table);
    JSON.parse(text);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, text);
    console.log(report);
    console.log(`${out}: ${text.length} bytes`);
  }
}
