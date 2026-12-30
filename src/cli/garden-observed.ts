// home-studio garden check-plants [--json] [--latitude <deg>] [--tolerance <thirds>]: the plant library's bloom periods
// against the days plants were seen in flower in Sweden (#1022). Read only.
import { bloomCheckText, checkBloom, REFERENCE_LATITUDE } from '../core/garden-observed.ts';
import { loadObserved } from '../io/garden-observed-load.ts';
import { loadPlants } from '../io/garden-plants-load.ts';

const HELP = `usage: home-studio garden check-plants [--json] [--latitude <deg>] [--tolerance <thirds>]
Compares the bloom period of every plant in library/plants (written for zone 3) with the days the species was reported
in flower in Sweden (library/plants-observed/flowering.json: Artportalen's records on GBIF, 10th to 90th percentile in
the latitude band of Mälardalen, 58.5-60.5°N). Lists each plant whose start or end is more than one third of a month
from what was seen, with both values and the number of records. Nothing is changed: a difference is a question for the
owner, not an error. The observations are days of reports (a little after the real start, long late tails), of wild
and naturalised plants; a cultivar is compared with its species and marked. docs/garden-observed.md.
--latitude: another band (default ${REFERENCE_LATITUDE}; plant files are for zone 3, so other bands only show the gradient).
--tolerance: thirds of a month the start and the end may differ (default 1).
--json: {version, latitude, band, tolerance, sources, plants: [{id, name, verdict, record, span, certainty, match, key,
  observed: {band, from_band, fallback, records, p10, p50, p90, period, peak}, start, end}]}; days are days of the year,
  periods thirds of a month 1 to 36; start and end are observed minus record, in thirds.
Exit codes: 0 done (also with differences), 1 wrong usage, 2 the library or the table cannot be read.`;

export function runCheckPlants(argv: string[]): number {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(HELP); return 0; }
  const opts: Record<string, number> = {};
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--json') json = true;
    else if (a === '--latitude' || a === '--tolerance') {
      const v = Number(argv[++i]);
      if (!Number.isFinite(v) || (a === '--tolerance' && (v < 0 || !Number.isInteger(v)))) { console.error(`${a} needs a number\n${HELP}`); return 1; }
      opts[a.slice(2)] = v;
    } else { console.error(`unknown ${a.startsWith('-') ? 'option' : 'argument'} ${a}\n${HELP}`); return 1; }
  }
  let plants, table;
  try { plants = loadPlants(); table = loadObserved(); }
  catch (e) { console.error(e instanceof Error ? e.message : String(e)); return 2; }
  const opt = { latitude: opts.latitude ?? REFERENCE_LATITUDE, tolerance: opts.tolerance ?? 1 };
  const rows = checkBloom(plants, table, opt);
  if (json) {
    const band = rows.find((r) => r.observed)?.observed!.band ?? null;
    console.log(JSON.stringify({ version: 1, ...opt, band, sources: table.sources.map(({ id, name, licence, url }) => ({ id, name, licence, url })), plants: rows }, null, 1));
  } else console.log(bloomCheckText(rows, table, opt));
  return 0;
}
