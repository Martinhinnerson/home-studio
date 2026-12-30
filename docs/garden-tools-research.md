# Landscape and garden design tools: what Home Studio can learn

Research for the garden manager (#1012), made 2026-12-30: how tools for landscape and garden design work, and what Home Studio can take from them.

How to read the source marks:
- **[read]**: I opened the page or file myself.
- **[summary]**: seen only in a search summary.
- **[blocked]**: the site refused automated reading (Shoot, Gardenia, Land F/X docs).
- **[own knowledge]**: not verified in this run.

## Summary

Professional tools all work the same way. A plant definition (name, mature spread and height, data) is kept apart from its placed instances. Instances are drawn on the plan at a stated spread, singly or as areas with a mix and a density. The plant list with quantities is computed from the drawing, never typed. Vectorworks Landmark is the clearest example.

None of the professional tools is good at what the owner wants now, which is seeing when things are in their prime and choosing plants by it. Their plant data stores bloom as a season name at best. The tools that do this well are:
- **Plant finders**: RHS, Ebben TreeEbb, Van den Berk, Missouri Botanical Garden.
- **One small new tool**: Garden Sketchbook, which filters by nine bloom periods and steps a 3D scene through them.

Home Studio is already ahead of all of these on time (36 thirds of a month, gaps and peaks per bed, observed Swedish flowering) and on place (computed sun per bed, fit warnings). It is behind on three things:
1. **A bed has no planting plan.** `plants: [{plant, count}]` is a list without positions, and the bed is drawn as random flower dots (`src/geom/bed-plants.ts`).
2. **The plant record lacks design attributes** that finders filter on: habit, texture, growth rate, wildlife value, tolerances, toxicity, photos.
3. **No documents come out**: no plant list for shopping, no printed planting plan, no care plan.

The three most worth learning from:
1. **Vectorworks Landmark**, for the data model: plant style and instance, landscape area with a mix, quantities from the drawing, existing trees with root zones.
2. **RHS, TreeEbb and Van den Berk finders**, for which filters matter and how they are grouped.
3. **Garden Sketchbook**, with Realtime Landscaping's growth slider and GrowVeg for vegetables: a small-garden product built on the bloom calendar.

Top recommendations, in order (sizes: S about a day of agent work, M a few days, L a week or more):
1. Browser filters "fits this bed" and "fills this bed's gap", with a year strip on every result (S to M, inside #1033).
2. Design attributes in the plant record, filled in while the library grows (M, with #1034).
3. Placed plants and drifts inside a bed, drawn at mature spread with labels (L).
4. The plan coloured per plant for a chosen third of the month, with one time scrubber shared with the year chart (M, the first half of #1020).
5. Mix and density on a bed or planting, with counts computed from the area (M).

The full ten are in section E.

## A. Map of the field

| Kind | Tools | Who uses them | What they are for |
|---|---|---|---|
| CAD and BIM with planting objects | Vectorworks Landmark; Land F/X on AutoCAD, Revit, Rhino and SketchUp; Lands Design (RhinoLands); Environment for Revit; DynaSCAPE; gCADPlus; LANDWorksCAD; CS Artisan; KeySCAPE | Landscape architects, design-and-build firms | Construction drawings, counted plant schedules, irrigation, grading |
| Sales visualisers | Realtime Landscaping Architect, PRO Landscape, Structure Studios (VizTerra, Vip3D, Pool Studio), iScape | Contractors selling to homeowners | Fast 3D or photo overlays, plant legend, quote |
| Renderers | Lumion, Twinmotion, D5, Laubwerk and Skatter in SketchUp | Visualisers | Pictures; seasons as a property of the plant asset |
| Plant finders | RHS, Missouri Botanical Garden, Gardenia, Shoot, PlantMaster, nursery finders (Ebben TreeEbb, Van den Berk), Citree, perenner.se, E-planta | Designers and gardeners | Choosing plants by site and by looks |
| Home garden planners | Garden Sketchbook, Garden Planner, Home Outside, Gardena myGarden | Garden owners | Simple layout; little plant knowledge, except Garden Sketchbook |
| Vegetable planners | GrowVeg, Fryd, Planter, Seedtime | Kitchen gardeners | Spacing, sowing dates, rotation, companions |
| Journals and identification | Gardenize (Swedish), Planta, PictureThis | Garden owners | Records, reminders, photo identification |
| AI generators | Neighborbrite, Rescape, DreamzAR, chatbots | Homeowners | Mood pictures |

### How each family works

**Vectorworks Landmark** [read: https://app-help.vectorworks.net/2026/eng/VW2026_Guide/Plants1/Plant_settings.htm, https://app-help.vectorworks.net/2026/eng/VW2026_Guide/Plants2/Landscape_area_settings.htm, https://app-help.vectorworks.net/2026/eng/VW2026_Guide/Plants1/Workflow_Planting_design.htm]
- Every placed plant is based on a plant style. The only required fields are style name, plant or tag ID, spread and height.
- Spread and height "can be used for install or mature size, or for an expected size at a specific age". There is no growth simulation; the designer chooses which size the drawing shows.
- Each parameter is fixed by the style or free per instance. Editing a style changes all its plants.
- A style also carries scheduled size (container, girth), quantity type (count, dripline area or boundary area), price, comments, up to four images and maintenance notes.
- Plants are placed singly, in rows, as hedges, or as filled arrays spaced by spread, fixed distance, best fit or plants per square unit. Touching plants can be "massed" into one outline.
- A landscape area is a polygon with a list of plants. Each plant has a rate per area or a percentage of a common rate, plus a minimum number that overrides the percentage. It can show as individual randomised plants in 2D and 3D, with random rotation, position, diameter and height.
- Tags and the plant list worksheet are computed from the drawing.
- The Existing Tree tool records species, condition and action (retain, remove), and draws the canopy, root zone and tree protection zone. The zone can block regrading [read: https://app-help.vectorworks.net/2026/eng/VW2026_Guide/Plants2/Adding_existing_trees.htm].
- The help recommends separate layers for upper storey, under storey and surface plants, and notes that "a schedule and detailed plan per bed is often invaluable".
- Hydrozones and a water budget exist [summary: https://blog.vectorworks.net/hydrozones-water-budgeting].

**Land F/X** [summary; the docs returned 403 to me: https://www.landfx.com/docs/planting/planting-getting-started/959-shrub-area-and-ground-cover-spacing, https://www.landfx.com/docs/planting/schedules/1432-examples.html]
- A per-project Plant Manager imports a plant from a shared database, then sets container size and symbol width.
- Shrub areas and groundcovers are hatched areas. With a spacing they are counted; without one they are scheduled by area.
- Spacing patterns are square, triangular and natural. Natural places 10% fewer than triangular (72 against 65 in the vendor's example).
- The schedule can add a cost column and totals.
- Database tags include hardiness, sun, soil, mature size and "season of bloom".
- Not verified: any growth or seasonal view. I found none.

**Lands Design** [read: https://help.landsdesign.com/tools/plant-database/]
- Species fields: plant type, leaf type, shape, root system, growth, maximum height, flowering time and colour, fruiting time and colour, watering needs, soil type, climatic zones, and resistance to pollution, sea air, waterlogging, wind, pests and sun.
- Each species has a 2D crown drawing, a 3D conceptual shape, a 3D detailed shape and a render file.
- Vendor pages claim season and growth simulation [summary: https://discourse.mcneel.com/t/what-is-lands-design/104153]. I could not confirm how it works.

**Realtime Landscaping Architect** [read: https://www.ideaspectrum.com/help/realtime/setting-plant-growth.html]
- One "Set Plant Growth" slider, 0 to 20 years. Each plant has a starting age; shown size is from starting age plus the slider, using growth formulas, mature age and mature height.
- It says plainly that it ignores soil and climate.
- Plant labels and an auto-updating legend with quantities, exportable to Excel [summary].

**Renderers** [summary: https://docs.d5render.com/user-guide/environment/how-to-use-seasonal-plants, https://dev.epicgames.com/documentation/en-us/twinmotion/settings-for-foliage-materials-in-twinmotion]
- A global season or day-of-year setting drives every plant asset that supports it. Each asset has its own seasonal colours.
- Laubwerk sells each species as 3 shapes by 3 ages by 4 seasons [summary: https://www.ronenbekerman.com/goto/laubwerk-plants-kit-13/].
- So "per species" seasons exist only as an asset property. No renderer knows flowering dates. Lumion was not verified.

**Garden Sketchbook** [read: https://gardensketchbook-www.pages.dev/docs/plant-library, https://gardensketchbook-www.pages.dev/docs/seasonal-planning]
- A one-developer product, about 500 curated plants.
- Filters grouped as "Where it grows", "What it looks like", "When it shines" (nine bloom periods and thirteen colour swatches), "Size", "Wildlife and sensory", and "This garden".
- Each plant has a bloom calendar strip and a to-scale size comparison.
- A season bar under the 3D view steps through early, mid and late spring, summer and autumn. Flowers appear and go, perennials vanish when dormant, woody plants go bare. No winter yet.
- Its advice for gaps: step the bar, find the quiet period, filter the library by that bloom time. Home Studio already computes the gaps.

**GrowVeg** [read: https://www.growveg.com/grow-planner/]
- Spaces plants automatically as they are drawn, and makes a shopping list with quantities.
- Warns where a crop should not go, from earlier years' plans.
- Shows when and where space is free for a second crop.
- Dates from the nearest of 5,000 weather stations, or frost dates the user enters.
- Companion suggestions, which the vendor says rest on 502 studies. Journal, and email reminders every two weeks.
- Fryd advertises a companion-planting score and rotation; Planter is a square-foot grid with companion marks [summary: App Store listings and comparison blogs with a stake].

**Swedish practice**
- A real private-garden example [read: https://www.lindhagens.com/onewebmedia/Planteringsplan%20med%20v%C3%A4xtlista.pdf]:
  - Circles drawn to spread, each labelled with a littera (P1 to P10 perennials, B1 shrub).
  - A "Växtförteckning" table with littera, scientific name, Swedish name, c/c distance in cm and count, grouped under Buskar and Perenner.
  - A photo sheet with one picture per plant.
- SLU theses present proposals the same way: illustration, planting plan, plant list with reference numbers [summary: https://stud.epsilon.slu.se/14573/7/persson_s_190429.pdf].
- Density rules of thumb: 30 to 40 cm apart gives 6 to 10 perennials per m²; Hornbach says 6 to 12 [summary: https://www.hornbach.se/projekt/plantera-perenner/].
- perenner.se (Perennagruppen) has no structured search. It has categories (marktäckare, för pollinerare, bra till snitt, doftande, lättskötta, solitär) and prose portraits [read: https://www.perenner.se/vara-perenner/].
- E-planta is a category list with a name search [read: https://www.eplanta.com/].
- Movium Plantarum holds flower, leaf and autumn colour and an attractiveness score, for professionals [summary]; its licence is still an open question in garden-plan.md.
- Not verified:
  - Which programs Swedish offices use. An SLU survey of 101 practising landscape architects exists but I did not get its results (https://pub.epsilon.slu.se/id/document/355). [Own knowledge]: AutoCAD with Novapoint or Civil 3D dominates, SketchUp with a renderer for pictures, Vectorworks in small garden design firms.
  - AMA Anläggning's wording for plant lists and the text of "Kvalitetsregler för plantskoleväxter". The latter is published through LRF and GRO Plantskolor [summary]. I could not read either, nor confirm the size notation (C3, kl, stamomfång, P9).
  - The UK Landscape Institute's product data templates and IFC: only that IFC is weak for plants and Vectorworks maps plants to IFC properties [summary].
  - DynaSCAPE, gCADPlus, PRO Landscape, Structure Studios, CS Artisan, KeySCAPE, Environment for Revit: no documentation read. From summaries they follow the same pattern of symbols, labels and auto-counted take-offs.

**AI tools**
- The one independent piece I read is by a UK garden designer [read: https://www.gardenninja.co.uk/can-ai-design-my-garden-the-truth-about-artificial-intelligence-garden-design-tools/].
- Findings: invented plant names, plants at the wrong time of year, rhododendrons on chalk, sun plants under trees, mature size ignored, hardiness ignored. One client lost over £800 of plants.
- Verdict: "at best, idea generators".
- The "best AI garden app" rankings I found are published by vendors of such apps.
- No tool I found proposes combinations from measured site conditions. Home Studio's planned design helper (#1019), built on the fit check and the gaps, would be more grounded than anything reviewed.
- Photo identification tied to a garden record exists in Gardenize; I found no independent test of its quality.

## B. Concepts professional tools share that Home Studio lacks or has in part

1. **A planting plan inside a bed (L).**
   - What: each kind of plant in a bed has places, as single plants or as a drift outline.
   - Who does it: Vectorworks plant placement and massing; the Lindhagens plan.
   - Why: today a bed knows "7 Salvia" but not where, so neither the plan, nor the 3D, nor a view from a window can show the bed in June.
   - How: extend a bed's `plants` entry with `at: [[x, y] ...]` or `area`; draw from it in `src/geom/bed-plants.ts` instead of random dots. `count` becomes derived when places exist.
   - Depends on: nothing. Items 2, 3, 8 and 9 build on it.

2. **Symbols at mature spread, with a growth stage (M).**
   - What: circles at the record's `size.spread`, with a switch for planting year, year 5, year 10 and mature.
   - Who does it: Vectorworks leaves it to the designer; Realtime Landscaping has the 0 to 20 year slider.
   - Why: the commonest private mistake is planting for today's size.
   - How: `growthScale` and `sizeAt` in `src/viewer/season.ts` already grow things from `planted`. Feed them `size.years_to_maturity` from the record instead of the default 15, show the mature outline dashed on the plan, and let `garden fit`'s room check run at a chosen year.
   - Depends on: item 1 for beds. Works today for trees, bushes and hedges. Overlaps the "in five years" half of #1020.

3. **Labels and the plant list, växtförteckning (S to M).**
   - What: a littera per plant on the plan, and a table with littera, names, cultivar, count, c/c or per m², and optionally size at purchase and price with a total.
   - Who does it: Vectorworks tags and plant list worksheet; Land F/X schedule with cost; the Lindhagens table.
   - Why: it is the shopping list.
   - How: a schedule mode of `garden list` with `--json` and CSV. Optional `size` and `price` on the house file's plant entry. Planned items (`built: false`) give the "to buy" list.
   - Depends on: nothing for the table; item 1 for labels in beds.

4. **Mix and density with computed counts (M).**
   - What: an area with plants by share and a density, and counts worked out from the area.
   - Who does it: Vectorworks landscape areas (rate or percentage, minimum count); Land F/X triangular and natural spacing.
   - Why: "how many do I need for this bed" is the question after "which".
   - How: `site.plantings` already has `mix: [{species, weight}]`, `spacing`, `density` and a hexagonal grid. Let a mix entry name a `plant`. Give a bed `per_m2`, or take spacing from the record. `garden fit` already uses count times width squared against bed area.
   - Depends on: a new record field for planting density (section C).

5. **Design attributes (M).** See section C. Extends `library/plants/*.yaml` and `checkPlant` in `src/core/garden-plants.ts`.

6. **Layers and roles (S).**
   - What: tall structure plants, mid-height fillers, ground cover, and bulbs through them.
   - Who does it: Vectorworks advises layers per storey. Oudolf's matrix method, with matrix plants as the base, primary plants in groups and scatter plants, is from secondary sources [summary: https://en.wikipedia.org/wiki/Matrix_planting, https://www.homesandgardens.com/uk/gardens/how-to-get-started-with-matrix-planting]. The 70 to 30 ratio often quoted is unverified.
   - Why: a bed with only one layer looks thin, and winter structure comes from the top layer.
   - How: derive the layer from height and type. Add an optional `role` on the bed's entry. Report per bed "no structure plant" or "no ground cover" beside the gaps in `src/core/garden-calendar.ts`.

7. **Per-plant colour on the plan over the year (M).**
   - Who does it: Garden Sketchbook's season bar. Renderers only by asset.
   - How: this is #1020. The lesson is to drive it from the same 36 thirds as the year chart, with one scrubber for the chart, the plan and 3D, and to include dormancy (perennials gone, woody plants bare), which `src/viewer/season.ts` does today only for trees in general.
   - Depends on: item 1 for beds.

8. **Bloom from a viewpoint (M).**
   - What: the year chart restricted to what a window, the patio or the entrance sees.
   - Who does it: no tool I found. It is standard design advice (winter interest where you see it from indoors).
   - How: windows and rooms exist in the house model. Pick beds and plants within a sight cone and reuse `gardenCalendar`.
   - Depends on: best after item 1.

9. **Saved combinations, "recipes" (M).**
   - Who does it: Gardenia's plant combinations and garden finder [summary; site blocked: https://www.gardenia.net/garden-planning]; Vectorworks landscape area styles.
   - Why: a mix that works for "sunny, dry, zone 3, flowers May to September" can be dropped into a bed and scaled.
   - How: a `library/plant-mixes/` folder of mixes with shares, checked by the existing fit and calendar. The design helper (#1019) proposes them as alternatives.
   - Depends on: item 4.

10. **Clearances (S).**
    - Who does it: Vectorworks existing trees show root and protection zones.
    - What: a mature crown over the plot line, a roof or a window, and a trunk too near a wall or a drain. garden-plan.md lists "a crown over a window or a roof" as not judged.
    - How: extend `src/core/garden-fit.ts`.
    - Caveats [own knowledge, unverified]: the British standard sets the root protection radius at 12 times the stem diameter, and Swedish law gives no fixed planting distance to a boundary. Phrase these as notes, not rules.

11. **Care plan as a document, skötselplan (S).**
    - Who does it: Swedish designers deliver plan, plant list and care advice together. A housing association example splits goals from month-by-month instructions [summary: Brf Lågängen's skötselmanual].
    - How: the task engine (`src/core/garden-tasks.ts`) has the content. Print it per month and per bed.

12. **Water groups (S, later).**
    - Who does it: Vectorworks hydrozones; California's WUCOLS classes [summary: https://ucanr.edu/blog/real-dirt/article/using-wucols-iv-plant-database-hydrozone-effectively].
    - How: for a Swedish garden with advice only, a note in `garden fit` when one bed mixes `dry` and `moist` plants is enough. It belongs with #1018.

13. **Vegetable bed layout (M, later).**
    - Who does it: GrowVeg, Planter.
    - How: rows or a grid from `cultivation.spacing` and `row_spacing`, with counts. "Free from late July" from the existing harvest periods. Companion hints only with sources, as the evidence is thin.
    - Extends `src/core/garden-kitchen.ts`.

14. **Printed planting plan sheet (M).**
    - What: the plan with labels, the plant list and a photo sheet, like the Lindhagens PDF.
    - Depends on: items 1 and 3, and the scaled sheets task (#230).

## C. The plant browser

Ranked by value for this owner. #1033 already plans bloom time, colour, type, height, sun, zone, use, compare and placing.

**Filters**
1. **Bloom as a range across the year.** TreeEbb uses a January to December slider; Missouri uses months; Garden Sketchbook nine periods. Thirds are finer than any of them. Data exists.
2. **"Fits this bed".** Zone, computed sun class, soil, moisture and room, taken from the selected bed through `gardenFit`. RHS makes the user type in aspect, soil, drainage and exposure [read: https://www.rhs.org.uk/plants/search-form]. No site can read them from a model. Data exists.
3. **"Fills this bed's gap".** Something to show during the gap the year chart found. Data exists.
4. **Interest other than bloom.** Foliage, autumn colour, berries, winter. Missouri has "Interest: flower, fruit, leaves, bark/stem" and "Winter interest" [read: https://www.missouribotanicalgarden.org/PlantFinder/PlantFinderSearch.aspx]. Data exists, except bark and stem colour.
5. **Colour per part.** RHS has flower, foliage, fruit and stem colour. TreeEbb has flower, leaf, autumn, fruit and bark swatches [read: https://www.ebben.nl/en/treeebb/]. Add `winter.colours`.
6. **Height and spread ranges, evergreen, type, use.** Data exists.
7. **Wildlife.** Bees, butterflies, birds, and nectar and pollen value 1 to 5, as in TreeEbb and Van den Berk [read: https://www.vdberk.co.uk/trees/]. Today there is only `uses: pollinators`. Add `wildlife: {bees, butterflies, birds, nectar, pollen}`.
8. **Tolerances.** Missouri has deer, rabbit, drought, heavy shade, clay, wet and salt. TreeEbb has wind, coast, salt, drought, heat and flooding. For Sweden, deer and hare matter most. Add `tolerates: [deer, hare, drought, wind, coast, salt, wet, heavy-shade]`.
9. **Habit.** RHS has twelve values (bushy, clump forming, columnar, mat forming, weeping, spreading, climbing and so on); nurseries have crown shape. Add `habit`, and `texture: fine | medium | coarse`.
10. **Growth speed.** RHS "time to height"; Van den Berk "speed of growth". `size.years_to_maturity` exists. Add `growth: slow | medium | fast`.
11. **Maintenance level** (Missouri: low, medium, high). Add `maintenance`, or derive it from the number of care tasks.
12. **Scent, toxicity, native to Sweden.** `bloom.scented` exists. Add `toxic` and `native`.
13. **"In this garden".** Show only what is already planted (Garden Sketchbook). No new data.

**Result layouts and comparison**
- A card per plant with a photo and a 36-third strip showing bloom in its colour, autumn colour, berries and winter. This is the strongest thing to show; no finder has it on the result card.
- A table view as well (Missouri offers "Profile view" and "List view"), sortable by bloom start, height and name.
- A to-scale silhouette beside a person (Garden Sketchbook).
- A shortlist to collect candidates, compared with their year strips stacked on one axis next to the bed's own summary row (TreeEbb's "Your selection" and "Show comparison").
- The guessed and confirmed marks on each fact.
- A stated rule for missing data: a plant with no value for a filter stays in, marked unknown. Simply Scapes does this [summary].

**Other fields the record lacks**
- `images: [{file, credit, licence, shows}]`. Every finder is led by photos; licences need care.
- `density` (plants per m², or c/c) for ornamentals. `cultivation.spacing` covers crops only.
- `spreads: clumping | running | self-seeds`, to warn about thugs.

## D. What not to copy

- **Irrigation design.** Heads, pipes and hydraulics in Vectorworks and Land F/X. Watering is advice only here.
- **Water budget compliance.** WUCOLS factors and the EPA tool are Californian and regulatory.
- **Grading documents.** Cut and fill, excavation for root balls, landscape area "components" as soil build-ups.
- **The style and instance override matrix.** Each parameter by style or by instance, name formulas, classes and layers. The library record plus the house file entry is already the right split.
- **Leaders, tag bubbles, schedule column editors, SKU price codes.** A littera and a table are enough.
- **BIM properties.** IFC, product data templates, sustainability frameworks such as Biodiversity Net Gain.
- **Tree survey import** and arboricultural categories.
- **Records with hundreds of fields.** PlantMaster has over 500 [read: https://start.plantmaster.com/features/plant-records]. Each field must be sourced and marked here, so few and filterable beats many.
- **Photoreal plant assets per species, season and age.** Colour and size per plant in the existing simple shapes say what the owner wants to know.
- **AI picture generators and photo-overlay design.** Independent review says they mislead.
- **Sales features.** Quotes, client boards.

## E. The ten to implement next

1. Browser: "fits this bed" and "fills this gap" filters, a year strip on every card, a shortlist with stacked strips (S to M, in #1033).
2. Plant record: habit, texture, growth, wildlife, tolerates, toxic, native, maintenance, density, winter colours, with the library growth (M, with #1034).
3. Places and drifts for the plants in a bed, drawn at mature spread with a littera (L).
4. The plan coloured per plant for any third of the month, one scrubber shared with the year chart, dormancy included (M, first half of #1020; best after 3).
5. Mix and density on a bed or planting, counts computed from the area (M).
6. Plant list with counts, c/c, size and price, and a "to buy" list from planned plants (S to M).
7. Growth stages (planting year, 5, 10, mature) on the plan and in 3D from the record's years to maturity, with the room check at each stage (M).
8. Layers and roles: per-bed notes for missing structure, ground cover or winter backbone (S).
9. Bloom from a viewpoint: the year chart for what a chosen window or seat sees (M).
10. Saved combinations that drop into a bed, used by the design helper (M, after 5).

After these: clearances (S), the printed care plan (S), the printed planting plan sheet (M), vegetable bed layout (M), water group notes (S).
