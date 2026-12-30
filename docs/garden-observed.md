# When plants are seen in flower in Sweden

A checked layer under the plant library (#1022): for a few hundred species, the days of the year on which people have reported the plant in flower, and in fruit, in six latitude bands of Sweden. It is made from open records, shipped as one small file, and used to **check** the hand-written bloom periods of [the plant library](garden-plants.md). It does not replace them.

- The table: `library/plants-observed/flowering.json` (format `home-studio-plants-observed/1`).
- The reader and the check: `src/core/garden-observed.ts` (pure), `src/io/garden-observed-load.ts` (the file on disk).
- The report: `home-studio garden check-plants [--json]`.
- The import: `tools/garden-observed.ts`, run by hand. Nothing is fetched when the program runs or when tests run.

## What the table holds

For each species and band: the number of records and the 10th, 50th and 90th percentile day of the year, for flowering and, where there are enough records, for fruiting.

```json
"syringa-vulgaris": {"name": "Syringa vulgaris", "sv": "syren", "gbif": 5415039, "rank": "species",
  "flowering": [[n, p10, p50, p90], ... one cell per band, south to north; null where there are too few records]}
```

- **Bands** (degrees north): 55-57, 57-58.5, 58.5-60.5, 60.5-63, 63-66, 66-69.1. The third one is Mälardalen and south Svealand, where reference zone 3 lies: plant files are written for it, so that is the band the check uses. The bands follow how the season moves north and are wide enough to hold records; a band holds coast and inland, lowland and mountain together.
- **At least 20 records** or the cell is empty. With 20 the 10th and the 90th percentile are the 2nd and the 18th record, so no single odd report sets an end of the window. The count is kept, so a reader can ask for more.
- **Keys** are scientific names the way plant ids are written: lower case, hyphens, `×` as `x` (`forsythia-x-intermedia`). The Swedish name is the one Dyntaxa prefers.
- A season over the new year (snowdrop in a mild December) is counted from the quiet part of the year, so `p10` can be a higher day number than `p90`.

As fetched on 2026-12-30: 357 of the 403 taxa asked for have a window in at least one band, 341 with a Swedish name and 156 with a fruiting window; the file is 85 kB. Of 40 test plants (the 27 that the research names and 13 more garden plants, marked in the species file) 35 are in the table, and 31 have at least 100 flowering reports in Sweden. Lilac in the 58.5-60.5 band: 320 reports, 12 May to 8 June, median 25 May (day 145); across half-degree bands from 56 to 60°N its median moves about 2.3 days later per degree north.

Of the library's 20 plants, 13 have a window in the reference band, 5 are not covered (feather reed grass 'Karl Foerster', panicle hydrangea, sedum 'Herbstfreude', the Catawba rhododendron, floribunda roses) and 2 have no bloom in their record (birch, thuja).

## What it cannot say

Read this before trusting a number.

- **These are days when somebody reported the plant in flower, not the day it opened.** The 10th percentile is a little after the real start. The 90th is drawn out by plants that linger, by second flushes and by when people are out walking. A window is therefore often shifted later and longer than a garden book's.
- **Mostly wild and naturalised plants.** A lilac by an old croft is reported; the peony in a border is not. Common garden plants that never leave the garden have few records or none (panicle hydrangea, feather reed grass, astilbe).
- **Species, not cultivars.** An early and a late cultivar of the same species can be weeks apart. A library record that is a cultivar or a cultivar group is compared with its species and marked so; a group with no species in its name (floribunda roses) is compared with nothing. A genus record (Hosta) is compared with every species of the genus together.
- **No zone, size, spread, pruning or care.** Those stay hand-written, with sources.
- **All years together**, most records from 2005 and on. Nothing is corrected for warm or cold years, and the calendar is not moved with the weather here.
- **Records with a date range** count on their first day, and a day after February is one higher in a leap year. Both are small beside the spread of the reports.

## The check

`home-studio garden check-plants` compares every library record's bloom (for two flushes: from the first start to the last end) with the observed 10th to 90th percentile in the 58.5-60.5 band, in thirds of a month. More than one third's difference at the start or the end is listed, with both values and the number of records. Nothing is changed by it: **a difference is a question for the owner, not an error.** Certainty marks stay as they are.

How to read a difference:

- The record starts earlier than the reports by a third or two: expected (reports lag the opening).
- The record starts *later* than the 10th percentile, or ends well before the median: the record is probably too late or too short for zone 3.
- The reports run long after the record's end: usually lingering flowers, not a wrong record.
- A cultivar against its species: the cultivar's own behaviour can explain everything.

In code:

```ts
import { loadObserved } from '../io/garden-observed-load.ts';
import { observedRow, observedWindow, checkBloom } from '../core/garden-observed.ts';

const table = loadObserved();
const row = observedRow(table, lilac);                  // {key: 'syringa-vulgaris', match: 'species' | 'cultivar' | 'genus', species}
observedWindow(table, row.species, 59.5);               // {records, p10, p50, p90, period: [third, third], peak, fallback, from_band}
observedWindow(table, row.species, 64, 'fruiting');     // undefined when no band has enough records
checkBloom(plants, table);                              // one row a plant: agrees, differs, other-band, not-covered, no-bloom
```

With too few records in the band asked for, the nearest band that has enough answers and `fallback` is true: the season there is earlier (south) or later (north), so the check concludes nothing from it.

## Refreshing it

The import asks GBIF's public occurrence search for a count of records per day of the year (`facet=startDayOfYear`, `limit=0`), one request per species, band and stage. No record is downloaded, no account is needed, and a request names only a species, Sweden and a whole latitude band.

```sh
bun tools/garden-observed.ts --fetch /somewhere/outside/the/repository    # about 14 requests a species; goes on where it stopped
bun tools/garden-observed.ts --from  /somewhere/outside/the/repository    # makes library/plants-observed/flowering.json, offline
bun test test/garden-observed.test.ts
```

- The folder of answers must be outside the repository and is never committed. The answers are read as JSON only.
- The species asked for are `tools/garden-observed-species.txt` (about 400, chosen by hand: what Swedish gardens grow most and the wild plants beside them) and every plant of `library/plants`. `--species <file>` takes a longer list.
- A name is taken only on an exact match in the GBIF backbone; a synonym goes to its accepted name. The tool stops if a source's licence is no longer CC0 or CC BY.
- Print `home-studio garden check-plants` afterwards and read what moved.

## Sources and credits

| Source | Used for | Licence |
|---|---|---|
| **Artportalen**, SLU Artdatabanken, through GBIF, https://doi.org/10.15468/kllkyl | The records: life stage Flowering and Fruiting, Sweden | CC0 1.0 |
| **Dyntaxa**, SLU Artdatabanken, through GBIF, https://doi.org/10.15468/j43wfc | Swedish names | CC0 1.0 |
| **GBIF Backbone Taxonomy**, GBIF Secretariat, https://doi.org/10.48580/d477p | Matching names to taxa | CC BY 4.0 |

The licences were read on 2026-12-30 from GBIF's registry (`api.gbif.org/v1/dataset/<key>`) and, for Artportalen and Dyntaxa, from the metadata the publisher itself wrote (its EML at `gbif.se/ipt`): "the publisher has waived all rights to these data and has dedicated them to the Public Domain (CC0 1.0)". The table's head carries each source's citation as the source asks for it, with the day of access. CC0 asks for no credit; it is given anyway, and GBIF asks that data taken through it is cited.

Not used, on purpose: Naturens kalender (no licence stated), Baseflor (ODbL, share-alike), Pladias (restricted), PFAF and every plant catalogue. Tyler et al. 2021 and DWD's phenology (both CC BY 4.0 as the research read them) are not in the table yet; see [garden-data-sources.md](garden-data-sources.md).
