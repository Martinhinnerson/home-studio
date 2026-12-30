# The plant library

What Home Studio knows about garden plants (#1013), the first part of the garden manager ([garden-plan.md](garden-plan.md)). It is data, not code: one YAML file per plant in `library/plants/`, named after the plant's id. A tree, bush, hedge or bed row in a house file points at a plant with `plant: <id>`.

The files are read and checked by `src/core/garden-plants.ts` (pure, also for the editor) and `src/io/garden-plants-load.ts` (`readPlants`, `loadPlants`: the folder on disk). `test/garden-plants.test.ts` checks every shipped file.

## Time of year

Periods are in **thirds of a month**, 36 a year. A third is written `<month>-<part>`: `may-1` is early May (the 1st to 10th), `may-2` mid May, `may-3` late May. In code a third is a number, 1 (early January) to 36 (late December). A period is `[from, to]` with both ends included; `[nov-1, mar-3]` runs over the new year. Where a field takes periods it takes one (`[may-3, jun-2]`), several (`[[jun-1, jul-2], [aug-2, sep-3]]`) or a single third (`apr-3`).

**Every period in a plant file is for Swedish growing zone 3 (Mälardalen), in an ordinary year.** A file never holds dates for another zone; shifting the calendar is the reader's work (#1014).

## A plant file

```yaml
format: home-studio-plant/1
id: syringa-vulgaris                 # lower case, hyphens; the file is syringa-vulgaris.yaml
names: {scientific: Syringa vulgaris, sv: Syren, en: Common lilac, also: [Bondsyren]}
type: shrub
uses: [hedge, specimen]
size: {height: [3, 5], spread: [3, 5], years_to_maturity: 12, note: "..."}
evergreen: false
hardiness: {zone: 6, note: "..."}
sun: [sun, part-shade]
soil: {types: [any, well-drained], ph: neutral, note: "..."}
moisture: [medium, dry]
bloom: {periods: [may-3, jun-2], colours: [purple, white], scented: true}
foliage: {periods: [may-1, may-3], colours: [green], autumn: {periods: [oct-1, oct-2], colours: [yellow]}}
berries: {periods: [sep-2, nov-3], colours: [black], edible: false}
winter: {periods: [nov-1, mar-3], what: "White bark."}
pruning:
  group: renewal
  prefer: [[jun-2, jul-1]]
  avoid: [[aug-1, may-2]]
  avoid_reason: "It flowers on last year's wood."
  amount: "A few of the oldest stems at the base each year."
  how: "Right after flowering."
care:
  - {task: deadhead, when: [jun-2, jul-1], note: "..."}
  - {task: divide, when: [apr-2, may-1], every_years: 5}
cultivation: {harvest: [aug-2, oct-3], depth: 0.05, spacing: 0.9}
cultivars: [{name: Mme Lemoine, note: "Double white."}]
drawn: {as: bush, species: shrub}
guessed: [size.years_to_maturity, moisture]
sources:
  - {name: "Essunga Plantskola: Syringa vulgaris", url: "https://...", for: [size, hardiness, bloom]}
```

| Key | Meaning |
|---|---|
| `id` | The plant's identity in house files. Usually the scientific name; a group (`rosa-floribunda`, `hosta`) or one cultivar (`calamagrostis-karl-foerster`) where that is what gardeners buy. Never change an id that is in use. |
| `names` | `scientific`, `sv`, `en`, all required; `also` for other names people search by. |
| `type` | `tree`, `shrub`, `perennial`, `bulb`, `annual`, `climber`, `grass`, `hedge` (a plant grown mainly as a hedge), `vegetable`, `herb`, `fruit`, `berry`. |
| `uses` | Any of `hedge`, `screen`, `specimen`, `ground-cover`, `edging`, `cut-flower`, `pollinators`, `edible`, `container`, `woodland`, `naturalising`. |
| `size` | `height` and `spread` when grown, in metres, as `[least, most]` or one number; `years_to_maturity`; a `note` (rootstocks, hedge height, planting distance). |
| `evergreen` | `true` or `false`. |
| `hardiness` | `zone`: the harshest Swedish zone (1 the mildest to 8) it is reliably grown in, so 5 reads "zones 1 to 5". A whole number; write "3 (4)" in the `note`. Perennials, bulbs and grasses have no official zone: give `class` (`A` the hardiest to `D`, as nurseries print it) or only a `note`. |
| `sun` | Any of `sun`, `part-shade`, `shade`, the best first. |
| `soil` | `types`: any of `any`, `sandy`, `loam`, `clay`, `humus-rich`, `well-drained`, `poor`; `ph`: `any`, `acid`, `neutral`, `alkaline`; `note`. |
| `moisture` | Any of `dry`, `medium`, `moist`, `wet`. The watering advice (#1018) reads it. |
| `bloom` | `periods`, `colours`, `scented`, `note`. |
| `foliage` | `periods` when the leaves themselves are worth looking at (new growth, coloured or variegated leaves), their `colours`, `autumn: {periods, colours}` and a `note`. |
| `berries` | Berries or fruit on the plant: `periods`, `colours`, `edible`, `note`. |
| `winter` | `periods` and `what` there is to see: bark, seed heads, evergreen leaves, form. |
| `pruning` | `group` (below), `prefer` (the best windows), `avoid` with `avoid_reason` (required with `avoid`), `amount` (how much, in words) and `how`. `prefer` and `avoid` may not overlap. |
| `care` | A list of `{task, when, every_years, note}`. Tasks: `plant`, `fertilise`, `mulch`, `water`, `deadhead`, `cut-back`, `divide`, `stake`, `tie-in`, `thin`, `winter-protect`, `uncover`, `pest-check`, `lift`, `rake`, `clip`, `sow-indoors`, `sow-outdoors`, `prick-out`, `harden-off`, `plant-out`, `harvest`. |
| `cultivation` | For the kitchen garden (#1017) and for fruit and bulbs: `sow_indoors`, `sow_outdoors`, `plant_out`, `harvest` (periods), `spacing` and `row_spacing` (m), `depth` (m), `days_to_harvest` (from sowing, or from planting out where the `note` says so), `note`, and for crops: `yearly: true` (sown or planted anew every year; left out: it stands for years), `frost` (`hardy`, `light`: a few degrees, `tender`: none), `soil_temp` (the least for sowing or setting outdoors, °C), `sow_every_weeks` (sown a little at a time, with `sow_outdoors`) and `rotation`: `legume` (peas, beans), `hungry` (cabbages, squash, leek, garlic), `root` (roots, lettuce, onion, dill, parsley) or `potato`; left out where no source places the crop. |
| `cultivars` | Well-known cultivars as `{name, note}`. A house file's `cultivar:` is free text and need not be in this list. |
| `drawn` | How it is drawn today: `as` is `tree`, `bush`, `hedge` or `bed` (only a row in a bed's `plants`); `species` is one of the planting species of `src/core/plantings.ts` (`tree`, `birch`, `conifer`, `pine`, `shrub`, `boxwood`, `grass`, `column`), required for a tree or bush. |
| `guessed`, `confirmed` | Certainty marks, below. |
| `sources` | At least one `{name, url, for}`; `for` lists the fields it supports. |

Colours are `white`, `cream`, `yellow`, `orange`, `red`, `pink`, `purple`, `blue`, `green`, `brown`, `bronze`, `silver`, `black`, so that a chart can draw them; the nuance goes in the `note`. A key that is not in the table is an error.

**Pruning groups.** `none` (only dead and damaged wood), `after-bloom` (flowers on older wood: right after flowering), `spring-hard` (flowers on this year's shoots: hard before growth starts), `renewal` (some of the oldest stems out at the base each year), `bleeder` (birch, maple: July to September, never in late winter and spring), `pome-fruit` (apple, pear), `stone-fruit` (cherry, plum: in leaf, after harvest), `hedge` (a clipped deciduous hedge), `conifer-hedge` (never into brown wood), `evergreen-light` (deadhead and shape), `rose`, `clematis-1`, `clematis-2`, `clematis-3`, `cut-back` (a perennial or grass cut to the ground), `bulb` (leave the leaves to wither), `subshrub` (lavender: only into green wood). Every group but `none` and `bulb` needs a `prefer` window.

## Certainty and sources

The marks mirror the house file's confirmed and guessed measurements ([format.md](format.md), "Confirmed and guessed measurements"):

- `guessed` lists the fields that no source supported: the writer's estimate, expected to be corrected. A path names a field (`bloom`, `size.years_to_maturity`, `pruning.avoid`); a mark on a field covers everything inside it. `all` marks the whole record.
- `confirmed` lists what a person has checked, in the garden or against a printed reference. Only people set it; the shipped sample has none.
- A field in neither list is unmarked: it was taken from the record's `sources`.

Sources give flowering by month and for Sweden as a whole. The split into thirds, and the placing in zone 3, is the writer's reading of them; where the writer moved a period away from what the sources say, `bloom.periods` is marked guessed. `plantCertainty(plant, 'bloom.periods')` answers `confirmed`, `guessed` or `unmarked`.

`home-studio garden check-plants` holds every bloom period against the days the species was reported in flower in Sweden ([garden-observed.md](garden-observed.md)). A difference is something to look at, not a correction: the reports are of wild plants and lag the opening.

Write facts in your own words. Do not copy sentences from a source, and never copy the zone map: a zone is a number.

## Adding a plant

1. Copy a file of the same type in `library/plants/` to `<id>.yaml` and set `id` to the file's name.
2. Look the plant up in at least two sources, Swedish ones first (E-planta, Riksförbundet Svensk Trädgård, SLU, Swedish nurseries such as Splendor Plant and Essunga Plantskola). Nurseries disagree by a zone and by half a metre: take the cautious zone and say so in the note.
3. Write the periods for zone 3. Mark as `guessed` what you did not find.
4. Say how it is drawn (`drawn`).
5. Run `bun test test/garden-plants.test.ts`. It says, with the field's path, what is wrong.

## In code

```ts
import { loadPlants } from '../io/garden-plants-load.ts';
import { findPlant, plantInterest, interestAt, parseThird, plantCertainty } from '../core/garden-plants.ts';

const plants = loadPlants();                       // sorted by id; throws with every problem of every file
const lilac = findPlant(plants, 'syringa-vulgaris');
plantInterest(lilac!);                             // 36 × {bloom, foliage, berries, winter}, [0] = early January
interestAt(lilac!, parseThird('jun-1')!);          // {bloom: true, foliage: false, berries: false, winter: false}
```

`parsePlant(text)` and `checkPlant(object)` check one record and return its problems with paths; `plantLibrary(files)` checks a set of files together (names against ids, no id twice) without touching the disk, so the editor can use it on files it fetched. `foliage` in the interest is the leaves' own periods and the autumn colour together. A plant being evergreen is not by itself an interest: say it in `winter`.

## The sample (20 plants)

Apple, sweet cherry, silver birch, lilac, forsythia, panicle hydrangea, Catawba rhododendron, floribunda rose, spirea 'Grefsheim', thuja, privet, viticella clematis, peony, hosta, lavender, catmint, sedum 'Herbstfreude', daffodil, snowdrop and feather reed grass 'Karl Foerster'. They were drafted with a language model and checked against the sources each file names; the owner judges them before the library grows.

## The kitchen garden (31 crops, #1017)

Tomato, cucumber, chilli, sweet pepper, lettuce, spinach, radish, carrot, beetroot, parsnip, onion, leek, garlic, potato, pea, broad bean, French bean, white cabbage, broccoli, kale, courgette, winter squash, sweetcorn, chard, dill, parsley, basil, strawberry, rhubarb, blackcurrant and raspberry. Sowing and harvest months are from a Swedish seed catalogue (Impecta), Koloniträdgårdsförbundet's leaflets and Jordbruksverket's growing guides where these say them; the split into thirds is the writer's. What rests only on hobby calendars, or on nobody, is in `guessed`: size and soil for most, frost tolerance for many, and days to harvest for most. Harvest of a crop that starts earlier in the year than its planting (garlic) is in the next year. One crop per record: two crops of one species (chilli and sweet pepper, beetroot and chard) are told apart by their cultivar group in `names.scientific`.

## The index for the editor

The editor cannot read a folder, so `library/plants/index.json` holds every record as one file (#1014). After adding or changing a plant, run `bun run library:plants` and commit the index with the plant; `bun test test/garden-calendar.test.ts` fails when it is not current (`bun tools/library/plants-index.ts --check` says the same).
