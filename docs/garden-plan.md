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
| Year chart with gaps | One row per plant in the garden, 36 thirds across: bloom, foliage, berries, winter. Shows the weeks when nothing happens and the weeks when everything peaks at once. | #1014 |
| Place and fit | Zone, soil and exposure of the plot; hours of sun on each bed from the sun study. Each plant is checked against its place: too cold a zone, too little sun, the wrong soil, too large when grown. | #1015 |
| Maintenance calendar and journal | Tasks for this garden by date: prune (with the window, how much and what to avoid), fertilise, divide, protect. Done tasks and observations go in the journal, and observations move next year's dates. | #1016 |
| Kitchen garden | Vegetables, herbs and berries in beds: sow indoors, sow out, plant out, harvest, spacing and crop rotation between years. | #1017 |
| Watering advice | From rain and evaporation in the last days and each plant's need: which beds to water now. Advice only. | #1018 |
| Design helper | For a bed or a gap in the year chart, proposes plants that fit the place and fill the gap, as an alternative to accept or drop. | #1019 |
| Season view | The garden month by month in the plan and 3D: bloom colours, autumn colour, bare trees. | #1020 |
| Home Assistant output | The week's tasks and the watering advice as a to-do list and sensors. | #1021 |
| Observed flowering | When each species is reported in flower and in fruit in Sweden, per latitude band, from open records. Checks the hand-written bloom periods; replaces nothing. | #1022 |

## Where data lives

**Plant knowledge: `library/plants/<id>.yaml`**, one file per plant, format `home-studio-plant/1`, read by `src/core/garden-plants.ts` (pure) and `src/io/garden-plants-load.ts` (the folder). See [garden-plants.md](garden-plants.md). One file per plant keeps reviews and merges small and lets the owner judge a plant at a time; a few hundred small files are no load for the CLI. The editor gets the library as one JSON made from the folder when #1014 needs it there.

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

**The maintenance calendar (#1016, first slice: `garden tasks`, `garden done`, `garden observe`)** is `src/core/garden-tasks.ts`. The plant's record decides; on top are only the general rules that the research gives, each with its section in the code: no thinning of old stems in a shrub's first five years (A2), late winter to spring for an apple or pear in its first ten (A1), one of the two times is enough for apple, pear and a conifer hedge (A1), extra watering in the first season (D), and that established trees and shrubs need none in an ordinary dry spell (D). A rule on an unchecked row makes its task guessed. Times are for zone 3 and are not moved. Still to come: the view in Studio, and dates corrected by temperature and by the observations in the journal.

**Nothing derived is stored.** The year chart, the calendar, the fit and the advice are computed from the library, the house file and the journal each time.

## Time: thirds of a month, written for zone 3

A month is too coarse for "prune right after flowering" and a day pretends to a precision nobody has. All plant periods are in thirds of a month, 36 a year, written `may-3` (late May). Every period in the library is for **zone 3**. For another zone the reader shifts the calendar by a rule of thumb that it names (#1014); spring comes later and autumn earlier the higher the zone, so the shift is not one number. The owner's own observations in the journal take precedence over any rule.

## Certainty and sources

Each plant record lists its `sources` (a name and a link) and marks fields as `guessed` (nobody found it in a source) or `confirmed` (a person checked it), in the manner of the house file's measurements. Unmarked means: taken from the named sources. The views show the mark wherever they show the fact, so advice built on a guess looks like a guess. Facts are written in our own words; no text is copied from a source.

## Slices

| Task | Slice | Needs |
|---|---|---|
| #1013 | Garden 0: this note, the plant record, 20 sample plants | - |
| #1014 | Garden 1: plants with identity, the year chart, the zone shift | #1013 |
| #1015 | Garden 2: place and fit: zone and soil on the plot, sun on the beds | #1013, #1014 |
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
