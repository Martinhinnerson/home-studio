# Open plant data for a Swedish garden manager: deeper pass

Research for the garden manager (#1012), made 2026-12-30. Numbers are from data the research agent downloaded and counted itself unless a row says otherwise.

## Short answer

**The first pass was half wrong.** No single open data set covers garden plants with bloom, hardiness, size, needs and pruning for Sweden. But there is far more open data on *when plants flower in Sweden* than it found, and I opened it and tested it:

- **Artportalen via GBIF (CC0)** has 1,328,396 Swedish plant records marked "Flowering", with date and coordinates. That covers 4,426 species: 2,074 with at least 30 records and 1,426 with at least 100. Garden plants are included (lilac 757, daffodil 1,987, tulip 704, garden phlox 224, peony 67).
- **Naturens kalender (SLU)** has 148,481 observations for 2008–2021 across 1,247 species: flowering start, leaf-out, ripe fruit, autumn colour and leaf fall, with day of year and coordinates. It is a direct download, but no licence is stated.
- **Tyler et al. 2021 (CC BY 4.0)** covers 2,430 Swedish taxa with Swedish names and Dyntaxa IDs. It has a flowering-onset class for 1,670 of them, plus light, moisture, pH, nitrogen, heat and cold requirement, longevity and nectar.
- **DWD phenology (CC BY 4.0)** covers about 50 plants, including lilac, forsythia, snowdrop, apple, pear, cherry, currant, gooseberry, tomato and cabbage. Lilac alone has 161,628 observations from 6,474 stations, with flowering, leafing, ripening, autumn colour and leaf fall.
- **Baseflor (ODbL)** and **Pladias** give flowering months, flower colour, height and woody type for 3,000–8,500 European taxa.

With these, flowering time in Mälardalen can be derived from real observations for roughly 1,500–2,000 species. A day-degree model calibrated on these data hit the yearly lilac, bird cherry and rowan flowering start in Mälardalen within about 3 days.

**What stays uncovered:** cultivars, Swedish hardiness zones per plant, spread, growth rate, garden-worthiness, pruning, and Swedish sowing and harvest calendars. The sources that have these are closed or restricted (SKUD, E-planta, Movium Plantarum, RHS, Missouri Botanical Garden, PFAF, the seed firms). That layer has to be hand-curated; the open data can fill and check the timing, colour, height and site needs around it.

## Opened and inspected

"Test" is the 40-plant list from the task.

| Source | What it holds | Needed fields | Test | Licence and access |
|---|---|---|---|---|
| **Artportalen on GBIF**, https://doi.org/10.15468/kllkyl | 1.33 M Swedish "Flowering" records and 164,431 "Fruiting"; 4,426 species | Flowering and fruiting dates by latitude | 36/40 with ≥20 records, 26/40 with ≥100 | CC0 (GBIF metadata). Open API and bulk download. Dyntaxa on GBIF (CC0) gives Swedish names, e.g. "syren" |
| **Naturens kalender, Växtkalendern**, https://researchdata.se/catalogue/dataset/2022-86-1/1 | 148,481 obs, 1,247 species (260 with ≥30 obs); 17 MB CSV | Flowering 79k, leaf-out 27k, autumn colour 17k, leaf fall 12k, ripe fruit 8k; Swedish names; BBCH codes | 26/40 | "Freely accessible", licence field empty, record marked deprecated. Ask SLU before redistributing |
| **Tyler et al. 2021**, https://doi.org/10.1016/j.ecolind.2020.106923 | 2,430 taxa, 1 MB xlsx supplement | Flowering-onset class 1–15 (1,670 taxa), light, moisture, pH, N, heat and cold requirement, longevity, Swedish names. No height or flower colour | 31/40 (a few via close relatives) | CC BY 4.0 (Crossref). The article page was blocked, so the class definitions are unconfirmed; I calibrated them instead (below) |
| **DWD phenology**, https://opendata.dwd.de/climate_environment/CDC/observations_germany/phenology/ | About 50 wild, fruit and crop plants, 1925–2024; 25–33 MB text per species | Leaf-out, flowering begin, full and end, ripe fruit, autumn colour, leaf fall, sowing and harvest for crops | About 10/40 | CC BY 4.0 per https://www.dwd.de/EN/service/legal_notice/legal_notice_node.html |
| **Baseflor** (Julve), archived copy https://web.archive.org/web/2023/http://philippe.julve.pagesperso-orange.fr/baseflor.xlsx | 8,543 French taxa, 3 MB xlsx | Flowering months (4,825 taxa), flower colour, max height, woody type, deciduous or evergreen in the life-form code, fruit type, light, temperature, moisture, pH, nutrients, texture | 28/40 | "LICENCE ODBL" stated inside the file. Share-alike for derived databases. Live host moved to pages.perso.orange.fr, unreachable from here |
| **Pladias** (Czech flora), https://pladias.cz/en/download/features | Four xlsx files: flowering 3,192 taxa, height 3,258, life form, flower colour | Flowering start and end month, min and max height, life form, colour | 28/40 | Free download. Per the page summary, public data is for research, teaching and conservation, and commercial use needs approval. The rules page itself returned 404, so wording is unverified |
| **USDA PLANTS characteristics**, EOL copy https://editors.eol.org/eol_php_code/applications/content_server/resources/usda_plant_traits.tar.gz | 35,186 taxa in the name list, about 2,000 with characteristics; 297 MB unpacked | Bloom period (season), active growth period, height, growth rate, shade tolerance, pH, frost-free days, minimum temperature, moisture use, hedge tolerance, seed period | 13/40 | USDA says not copyrighted (search summary of its help document); Zenodo copy says "License Not Specified". plants.usda.gov timed out from here |
| **FAO ECOCROP**, copy at https://github.com/OpenCLIM/ecocrop | 2,568 crops, 1.6 MB CSV | Temperature, rain and pH ranges, killing temperature, crop cycle days, photoperiod, life span | 16/40 | Repo has no licence; FAO terms not verified. Use as reference only |
| **Growstuff**, https://www.growstuff.org/crops.json | 1,335 crops, embeds old OpenFarm records | Sun, spacing, height, sowing method, median days to harvest. Sow months were empty in my sample | Vegetables only | Not verified; believed CC BY-SA |
| **Trefle dump**, https://github.com/treflehq/dump | 416,473 rows, 178 MB | Bloom months for only 2,133; height 5,545; pH 6,436 | 7/40 for bloom | AGPL-3.0 repo, service dead since 2021. The lilac row is mixed with privet synonyms. Open in name, unusable |
| **Wikidata** (SPARQL run) | Flower colour 925 taxa, "hardiness of plant" 667, hardiness zone 0, 10,001 cultivar items, no flowering-time property | Names and IDs only | — | CC0. Useful only as an ID hub (USDA 46,907, PFAF 3,531, MoBot 3,189) |
| **iNaturalist** flowering annotations (API) | In Sweden: lilac 24, echinacea 8, peony 5 | Too thin; Artportalen is 30 times richer | — | Mostly CC BY-NC |
| **Winter hardiness grid for Europe** (WUR/4TU), https://doi.org/10.4121/ea47df39-c6b0-4d43-9db7-f82454f3383f.v1 | Hardiness classes 1991–2020 on a 0.1° grid, NetCDF | Hardiness zone for any location | — | CC BY 4.0 (DataCite). Metadata checked, file not opened |
| **Bergianska living collection** on GBIF ("SBT-Living") | 8,385 records | Evidence a taxon is grown in Stockholm (includes greenhouse plants) | — | CC0. Gothenburg's collection (433 records) is also CC0; Uppsala's is CC BY-NC |

## Read about only, not opened

- **PEP725** (https://pep725.eu/dataset/): about 16 M records, Sweden the third-largest contributor. Downloads are off: "Any enquiries will have to be put on hold until 2027." The policy from 15 May 2026 gives each data set its own licence (CC BY, BY-NC, BY-SA, CC0, Etalab). Skip it; DWD is 14 M of the 16 M and is open directly.
- **PFAF**: about 8,000 plants in a paid download under CC BY-NC-SA ("cannot be used for commercial purposes"). Not usable in an open-source app.
- **Permapeople** (https://permapeople.org/knowledgebase/api-docs.html): API data is CC BY-SA 4.0, with commercial use by arrangement.
- **Movium Plantarum (SLU)**: over 1,200 woody and 2,000 herbaceous plants with hardiness, size, bloom time, light, soil and flower colour. This is exactly the wanted content, but I found no open licence or export. Worth one email to Movium.
- **Swedish Historical Phenology Dataset** (https://researchdata.se/en/catalogue/dataset/snd1105-1): 345,806 records, 1865–1951. Climate is too different for today's dates.
- **MeteoSwiss phenology**: open with source credit, 26 species, about 160 stations. **Finland (SYKE)**: satellite season start, CC BY 4.0.
- **TRY**: the server is down until 5 January 2027, so nothing could be verified.
- **OpenFarm**: shut down April 2025, repo archived under MIT, no official data dump found. Its records survive partly inside Growstuff.
- **Citree** (TU Dresden, about 390 woody plants): free to use on the web, no data licence or download. **USDA Urban Tree Database**: usable without permission, but it holds US growth equations.

Not reached in this pass, and I make no claim about them: BIEN, LEDA, BiolFlor, Ecoflora, PLANTATT, Kew's checklists and seed database, GIFT, EIVE, EOL TraitBank, DBpedia, USA-NPN, Nature's Calendar UK, Copernicus HR-VPP, and the Nordic and Swedish nursery, seed-company and society catalogues beyond what the first pass covered. My prior expectation is that the garden databases and catalogues (RHS, Missouri Botanical Garden, NC State, E-planta, Svensk Trädgård's zone list, seed firms) are copyrighted, but that is unverified.

## 1. Closest open combination, field by field

| Field | Best open source | Coverage | Licence |
|---|---|---|---|
| Flowering period in Sweden | Artportalen flowering records by latitude; Naturens kalender for start dates | 1,400–2,000 species well, 4,400 at all | CC0; NK unstated |
| Flowering fallback | Tyler class, then Pladias or Baseflor months shifted north | 1,670 / 3,192 / 4,825 taxa | CC BY / restricted / ODbL |
| Flower colour | Baseflor, Pladias | 3,000–7,000 taxa; species level only | ODbL / restricted |
| Leaf-out, autumn colour, leaf fall | Naturens kalender for about 40 woody species; DWD for about 25 | Common trees and shrubs only | Unstated / CC BY |
| Fruit and berries, timing | NK ripe-fruit phase; DWD fruit; Artportalen "Fruiting" | Common species | As above |
| Height | Pladias, Baseflor, USDA | Wild-type heights | As above |
| Spread, growth rate | USDA only (about 2,000 taxa, 13/40) | Poor | Public domain |
| Evergreen or deciduous, life form | Baseflor code, Pladias life form, USDA habit | Good at species level | As above |
| Hardiness per plant | None open in Swedish zones. Proxies: Tyler cold requirement (wild flora), USDA minimum temperature | Poor for garden plants | — |
| Hardiness of the place | WUR grid, or the owner's stated zone | All of Europe | CC BY 4.0 |
| Light, moisture, pH, nutrients | Tyler; Baseflor for non-Swedish species | About 2,300 Swedish taxa | CC BY / ODbL |
| Swedish names | Dyntaxa on GBIF; Tyler | All taxa found in Sweden, including many garden escapes | CC0 / CC BY |
| Vegetable sowing and harvest | ECOCROP envelopes, DWD tomato and cabbage, Growstuff days to harvest | No Swedish calendar | Mixed |
| Pruning, cultivars | Nothing open | — | — |

## 2. Flowering time in Sweden: recipe and measured accuracy

1. **Use Swedish observations first.** For each species take Artportalen "Flowering" records in a latitude band round the garden (58.5–60.5°N for Mälardalen). The 10th to 90th percentile is the season; the median is the peak. Where Naturens kalender has the species, use its "Start" phase for onset.
2. **Shift by year and place with day-degrees.** Calibrate a threshold (sum of daily mean above 5 °C from 1 January) per species on Naturens kalender, then apply it to the site's weather.
3. **No observations:** fall back to the Tyler class, then to Pladias or Baseflor months.
4. **Do not extrapolate DWD linearly by latitude.** Use DWD for phases Sweden lacks (flowering end, fruit ripening, leaf fall) through day-degrees.

Results on real data, for flowering start in Mälardalen:

| Test | Result |
|---|---|
| Lilac, Naturens kalender | Median start day 140–142 (about 20–22 May), 10–90 % range 132–151 |
| Lilac, Artportalen flowering records | Median day 146 (26 May), range 132–158; consistent with start plus a few days |
| Day-degree model calibrated in Skåne, applied per year in Mälardalen | Mean error: lilac 3.0 d, bird cherry 3.1 d, rowan 2.7 d. A fixed calendar date gives 3.6–4.5 d |
| Same model, very early plants | Wood anemone 7.8 d, coltsfoot 10.6 d: worse than a fixed date. These need a different model or plain observed windows |
| Tyler class against 132 species | Day ≈ 58 + 13.2 × class; correlation 0.94; mean error 6.9 d |
| Pladias start month against 137 species | Sweden about 13 days later; mean error 9.2 d |
| Baseflor start month against 115 species | Sweden about 18 days later; mean error 10.8 d |
| DWD lilac, north Germany lowland | Median start day 132, the same as Skåne (132–134). Linear extrapolation to 59.6°N gives day 154, about 12 days too late |

The latitude gradient inside Germany is 4.3 days per degree for lilac, which matches Hopkins' rule. Inside Sweden between 56 and 59.5°N it is much flatter: about 2.3 for lilac, 3.1 for wood anemone and 1.1 for bird cherry.

Artportalen also gives sensible windows for garden plants at 58.5–60.5°N:

| Plant | Records | 10 % | Median | 90 % |
|---|---|---|---|---|
| Crocus | 433 | 20 Mar | 3 Apr | 20 Apr |
| Daffodil | 603 | 7 Apr | 27 Apr | 12 May |
| Tulip | 212 | 23 Apr | 11 May | 25 May |
| Amelanchier lamarckii | 191 | 4 May | 13 May | 19 May |
| Apple | 194 | 10 May | 21 May | 29 May |
| Mock orange | 75 | 11 Jun | 26 Jun | 17 Jul |
| Peony (P. lactiflora) | 23 | 27 May | 17 Jun | 8 Jul |
| Lavender | 52 | 30 Jun | 25 Jul | 29 Sep |
| Garden phlox | 68 | 24 Jul | 2 Sep | 27 Sep |
| Echinacea | 24 | 20 Aug | 30 Aug | 17 Sep |

These are observation dates, so they are biased to when people are out, and for plants that linger the late tail is long (Nepeta: 1 Jun to 2 Oct). Hydrangea paniculata (3 records), Astilbe and Calamagrostis × acutiflora (0) are not covered.

## 3. What stays uncovered, and the cheapest honest fill

- **Uncovered:** cultivars (colour, height and bloom vary widely within Hydrangea, Clematis, roses, tulips), Swedish zone per plant, spread, growth rate, garden-worthiness, pruning group and timing, Swedish sowing calendars, and non-escaping garden plants.
- **Fill:** a hand-curated table of the 300–500 plants Swedish gardens actually use, drafted with an LLM and checked by a person, each row with a source note. Add pruning as rules per group (about 15 groups; `docs/garden-research.md` sections A1–A3 already hold these) and vegetable timing as rules per crop (section C), shifted by day-degrees. Validate every curated flowering window against Artportalen where records exist. Ask Movium and SLU about Plantarum and the Naturens kalender licence.

## 4. Licence risks

- **Non-commercial:** PFAF, most iNaturalist records, NordGen and Uppsala garden data on GBIF, older PEP725 data, and Pladias (as summarised).
- **Share-alike:** Baseflor (ODbL), Growstuff and Permapeople (CC BY-SA), Wikipedia text. Keep them out of the core table, or ship as a separate, clearly licensed layer.
- **No stated licence:** Naturens kalender, ECOCROP copies, Citree.
- **Trefle:** AGPL, unknown provenance, visible errors.
- **EU database right:** do not scrape SKUD, E-planta, Movium, RHS, nursery or seed catalogues, even for "facts".
- **Svensk Trädgård zone map:** copyrighted; use the owner's stated zone or the CC BY grid.
- **Attribution:** keep a per-field source record so DWD, Tyler, the WUR grid and GBIF citations can be shown.

## 5. Recommended pipeline

1. **Names:** Dyntaxa via GBIF (CC0) for IDs and Swedish names; Wikidata as an ID crosswalk.
2. **Site needs:** Tyler (CC BY) gives about 2,300 taxa with light, moisture and pH, and 1,670 with a flowering class.
3. **Observed timing:** one GBIF download of Artportalen with lifeStage Flowering or Fruiting for Sweden, aggregated to percentiles per species and latitude band. About 1,400 species with solid curves, 2,000 usable.
4. **Phases and model:** Naturens kalender (after the licence question) and DWD for leaf-out, fruit, autumn colour and leaf fall, plus day-degree thresholds for about 50–150 species.
5. **Height, colour, woody type:** USDA for its roughly 2,000 taxa; Pladias or Baseflor only if their terms are acceptable, kept as a separate layer.
6. **Place:** the owner's zone, checked against the WUR grid.
7. **Curated garden layer:** 300–500 species and cultivars with zone, spread, pruning group and bloom, validated against step 3.

Realistic yield: about 1,500 species with observed Swedish flowering windows and site needs, mostly wild and naturalised. Of typical garden plants, about 26 of the 40 tested get good observed timing and about 31 get site needs. The remaining quarter, and all cultivar, zone and pruning data, come from the curated layer.
