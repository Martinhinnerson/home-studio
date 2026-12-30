# Garden manager: plan

A way to design a garden and to look after it over the year: what to plant where, when it flowers and looks good, when to sow, prune and water, and what was done. Overview and the owner's decisions are in task #1012. This note says what the parts are, where the data lives and in what order it is built. It is short on purpose; each slice's task has its acceptance check.

## The owner's decisions (2026-12-30)

- The home garden first; other plots later.
- Ornamental garden and kitchen garden both.
- Plant facts may be drafted by a language model, if every record names its sources and marks what is guessed.
- The existing garden is recorded both ways: by an agent from photos, and by hand in the editor.
- Tasks appear in Studio first. Home Assistant gets them later.
- Watering is advice only. Nothing is switched on or off, and there are no soil sensors yet.
- Sweden first.

## Rules

- **Not a separate app.** A pure garden core in `src/core/garden-*.ts`, a Garden view in Studio, CLI commands with `--json` and a skill for agents, later a thin output to Home Assistant.
- **No house in the code.** Zone, soil and plants come from the house file. Plant knowledge is general and ships with the program.
- **The zone is a number the owner sets.** The Swedish zone map (Riksförbundet Svensk Trädgård) is copyrighted and has no API: its polygons are never shipped, fetched or scraped. The editor may link to the map so that the owner can look the zone up.
- **Works offline.** The plant library is files in the repository. Only watering advice (#1018) needs a weather source, and it says so when it has none.
- **Every date is advice for an ordinary year.** The calendar says which zone and which rule of thumb it used; what the owner saw in the garden corrects it.
- **The digital twin holds only what exists.** A plant that is planned is a planned part or an alternative, like any other change to the house.

## The parts

| Part | What it does | Slice |
|---|---|---|
| Plant knowledge | One record per plant: names, size, zone, sun and soil, when it flowers, colours, pruning, care. Sources and certainty marks on each. | #1013 |
| The garden as planted | Trees, bushes, hedges, plantings and beds say which plant they are, the cultivar and when it was planted. | #1014 |
| Year chart with gaps | One row per plant in the garden, 36 thirds across: bloom, foliage, berries, winter. Shows the weeks when nothing happens and the weeks when everything peaks at once. **Built** (see The year chart below). | #1014 |
| Place and fit | Zone, soil and exposure of the plot; hours of sun on each bed from the sun study. Each plant is checked against its place: too cold a zone, too little sun, the wrong soil, too large when grown. **Built** from the command line, `garden fit` (see Place and fit below). | #1015 |
| Maintenance calendar and journal | Tasks for this garden by date: prune (with the window, how much and what to avoid), fertilise, divide, protect. Done tasks and observations go in the journal, and observations move next year's dates. | #1016 |
| Kitchen garden | Vegetables, herbs and berries in beds: sow indoors, sow out, plant out, harvest, spacing and crop rotation between years. | #1017 |
| Watering advice | From rain and evaporation in the last days and each plant's need: which beds to water now. Advice only. | #1018 |
| Design helper | For a bed or a gap in the year chart, proposes plants that fit the place and fill the gap, as an alternative to accept or drop. | #1019 |
| Season view | The garden month by month in the plan and 3D: bloom colours, autumn colour, bare trees. | #1020 |
| Home Assistant output | The week's tasks and the watering advice as a to-do list and sensors. | #1021 |
| Observed flowering | When each species is reported in flower and in fruit in Sweden, per latitude band, from open records. Checks the hand-written bloom periods; replaces nothing. | #1022 |

## Where data lives

**Plant knowledge: `library/plants/<id>.yaml`**, one file per plant, format `home-studio-plant/1`, read by `src/core/garden-plants.ts` (pure) and `src/io/garden-plants-load.ts` (the folder). See [garden-plants.md](garden-plants.md). One file per plant keeps reviews and merges small and lets the owner judge a plant at a time; a few hundred small files are no load for the CLI. The editor gets the library as one JSON made from the folder, `library/plants/index.json` (`bun run library:plants`).

**What was seen in Sweden: `library/plants-observed/flowering.json`**, one small table made by hand with `tools/garden-observed.ts` from Artportalen's records on GBIF (CC0), read by `src/core/garden-observed.ts`. It holds days of reports of mostly wild plants, per species and latitude band, and is used to check the library (`home-studio garden check-plants`), not to overrule it. See [garden-observed.md](garden-observed.md).

**The garden: the house file.** These keys are agreed between the slices:

```yaml
site:
  climate: {zone: 3, zone_source: owner, soil: clay, exposure: open}
# on a tree, bush or hedge, where the file already has it:
#   {type: tree, at: [4, 9], r: 1.8, plant: malus-domestica, cultivar: Aroma, planted: 2019}
# on a bed:
#   {type: bed, points: [...], plants: [{plant: paeonia-lactiflora, count: 3, cultivar: Sarah Bernhardt, planted: 2021-09-12}]}
```

- On a tree, bush, hedge or planting: `plant` (an id from `library/plants`, lower case with hyphens), `cultivar` (free text) and `planted` (a year or a date).
- On a bed: `plants: [{plant, count, cultivar, planted}]`.
- `site.climate`: `zone` (1 to 8), `zone_source`, `soil`, `exposure`.
- A `plant` the library does not know is allowed: the element is drawn as before and the garden views say that nothing is known about it.

**What was done and seen: `<house>.garden.yaml`**, a private sidecar beside the house file in the manner of `src/core/records.ts`: done tasks, observations ("the lilac opened on 24 May"), harvests, notes. It never leaves with an export or a shared page unless the owner asks. The format is in [format.md](format.md), The garden journal.

**The maintenance calendar (#1016, first slice: `garden tasks`, `garden done`, `garden observe`)** is `src/core/garden-tasks.ts`. The plant's record decides; on top are only the general rules that the research gives, each with its section in the code: no thinning of old stems in a shrub's first five years (A2), late winter to spring for an apple or pear in its first ten (A1), one of the two times is enough for apple, pear and a conifer hedge (A1), extra watering in the first season (D), and that established trees and shrubs need none in an ordinary dry spell (D). A rule on an unchecked row makes its task guessed. Times are for zone 3 and are not moved. Sowing, planting out and harvest come from a record's `cultivation` (#1017). Still to come: the view in Studio, and dates corrected by temperature and by the observations in the journal.

**The kitchen garden (#1017, first slice built: crop records, `garden kitchen`, `garden sow`, and their tasks)** is `src/core/garden-kitchen.ts`. No new kind of bed: a drawn bed with a crop in its `plants` is a vegetable bed. A crop that is sown every year (`cultivation.yearly` in its record) has a row per year, `{plant: pisum-sativum, planted: 2027}`, and the rows of earlier years stay as the bed's history; the garden's other views then see only what those rows are, as crops have no bloom of their own there. Without `planted` it is taken as sown every year and says nothing of rotation. What stands for years is outside rotation. The rotation is Svensk Trädgård's four groups, legume, hungry, root, potato, following each other in a bed in that order: the source says that the hungry crops use what the legumes leave. A group back within four years is warned about, and the next one is suggested. Frost is a caution in words, as no official last-frost date for a zone exists. Not there yet: dates moved by temperature or by the journal, a view in Studio, how much fits in a bed, and a plan that is tried as an alternative.

**Nothing derived is stored.** The year chart, the calendar, the fit and the advice are computed from the library, the house file and the journal each time.

## Time: thirds of a month, written for zone 3

A month is too coarse for "prune right after flowering" and a day pretends to a precision nobody has. All plant periods are in thirds of a month, 36 a year, written `may-3` (late May). Every period in the library is for **zone 3**. For another zone the reader shifts the calendar by a rule of thumb that it names (#1014); spring comes later and autumn earlier the higher the zone, so the shift is not one number. The owner's own observations in the journal take precedence over any rule.

## The year chart (#1014, built)

`src/core/garden-calendar.ts` (`gardenCalendar(house, plants)`, pure) makes the chart from the house and the library each time. `home-studio garden calendar` and `garden gaps` print it; **Studies ▸ Garden year** in the editor draws it (`src/app/garden-year.ts`, fetched when opened).

- **Rows.** One per plant per drawn bed; several things of the same plant in a bed are one row. What stands in no bed is "elsewhere in the garden". A bed with nothing named is left out. Lanes: bloom (with the record's colours), leaves, autumn colour, berries, winter interest.
- **Summaries.** Per bed and for the whole garden: how many plants are in bloom, and how many offer anything, in each third. The garden counts a plant once.
- **Gaps.** At least two thirds (about three weeks) with nothing in bloom, looked for from April to September, or with nothing at all to look at, from April to October. A stretch with nothing at all is said once, not also as no bloom. Winter (November to February) is one question: is there anything at all. March belongs to neither question: bloom in March is bloom, not winter interest, so a bed with only snowdrops still has nothing for winter; and early spring is a bonus, so an empty March is no gap. The summary rows show all 36 thirds, March too. Beds and the whole garden have gaps; "elsewhere in the garden" has none of its own, as nobody composed it. These limits are general rules of thumb in the code, not the owner's.
- **Peaks.** The owner does not want everything at its prime at the same time, so a peak is said in words beside the gaps, for a bed and for the whole garden (not for "elsewhere in the garden"): "Front border: 4 of its 5 flowering plants bloom at the same time between late May and mid June, and nothing flowers from early July to late September. Something for late summer would spread it out." Two ways to have one:
  - **Together**: in some third at least 3 plants, and at least 60% of the bed's flowering plants, are in bloom, and the same bed has a bloom gap in April to September. The peak is the run of such thirds; its number is that of the fullest third. Three, because two plants side by side are a pair, not "everything at once"; 60%, because it is clearly more than half. A run of more than 9 thirds (three months, half the season) is steady flowering, not a peak. And a bed with something in bloom in more than half of April to September flowers long enough: its plants meeting at some point is no fault, and it gets no such peak.
  - **Span**: at least 3 plants, and at least 80% of the flowering plants, do all their flowering inside 6 thirds (two months, a third of the season), also when they follow each other in it, and also when one long-flowering plant fills the rest so that there is no gap. With three or four plants, 80% is all of them.
  - Together is looked for first; a bed has at most one peak, the fullest. The sentence names the longest bloom gap and the part of the season in its middle, never a plant (that is the design helper, #1019). Fewer than 3 flowering plants: no peak. Plants with no bloom period, and unknown ones, are not counted. Like the gaps, these are general rules of thumb in the code.
- **Unknown plants** keep their row with nothing on it, are listed, and are not counted.
- **Not there yet.** A thing in a planned part (`built: false`) or with `planted` after today counts and is flagged.
- **No zone shift yet.** Every period shown is the library's, for zone 3. Each output says so, and says when `site.climate.zone` is another. The shift comes with #1015 and #1022.
- **The library in the editor.** `library/plants/index.json` holds every record, one a line; `bun run library:plants` makes it from the YAML files and a test fails when it is stale. The chart fetches it when it is first opened (#1026).

Not built in this slice: the plant picker, a printed chart, and a public example with plantings (the examples live in another repository).

## Place and fit (#1015, built from the command line)

`src/core/garden-fit.ts` (`gardenFit(house, plants, {sun, bed})`, pure) holds every planted thing against its place; `home-studio garden fit` prints it. Nothing is stored. The editor has no view of it yet. The limits are general rules of thumb in the code, not the owner's:

- **Zone.** A record's zone 3 means zones 1 to 3. A colder plot is a problem; a plant at its own limit gets no finding (the owner's choice). The zone is a map for woody plants, and a sheltered spot can be worth a whole zone (garden-research.md, B1), so it is no verdict. A perennial's letter is no zone: only C or D whose own note names a zone is judged.
- **Sun.** The class where the plant stands against what its record lists; one caution for too little or too much. A thing with its own place has the sun worked out at the middle of its crown. It does not shade itself, nor does a bush or hedge up to 1.25 times its height: a row or a group stands in the same light.
- **Soil.** Loam suits all. Sand needs `sandy`, `well-drained`, `poor` or `any`; clay `clay` or `any`; peat `humus-rich` or `any`; `loam` gets by in clay and peat (a note). Moisture only where the bed says it; an ordinary bed gives no more than a note.
- **Room.** Closer than half the least grown width is a caution, than half the middle of its range a note, with 10 cm to spare. A hedge is no wider than it is drawn and may end against a wall. A bush under a tree only needs its own half; bushes of one kind together are at most a note; a climber may stand at a wall. A list in a bed: number times width squared (or a crop's own spacing) over 1.2 times the bed's area; bulbs and climbers are left out.
- **Not judged:** soil pH (records have `soil.ph`, the plot and beds have no such field; add it only if the owner measures it), a crown over a window or a roof, a cultivar that differs from its species, plants the library lacks.

### Sun classes

Hours alone do not work far north: at 59°N a bed against the north wall of a one-storey house gets 6.2 h a day from May to August, all of it low sun from the north-east and north-west, and came out as full sun. So **full sun is 6 h or more, at least 2 h of them in the 6 hours round noon by the sun; part shade is 3 h or more; shade is less**. The raw hours are still shown.

- The hours: the RHS calls more than six hours of direct sun at midsummer full sun and three to six partial shade, and says that midday sun supplies considerably more light than morning or evening sun (https://www.rhs.org.uk/advice/profile?PID=934). A Swedish shop's guide gives halvskugga as 3 to 6 hours, counted in summer from sunrise (https://www.bygghemma.se/reportage-och-guider/perenner-halvskugga/). No source found gives a number for the middle of the day.
- The 2 h are therefore our own rule. A third, not half: beds along an east or west wall get about half of the midday sun (3.7 h at 59°N) and are full sun by the hours; a limit there would tip on minutes. Tried at 51, 59 and 66°N beside houses 2.6 and 5 m high: beds against the north wall have 0 h at midday, those by the other walls 3.5 h or more.

## Certainty and sources

Each plant record lists its `sources` (a name and a link) and marks fields as `guessed` (nobody found it in a source) or `confirmed` (a person checked it), in the manner of the house file's measurements. Unmarked means: taken from the named sources. The views show the mark wherever they show the fact, so advice built on a guess looks like a guess. Facts are written in our own words; no text is copied from a source.

## Slices

| Task | Slice | Needs |
|---|---|---|
| #1013 | Garden 0: this note, the plant record, 20 sample plants | - |
| #1014 | Garden 1: plants with identity, the year chart, the zone shift | #1013 |
| #1015 | Garden 2: place and fit: zone and soil on the plot, sun on the beds, `garden fit` (built; left: a view in the editor, the zone shift) | #1013, #1014 |
| #1016 | Garden 3: maintenance calendar and journal | #1014 |
| #1017 | Garden 4: kitchen garden: sowing, planting out, harvest, rotation | #1014, #1016 |
| #1018 | Garden 5: watering advice from the weather | #1015, #1016 |
| #1019 | Garden 6: design helper | #1014, #1015 |
| #1020 | Garden 7: season view | #1014 |
| #1021 | Garden 8: Home Assistant output | #1016, #1018 |
| #1022 | Observed flowering and fruiting from open Swedish records, and the check of the library against it | #1013 |

The owner judges the 20 sample plants before the library grows.

## What the research found

Two studies were made on 2026-12-30 and are kept beside this note.

- `docs/garden-research.md`: pruning windows and amounts per plant group, the JAS rule, frost and season dates, a sowing table for about 30 crops, rotation, watering amounts and data licences. Rules for #1016, #1017 and #1018 start from it; the rows marked [S] and [?] are checked before they ship.
- `docs/garden-data-sources.md`: open data on plants. No single open set holds garden plants with bloom, zone, size and pruning, but Swedish flowering observations are open: Artportalen through GBIF (CC0), Tyler et al. 2021 (CC BY 4.0) and DWD (CC BY 4.0). #1022 made a shipped table from the first of them (Artportalen; Tyler and DWD are not in it yet) and checks every bloom period in `library/plants` against it: [garden-observed.md](garden-observed.md).
- Timing follows temperature and observations, not the zone: there is no official figure for days per zone step, and a day-degree model met the flowering start of lilac, bird cherry and rowan within about three days. The zone says what survives the winter.
- A strict July to September pruning rule for all trees is not supported by current SLU sources: a pruning card gives a preferred window, a window to avoid and a largest cut, per plant group.
- Cultivars, the Swedish zone of a plant, spread, pruning and sowing calendars are in no open data: they stay hand-made, with sources.

## Open questions

- How large the library should become, and who checks it: the sample leans on nursery pages, which disagree by a zone and by half a metre.
- Whether SLU allows Naturens kalender to be used (no licence is stated), and whether Movium's Plantarum may be used at all.
- How-much-to-cut figures are marked guessed where no Swedish source gave one.
- A cultivar can differ from its species in zone, size and colour. Today a record's `cultivars` is a list of names with a note; a cultivar that differs much gets a record of its own.
- A climber has no drawn element yet.
- The weather source for #1018: SMHI or Open-Meteo with rounded coordinates, or only through Home Assistant. Licences to check.
- Lawn care in the calendar, and a page for the phone.
