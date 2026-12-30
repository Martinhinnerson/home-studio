# House GLB models: audit and what went into the library

Task #86 and #106. The owner made these models (Blender scripts) and approved putting the reusable ones into the
redistributable library (CC0, `library/models/`). Building geometry of their house stays in the house folder.

## Source and licence

* Every model in the audited folder was made by the owner's own build scripts (one script per floor, plus small
  `make_*` scripts). The owner's repository history shows only the owner's commits touching them; no download,
  no Sketchfab / Poly Haven / other third-party origin is mentioned in any file or note next to them.
* One sofa is a general U-shaped one of modules (already in the library as `lib:sofa-jattebo`, the
  generated version) and one car to look like a real electric hatchback. Both are the owner's own geometry; the
  library names are generic ("Sofa, U-shaped", "Car, electric hatchback"), no brand in names or materials.
* Result: nothing was left out for licence reasons. If a third-party model turns up later, leave it out unless its
  licence allows redistribution, and record the attribution in its `model.json` (`source`, `licence`).

## How they are added

`bun tools/library/import-glb.ts <folder of the .glb files>` (re-runnable; the folder is an argument, no path is kept).
Per model it writes `library/models/<id>/model.glb` and `model.json`, then `library:build` re-indexes, and
`bun run thumbs` draws `thumb.webp`.

* Objects of a file are joined; the model stands on z 0, centred on x and y. Size = the model's measured bounding box.
* Materials get English names and a role (`frame`, `fabric`, `metal`, `dark`, `glass`, `plant`, `lamp` ...). A lamp's
  glowing material (named after a light entity in the house) is renamed plain `Glow`.
* `model.json` has `keep_materials: true`: a placed model keeps its own colours. An item can turn that off with
  `keep_materials: false`, then the roles are painted with the house's materials like any library model.
* An item with `keep_materials: painted` shows the model's own colours except the parts it names (`fabric: "#8c3b2e"`,
  #995). `library:build` writes which materials each key paints into `paint` in `model.json`, the main part first: every
  material of the role, or what `tools/library/paint.ts` says when one role is several things (a car's body and its
  tyres). `paint: {}` is a lamp that is all glow: nothing to paint. The parts of every model, also those painted with the
  house's materials, are listed in `library/paint-parts.json`, made from the same `paint`; the editor fetches it with Paint.
* A `Glow` material takes the name of the item's `lamp: light.x` link when placed, so the glow works for any light
  entity (a model colour that is not warm white, the blue globe, is kept). Without a link it is a plain colour.
* A lamp says where its light is when that is not the middle of its box at three quarters of its height: `light`, one
  or several points `[x, y, z]`, metres at the model's natural size from the middle of its box across and deep and up
  from its base, front to +y (#947). Write it in `model.ts` (`piece({ ..., light })`), or in `model.json` for an
  imported model, then `library:build`. A lamp drawn as that model (the piece with a light without a fitting at its
  `at`) shines from there, in the 3D views, photos and the realistic light, wherever it stands, however it is turned or
  stretched; several points share the lamp's watts. The point in the house file is not changed and is not used then:
  to put a light somewhere else, move it away from the piece. All lights shine all round.
  `test/lamp-model-light.test.ts` holds every library lamp's light at a glowing part.
* `library:build` gives every model (generated or imported) a `footprint` in `model.json` and the index when its
  plan is not its bounding box (a corner sofa, a pond): boxes, as fractions of the plan box, of what is below 1.2 m on a
  10 cm grid (src/geom/footprint.ts). The clipping, door, walkway, seat and appliance checks use it (#529).
* `facing: n` for all of them: they are as built into the house (front toward +y at rot 0). Turn with `rot`.
* Weight: 1.6 MB for all 48 models, the largest model is 133 KB, no more than 7,700 triangles (a test keeps it
  under 200 KB and 10,000 triangles).

## Audit

"Left out" is building geometry of that house (shells, roofs, stairs, windows, ground, built-ins that follow its
walls, parts above a cut) or needs a feature the library lacks (a lamp with two or three glows).

| GLB | What it is | Size (m) | Triangles | KB | Decision | Library id / reason |
|---|---|---|---|---|---|---|
| altan | deck | 6.34 × 3.495 × 1.8 | 2220 | 134 | left out | house-specific: deck |
| avfuktare | Dehumidifier, portable | 0.365 × 0.284 × 0.63 | 200 | 7 | added | `lib:dehumidifier` |
| badrum-glasvagg-ovre | upper part of a split wall | 0.024 × 1.499 × 0.7 | 12 | 2 | left out | house-specific: upper part of a split wall |
| badrum-glasvagg | glass wall (split at the cut) | 0.024 × 1.499 × 1.25 | 12 | 2 | left out | house-specific: glass wall (split at the cut) |
| bergvarmepump | Ground-source heat pump, indoor unit | 0.689 × 0.624 × 1.8 | 376 | 11 | added | `lib:heat-pump-ground` |
| byra | Dresser, six drawers | 0.77 × 0.494 × 0.915 | 1176 | 31 | added | `lib:dresser-oak` |
| damm | Garden pond with stone rim and plants | 2.279 × 2.371 × 0.336 | 3256 | 80 | added | `lib:garden-pond` |
| diskmaskin | Dishwasher, built-in (front panel) | 0.608 × 0.041 × 0.76 | 188 | 6 | added | `lib:dishwasher-front` |
| elcentral | Electrical panel, wall-mounted | 0.154 × 0.608 × 0.85 | 376 | 11 | added | `lib:electrical-panel` |
| entre-forvaring | Built-in bench with storage, entrance (lower part, cut at 1.25 m) | 4.392 × 1.729 × 1.25 | 4336 | 106 | added (#125) | `lib:entry-storage` (the owner's own model, approved for the redistributable library) |
| entre-garderob-ovre | part above the cut | 1.179 × 0.6 × 0.85 | 12 | 2 | left out | house-specific: part above the cut |
| entre-hatthylla | Hat shelf with hooks | 1.58 × 0.3 × 0.282 | 844 | 22 | added | `lib:hat-shelf` |
| entrebelysning | two-entity (up/down) glow: needs a multi-glow lamp (task) | 0.11 × 0.11 × 0.25 | 212 | 9 | left out | two-entity (up/down) glow: needs a multi-glow lamp (task) |
| entretak | entrance roof | 2.95 × 1.33 × 3.2 | 172 | 11 | left out | house-specific: entrance roof |
| entretrappa | entrance stairs | 2.85 × 5.81 × 1.71 | 2132 | 56 | left out | house-specific: entrance stairs |
| ev6 | Car, electric hatchback | 2.2 × 4.715 × 1.55 | 3456 | 90 | added | `lib:car-electric` |
| fatolj | Armchair, oak and upholstery | 0.73 × 0.74 × 0.88 | 1504 | 38 | added | `lib:armchair-oak` |
| fonster-sexkant | hexagonal window parts | 0.479 × 0.1 × 0.35 | 36 | 3 | left out | house-specific: hexagonal window parts |
| fonsterglas-ovre-sexkant | hexagonal window parts | 0.42 × 0.03 × 0.49 | 20 | 2 | left out | house-specific: hexagonal window parts |
| fonsterglas-sexkant | hexagonal window parts | 0.374 × 0.03 × 0.3 | 12 | 2 | left out | house-specific: hexagonal window parts |
| fonsterkarmar-ovre-sexkant | hexagonal window parts | 0.52 × 0.1 × 0.54 | 60 | 5 | left out | house-specific: hexagonal window parts |
| gang | garden path | 9.404 × 8.7 × 0.06 | 1460 | 69 | left out | house-specific: garden path |
| garage-kallare-ovre | building shell | 6 × 2.6 × 0.9 | 48 | 4 | left out | house-specific: building shell |
| garage-kallare | building shell | 6 × 2.6 × 1.4 | 60 | 6 | left out | house-specific: building shell |
| garage | building shell | 5.86 × 6.38 × 2.6 | 368 | 27 | left out | house-specific: building shell |
| garageport | garage door | 2.8 × 0.12 × 2.3 | 236 | 8 | left out | house-specific: garage door |
| garagetak | roof | 6.44 × 6.88 × 1.02 | 76 | 7 | left out | house-specific: roof |
| garderob-junis-rum-ovre | part above the cut | 0.64 × 1.159 × 0.95 | 12 | 2 | left out | house-specific: part above the cut |
| garderob-junis-rum | built-in wardrobe | 0.665 × 1.159 × 1.25 | 940 | 25 | left out | house-specific: built-in wardrobe |
| garderober | built-in wardrobes | 3.679 × 1.418 × 2 | 752 | 19 | replaced (#125) | the parametric `closet` type (doors, sliding or hinged) |
| grasklippare | Robot lawn mower | 0.61 × 0.66 × 0.26 | 932 | 26 | added | `lib:robot-mower` |
| gym | Home gym corner, rubber mat and rack | 2.512 × 1.783 × 0.48 | 1240 | 32 | added | `lib:home-gym` |
| hylla | Shelf, tall, black frame | 0.308 × 0.891 × 1.8 | 108 | 4 | added | `lib:shelf-tall-black` |
| jattebo-soffa | already in the library as lib:sofa-jattebo (the generated version) | 3.034 × 2.274 × 0.71 | 1728 | 131 | left out | already in the library as lib:sofa-jattebo (the generated version) |
| julgran | Christmas tree with lights | 1.033 × 1.06 × 1.985 | 1800 | 181 | added | `lib:christmas-tree` |
| kallarfonster | basement roof windows | 11.132 × 9.05 × 0.45 | 120 | 9 | left out | house-specific: basement roof windows |
| kallartrappa-uppe | stairs | 1.256 × 1.053 × 1.24 | 84 | 7 | left out | house-specific: stairs |
| kallartrappa | stairs | 2.15 × 2.13 × 1.213 | 84 | 7 | left out | house-specific: stairs |
| karl-1 | Waste bin, wheeled | 0.76 × 0.985 × 1.06 | 796 | 22 | added | `lib:bin-wheelie` |
| karl-2 | Waste bin, wheeled (same geometry) | 0.76 × 0.985 × 1.06 | 796 | 22 | added (same model) | `lib:bin-wheelie` |
| kok-bankar | kitchen run (layout of this kitchen) | 2.609 × 2.609 × 1.163 | 2112 | 55 | replaced (#125) | the parametric `kitchen` type (units, sink, hob, wall units) |
| koksflakt | Cooker hood | 0.45 × 0.527 × 0.97 | 200 | 6 | added | `lib:cooker-hood` |
| laddbox | EV charger, wall box | 0.175 × 0.28 × 0.4 | 232 | 7 | added | `lib:ev-charger` |
| laddstation-grasklippare | Robot lawn mower, charging dock | 0.7 × 0.6 × 0.35 | 376 | 11 | added | `lib:robot-mower-dock` |
| lampa-bankbelysning | Under-cabinet light, strip | 0.93 × 0.13 × 0.07 | 1016 | 25 | added | `lib:lamp-counter-strip` |
| lampa-banklampa | Under-cabinet light, tube | 1.297 × 0.041 × 0.04 | 188 | 6 | added | `lib:lamp-tube` |
| lampa-fonsterlampa-junis-rum | Window lamp, dome (same geometry) | 0.2 × 0.2 × 0.16 | 828 | 22 | added (same model) | `lib:lamp-window-dome` |
| lampa-fonsterlampa | Window lamp, dome | 0.22 × 0.22 × 0.176 | 828 | 22 | added | `lib:lamp-window-dome` |
| lampa-hall-spottar | three-entity glow | 2.4 × 0.11 × 0.18 | 2084 | 53 | left out | three-entity glow |
| lampa-jordglob | Globe lamp | 0.2 × 0.2 × 0.245 | 952 | 24 | added | `lib:lamp-globe` |
| lampa-julstjarna | Paper star lamp | 0.457 × 0.06 × 0.794 | 160 | 7 | added | `lib:lamp-star` |
| lampa-ljusslinga-uteplats | string lights along this patio | 2.704 × 4.16 × 0.221 | 7680 | 182 | left out | house-specific: string lights along this patio |
| lampa-ljusstake | Candlestick lamp | 0.06 × 0.42 × 0.319 | 3204 | 79 | added | `lib:lamp-candlestick` |
| lampa-matbord | Pendant lamp, brass | 0.54 × 0.54 × 0.915 | 1040 | 27 | added | `lib:lamp-pendant-dining` |
| lampa-spot-dammen | Garden spot light | 0.09 × 0.09 × 0.37 | 536 | 15 | added | `lib:lamp-garden-spot` |
| lampa-svampen | Mushroom lamp | 0.24 × 0.24 × 0.242 | 828 | 21 | added | `lib:lamp-mushroom` |
| lampa-taklampa-entre | Ceiling lamp, round, flush | 0.4 × 0.4 × 0.08 | 508 | 13 | added | `lib:lamp-ceiling-round` |
| lampa-taklampa-garderob | Ceiling lamp, round, flush (same geometry) | 0.4 × 0.4 × 0.08 | 508 | 13 | added (same model) | `lib:lamp-ceiling-round` |
| lampa-taklampa-hall | Ceiling lamp, round, flush (same geometry) | 0.4 × 0.4 × 0.08 | 508 | 13 | added (same model) | `lib:lamp-ceiling-round` |
| lampa-taklampa-kok | kitchen light panel sized to this kitchen | 1.93 × 0.93 × 0.07 | 4064 | 97 | left out | house-specific: kitchen light panel sized to this kitchen |
| lampa-taklampa-sovrum | Ceiling lamp, round, flush (same geometry) | 0.4 × 0.4 × 0.08 | 508 | 13 | added (same model) | `lib:lamp-ceiling-round` |
| lampa-vagglampa | Wall lamp, small | 0.08 × 0.18 × 0.2 | 188 | 6 | added | `lib:lamp-wall-small` |
| lampa-vardagsrum-spottar | Spot rail, ceiling | 3.5 × 0.11 × 0.18 | 2716 | 66 | added | `lib:lamp-spot-rail` |
| ljusstake-matsal | Candlestick lamp (same geometry) | 0.42 × 0.06 × 0.319 | 3204 | 79 | added (same model) | `lib:lamp-candlestick (turned 90 degrees)` |
| ljusstake-sovrum | Candlestick lamp (same geometry) | 0.06 × 0.42 × 0.319 | 3204 | 79 | added (same model) | `lib:lamp-candlestick` |
| madrass-junis-rum | Mattress, single | 0.9 × 1.994 × 0.27 | 564 | 15 | added | `lib:mattress` |
| mark | ground | 31.9 × 24.2 × 0.15 | 72 | 3 | left out | house-specific: ground |
| nedfart | driveway ramp and retaining walls | 8.035 × 5.5 × 3.09 | 9368 | 719 | left out | house-specific: driveway ramp and retaining walls |
| pallkrage-1 | Pallet-collar planter, medium | 1.235 × 3.272 × 0.689 | 1464 | 38 | added | `lib:planter-pallet-medium` |
| pallkrage-2 | Pallet-collar planter, large | 1.308 × 4.37 × 0.78 | 1704 | 44 | added | `lib:planter-pallet-large` |
| pallkrage-3 | Pallet-collar planter, small | 0.8 × 1.2 × 0.348 | 984 | 26 | added | `lib:planter-pallet-small` |
| piano | Piano, upright | 0.786 × 1.248 × 1.12 | 1000 | 26 | added | `lib:piano-upright` |
| rabatt-1 | Flower bed, shrubs and flowers | 4.05 × 1.65 × 1.2 | 4812 | 123 | added | `lib:flower-bed` |
| skap | already in the library as lib:cabinet-blue (generated, same measurements) | 1.12 × 0.687 × 2.164 | 8520 | 210 | left out | already in the library as lib:cabinet-blue (generated, same measurements) |
| skivtallrik | Vinyl record | 0.22 × 0.22 × 0.014 | 244 | 9 | added | `lib:record-disc` |
| skjutdorr-garderob-1 | wardrobe doors | 0.94 × 0.049 × 1.25 | 224 | 7 | replaced (#125) | doors of the `closet` type |
| skjutdorr-garderob-2 | wardrobe doors | 0.972 × 0.049 × 1.25 | 224 | 7 | replaced (#125) | doors of the `closet` type |
| skjutdorr-garderob-3 | wardrobe doors | 0.972 × 0.049 × 1.25 | 224 | 7 | replaced (#125) | doors of the `closet` type |
| skjutdorr-garderob-4 | wardrobe doors | 0.94 × 0.049 × 1.25 | 224 | 7 | replaced (#125) | doors of the `closet` type |
| skrivbord | Desk, long | 0.754 × 2.269 × 0.75 | 424 | 11 | added | `lib:desk-long` |
| spjalsang | Child bed, slatted | 0.689 × 1.216 × 0.78 | 376 | 11 | added | `lib:bed-child` |
| stadrum-bank | Utility counter with doors | 1.532 × 0.389 × 0.91 | 376 | 11 | added | `lib:utility-counter` |
| staket-tradgard | plot fence | 23.95 × 23.1 × 1.35 | 300 | 19 | left out | house-specific: plot fence |
| takfonster | roof window | 1.5 × 2.7 × 2.176 | 72 | 7 | left out | house-specific: roof window |
| terrass-staket | terrace railing | 3.535 × 5.065 × 1.98 | 5160 | 127 | left out | house-specific: terrace railing |
| terrasstak | terrace roof | 3.658 × 4.41 × 3.26 | 1588 | 40 | left out | house-specific: terrace roof |
| trappa-uppe | stairs | 2.147 × 2.163 × 2.45 | 1436 | 87 | left out | house-specific: stairs |
| tv-gym | same design as tv-wall, different proportions; use lib:tv-wall with a size | 1.621 × 0.065 × 0.6 | 200 | 7 | left out | same design as tv-wall, different proportions; use lib:tv-wall with a size |
| tv | TV, flat, wall-mounted | 0.057 × 1.54 × 0.7 | 200 | 7 | added | `lib:tv-wall` |
| tvattho | Utility sink with cabinet | 1.167 × 0.608 × 0.92 | 564 | 16 | added | `lib:utility-sink` |
| ugnsskap | Tall cabinet with built-in oven | 0.527 × 0.794 × 2.1 | 376 | 11 | added | `lib:oven-cabinet` |
| upp-ner-lampa | two-entity (up/down) glow: needs a multi-glow lamp (task) | 0.334 × 0.344 × 0.25 | 212 | 9 | left out | two-entity (up/down) glow: needs a multi-glow lamp (task) |
| ute-mark | ground | 31.9 × 20.7 × 0.09 | 2180 | 67 | left out | house-specific: ground |
| vagg-ovre-ute-sexkant | hexagonal window parts | 0.52 × 0.283 × 0.85 | 60 | 5 | left out | house-specific: hexagonal window parts |
| vaggar-ute-sexkant | hexagonal window parts | 0.52 × 0.283 × 0.35 | 24 | 3 | left out | house-specific: hexagonal window parts |
| varmepump-ror | pipes that glow with this heat pump | 0.374 × 0.05 × 0.5 | 372 | 10 | left out | house-specific: pipes that glow with this heat pump |
| vattenkokare | Electric kettle | 0.185 × 0.15 × 0.21 | 696 | 18 | added | `lib:kettle` |
| vattenkran | Garden tap with hose | 0.725 × 0.526 × 0.45 | 3452 | 84 | added | `lib:garden-tap` |
| verkstad | Workbench with pegboard | 3.241 × 0.6 × 1.25 | 376 | 11 | added | `lib:workbench` |
| vitrinskap | Display cabinet, glass, with plant | 0.729 × 0.36 × 2.166 | 1588 | 41 | added | `lib:display-cabinet` |

Added: 46 models from 53 files (identical lamps, bins and candlesticks share one model), next to the two that were
already in the library (48 in all). Left out: 47 files (see the table); 2 of those already are library models, 1 is a second size of `tv-wall`.

## Pieces drawn for the library (#937)

Most pieces are not imported but drawn in code from usual sizes: `library/models/<id>/model.ts` is one call of `piece({...},
(m, p) => ...)` from `tools/library/parts.ts`, which has the shared parts (round-edged boxes, legs, tops, turned and lofted
shapes, cushions, cabinets with doors and drawers). Families share a file beside it: `storage.ts`, `seats.ts`, `bath.ts`,
`outdoor.ts`. No downloads, no particular product, no brand or product names.

* It stands as at `rot: 0`: back at -y, front to +y, metres, its base at 0. `paint` gives each part's material by role; the first
  is what `material` paints. Say its English and Swedish name, category, search words, the `type` it is placed as, the plan
  symbol (`plan`, `src/app/plan-models.ts`), and `z` when it hangs on a wall or from a ceiling.
* `bun run library:build`, `bun tools/library/names.ts` (names into the editor), `bun run thumbs --only lib:<id>`, then
  `bun test test/library-pieces.test.ts`: size, base, weight, floating parts, doubled and inside-out faces, words, plan and picture.
  Look at it too.
* Kitchen cabinets are not models but the type `kitchen_unit` (docs/format.md): they must keep their handles and frames at any width.

## Things that make a room look lived in (#979)

Small things placed on or beside furniture, drawn in `library/models/<id>/model.ts` with the soft shapes of
`tools/library/lived.ts` (a leaning cushion, a gathered curtain on a rod, a rug and the flat marks on it):

| id | what | stands at |
|---|---|---|
| `cushions-mixed`, `throw-draped` | three leaning cushions for a sofa seat; a throw over an arm | z 0.45, 0.32 |
| `bedding-made` | a duvet turned down, two pillows and a bedspread for a 160 bed | z 0.3 |
| `books-candles`, `fruit-bowl`, `tablecloth` | for a coffee table, a dining table, a cloth hanging over its edges | z 0.45, 0.74, 0.495 |
| `sill-pots-lamp`, `lamp-table-ceramic` | three pots and a small lamp for a deep sill; a ceramic table lamp (both lamps with a light) | z 0.9, 0.75 |
| `worktop-things` | boards, jars and a coffee maker at the back of a worktop | z 0.91 |
| `coats-hat-shelf`, `shoe-rack`, `log-basket` | a hat shelf with coats; a rack of shoes; a basket of birch logs | z 0.85, floor |
| `curtains-sill`, `curtains-floor`, `curtains-floor-wide` | a pair on a rod, 1.4, 1.8 and 2.8 m wide | z 1.05, floor |
| `rug-wool`, `rug-diamonds`, `rug-stripes`, `rug-oriental-faded`, `rug-jute` | rugs of about 1.7 by 2.4 m | floor |

Colours come by role (`fabric`, `dark`, `soft`, ...), so a style or the material picker repaints them. Sizes are natural, and
nothing breaks visibly when an item is stretched 0.5 to 2 times along one axis; curtains come in three widths, since folds
stretch. A rug's pattern stretches with it: border widths grow with the rug. Marks lie just over the rug's top as thin plates,
diagonal lines as single faces at two heights, so nothing is doubled.

An item listed after a table that it overlaps is put on the table (a rug under a dining table goes before the table in the
list), and a size of two numbers for a library model takes its height from the type's catalogue size (0.8 m when the type has
none), not from the model: give all three numbers, or none, for a rug.

## Check

Scratch copy of the owner's `house.yaml` with 53 `model: models/x.glb` lines replaced by `lib:` references, built with
`home-studio build` and compared with the original build node by node (310 nodes): bounds within 3 mm, triangle count,
the shape (mean and spread of the vertices), material colours, roughness, metal, alpha, and every extra
(HA entity, kind, alert, ...) are identical; `twin.json` and `building.json` identical apart from the build id and time.
One item needed an edit (a candlestick modelled turned 90 degrees): size swapped and `rot: 90`.
The proposal for the owner is in the scratchpad (`house-changes.md`), not applied.

## Suggested follow-ups

* Lamps with several glows (up/down wall light, hall spot rail): the library `Glow` material takes one entity.
  A `Glow up` / `Glow down` naming with `lamp: {up: light.a, down: light.b}` would take in two more models.
* The Furniture tab's Library category chips are the catalogue's room categories plus "Library"; the models' own
  categories (Appliances, Lamps, Garden ...) could be chips under Library.
