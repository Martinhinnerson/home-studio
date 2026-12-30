# Paint makers' colour palettes (task #99)

The owner asked whether the Paint tool could pick a paint maker's colours by their names, such as Jotun's
"Form", "Vågskum" and "Kalk". This note covers where such data comes from, whether we may ship it, how a paint
colour should become a screen colour, and a design. It is an investigation, so no product code changed. The
legal points are a reading of public sources, not legal advice.

## Recommendation

**Users bring their own palettes. The repository ships only the code, the format and a small made-up example.**

- No maker grants a licence to redistribute its colour list. Jotun's terms forbid it outright. Bundling a maker's
  palette in an MIT repository would grant rights we do not have.
- A palette is a small JSON file in the user's config folder: `~/.config/home-studio/palettes/<vendor>.json`.
  A CLI command makes that file from what the user already has: a CSV, an Adobe `.ase` swatch file, or text
  pasted from the maker's web page.
- A house refers to a paint through its own material. `materials:` gets an optional `paint:` record
  (vendor, code, name), and `color` stays the required hex. The house renders the same without the palette, on
  another machine and in the Home Assistant card.
- The Paint tool and the Materials tab get a search box over loaded palettes, by name, code or NCS. Picking a
  colour makes, or reuses, a house material.

## How to add your colours

A palette belongs to one house. You add it yourself, from a file you already have. Nothing is downloaded from the web.

1. **Get a list of colours.** Either fill in the template (see 2), or use a swatch file you already own:
   `.ase` (Adobe Swatch Exchange), `.gpl` (GIMP, Inkscape, Krita) or `.json`.
2. **Use the CSV template.** In the editor open **Materials**, **From palette…**, and click **CSV template**. Open the
   downloaded `palette-template.csv` in Excel, Numbers or Google Sheets. Keep the first row. Write one colour per row:
   `code` (the maker's number, kept exactly as typed, so `0101` stays `0101`), `name`, `hex` (like `#e4e7e2`) and, if
   you like, `ncs`. Save as CSV. (On the command line, `home-studio palette template` prints the same file.)
3. **Import it.** In the same dialog, or in the Paint tool under **Paint makers' colours**, click **Import file…** and choose the file, or drag the file onto the editor.
   The editor shows how many colours were read. The palette is named after the file (`Test Paints.csv` becomes
   `test_paints`); importing a file with the same name replaces the old one.
4. **Use it.** Type a name or code in the Paint tool's field, or open **Paint makers' colours** there (or **Materials**,
   **From palette…**) to search by name, code or NCS and see the colours, and click one.
   It becomes a material of the house that you can paint walls with.

The editor saves the palette in the `palettes/` folder next to your `house.yaml`, so it travels with the house. This
needs a house opened from the dev server's list (a folder with `house.yaml`); for a house opened another way, use the
command line: `home-studio palette import colours.csv --vendor mypaints --house path/to/house.yaml`.
If a palette with the same name also exists in your user folder (`~/.config/home-studio/palettes`), the house's own
file is used and the other is ignored. Rows that cannot be read (a missing code, a hex that is not `#rrggbb`) are
skipped and counted; the rest still import.

## 1. Data and rights

### Jotun

- **Website.** Colour pages show only a code and a name, such as "1024 Timeless". They show no hex, RGB, NCS or
  LRV. Names change by market: 1024 is "Timeless" in English, "Tidløs" in Norwegian and "Tidlös" in Swedish.
  [Swedish exterior list](https://www.jotun.com/se-se/decorative/colours/exterior/all-exterior-colours),
  [1024 Timeless](https://www.jotun.com/eg-en/decorative/colours/exterior/all-exterior-colours/cc-2020/1024-timeless).
  The code is the stable key. The name is a label in one language.
- **NCS and HEX table.** Jotun's page for architects lists name, HEX and NCS for each colour of a chart, for
  example `4638 BYGE | #657078 | S6010-R90B`. It has no download.
  [NCS- og HEX-koder](https://www.jotun.com/no-no/decorative/colours/colour-tools/ncs-and-hex-colour-codes-architect-tools).
- **Plugins.** "Jotun Digital Colour Palette" is a free plugin for Archicad, SketchUp and Revit, with NCS and HEX
  codes, product advice and gloss. It comes as installer zips and states no licence.
  [Jotun Digital Colour Palette](https://www.jotun.com/no-no/decorative/professional/farger/jotun-digital-colour-palette).
- **Printed colour cards (PDF).** These list NCS, sRGB and "Luminans" for each colour. One example: 20217 Muted
  Coral, NCS 3234-Y69R, sRGB 187-125-105, Luminans 26.153. Luminans is presumably CIE Y, which is close to LRV.
  The cards warn that colours may not match NCS samples exactly, and that light, gloss and surface change how a
  colour looks.
  [2026 Norwegian card](https://www.jotun.com/contentassetsjot03/81089692d8ea403c8b9e61e7bb72687b/jotun_eca_128-cc-2026_no.pdf).
- **No public API** was found.
- **Terms of use.** The terms say: "content as well as the selection and arrangement of the content … are fully
  owned by Jotun". Visitors may "store extracts … and print copies … for your personal, non-commercial use
  only". Any other "reproductions … distribution or storage … without the prior written permission of Jotun is
  prohibited". Norwegian law governs.
  [Terms and conditions](https://www.jotun.com/ae-en/about-jotun/legal/terms-and-conditions).
  A user keeping their own copy for their own house fits the personal-use allowance. Us publishing it does not.

### Sherwin-Williams

- It offers official downloads: Excel and PDF files with name, number, locator number, RGB and hex, plus Adobe
  `.aco` and `.ase` files and AutoCAD `.acb` files. These carry no LRV.
  [Downloadable Color Palettes](https://www.sherwin-williams.com/architects-specifiers-designers/color/color-tools/downloadable-color-palettes).
- The site's terms give a limited licence to view and download for personal use. Product names are treated as
  trademarks. [Terms of use](https://www.sherwin-williams.com/terms-of-use/).
  So the data is easy for a user to import, and not ours to redistribute.

### Benjamin Moore, Alcro, Beckers, Flügger, Caparol

- **Benjamin Moore** offers palettes for design software on its pages for architects and designers. No public
  API was found. Third-party APIs such as [PaintDB](https://paintdb.com/api/v1) and
  [CompositePaint](https://compositepaint.com/api/) list Benjamin Moore colours, but their right to do so is
  unclear. Using them would carry the maker's database right into our product, so they are not recommended as
  a source. [benjaminmoore.com/architects](https://www.benjaminmoore.com/en-us/architects).
- **Alcro** says it uses NCS throughout, and every sample in its stores carries an NCS notation
  ([NCS × Alcro](https://ncscolour.com/pages/together-in-colour-alcro)). No digital download was found.
- **Beckers** and **Flügger** turned up no official digital download in these searches. Both use NCS notations
  on their colour cards.
- **Caparol** (Germany) is an example of a maker that publishes sRGB values and ASE files on a download page.
  [Digital colour collections](https://www.caparol.de/en/service/digital-service/digital-colour-collections).

### Law

- **Copyright.** Single facts, such as "this code has this hex", are not protected by copyright. A compilation is
  protected only by an original selection or arrangement.
  [Feist v. Rural, 499 U.S. 340](https://www.law.cornell.edu/supremecourt/text/499/340).
  Short names like "Kalk" are very unlikely to be protected as works. A curated card of 128 colours, as a
  selection, might be.
- **EU database right** ([Directive 96/9/EC, art. 7](https://eur-lex.europa.eu/eli/dir/1996/9/oj/eng)). A maker
  that has made a substantial investment in obtaining, verifying or presenting a database can forbid the
  extraction or re-utilisation of all, or a substantial part, of it. That holds even when each item is a bare
  fact. The right lasts 15 years and renews with substantial new investment. A paint maker's colour list, which
  is measured, verified and kept up to date, is very likely protected. Jotun is in the EEA and Alcro, Beckers
  and Flügger are in the EU, so this applies. Lawful users may take insubstantial parts; this is what allows a
  user to store a few colours in a house file.
- **Trademarks.** Brand and product-line names are registered, for example
  [BENJAMIN MOORE CLASSIC COLORS](https://trademarks.justia.com/785/57/benjamin-moore-classic-78557657.html).
  Sherwin-Williams treats product names as trademarks
  ([brand guidelines](https://www.sherwin-williams.com/brand)). Naming a maker to say which paint a user chose
  is ordinary descriptive use. Shipping a "Jotun palette" with their names and logos could suggest an
  endorsement. The UI should name the vendor only as the user's own label.
- **Conclusion.** A maker's palette cannot be bundled in an MIT repository without written permission. It must be
  something the user imports for their own use. A house file may hold the few colours the house uses, an
  insubstantial part. Asking Jotun for permission is possible, and is a question for the owner.

### NCS

- The NCS system, its notations and its marks belong to NCS Colour AB. It says commercial use needs a licence.
  "Digital colour collections or colour lists that refer to NCS" must carry its marking text, and installed
  databases must have a click-through acceptance.
  [About NCS](https://ncscolour.com/about), [NCS Inside licence](https://ncscolour.com/pages/ncs-inside),
  [NCS trademarks and marking (PDF)](https://cdn.shopify.com/s/files/1/0755/7775/3921/files/NCS_Trademarks_and_Marking_2023.pdf),
  [ASTM E2970](https://standards.iteh.ai/catalog/standards/astm/dd9a02d7-100d-4b17-8511-b1a4e8e24111/astm-e2970-22).
- NCS → RGB conversions are approximate. NCS is defined by perception, not by a colorimetric formula, and the
  official conversions are NCS's own products (NCS+ web app, Colourpin).
  [Wikipedia: Natural Color System](https://en.wikipedia.org/wiki/Natural_Color_System),
  [W3Schools NCS](https://www.w3schools.com/colors/colors_ncs.asp) (which marks its values "non official").
- **For home-studio:** store an NCS notation as plain text the user imported, and show it. Do not ship an NCS →
  RGB converter or an NCS colour table, and do not turn NCS into colours ourselves. A palette entry must carry
  its own hex. The NCS field is a label for search and display.

## 2. Colour accuracy

- **Hex and RGB on cards are sRGB, gamma encoded.** The editor already treats every material `color` as sRGB.
  `src/export/glb.ts` writes linear `baseColorFactor` through `srgbToLinear` (as glTF requires). Three.js
  renderers use `outputColorSpace = SRGBColorSpace` (`src/app/look.ts`, `src/viewer/core.ts`). A paint hex
  should therefore go straight into `materials.<id>.color` unchanged. It needs no conversion.
- **LRV ≈ CIE Y × 100**, the luminance factor of the paint under a standard light
  ([Resene on LRV](https://www.resene.co.nz/homeown/problem-solver/light-reflectance-values-LRV.htm),
  [BS 8493](https://knowledge.bsigroup.com/products/light-reflectance-value-lrv-of-a-surface-method-of-test?version=standard)).
  The sRGB hex has its own luminance: Y = 0.2126 R + 0.7152 G + 0.0722 B on linear channels. If a palette gives
  both, comparing them is a cheap sanity check for an import error. A large gap means a bad row or a wrong
  column. LRV cannot correct the hex: the maker's hex is already their best screen match.
- **Screens only approximate paint.** Gloss, texture, the lit room, metamerism and the screen's own gamut all
  differ, and makers say so on their cards. The 3D views add lighting and ACES tone mapping. The editor uses
  exposure 0.8 (`look.ts`, see #63) and the card uses 1.0. Tone mapping darkens and desaturates pale colours,
  so a wall in the 3D view will not match the swatch. The picker should show the flat sRGB swatch, and say once
  that the swatch is the maker's screen value and that a physical sample is the reference.
- **Today:** a material is `{key, name, color (#rrggbb sRGB), rough, metal, alpha, extras}` (`src/geom/materials.ts`).
  A house refers to a library id, a plain `#rrggbb` or its own `materials:` entry. The Paint tool
  (`src/app/tool-paint.ts`) has six built-in five-colour rows (Linen, Jewel …), eight recent colours in
  localStorage, a text field (`material id or #rrggbb`) and a colour input. A paint goes on walls as a full-height
  band, through `wall.paint`. The Materials tab (`src/app/materials-library.ts`) lists the house's own
  materials and the library, with search and categories. "New material…" writes `materials:` through
  `material.add` (#124, `src/core/ops/material.ts`). Its fields are name, color, rough, metal, alpha, like,
  pattern, scale and cover. A plain hex painted on a wall carries no name, so today a user who wants "Vågskum"
  must add a material by hand.

## 3. Design

### Palette file

`~/.config/home-studio/palettes/<vendor>.json`, next to the existing `ha.json`. It lives outside the repository
and outside the house file.

```json
{
  "format": "home-studio-palette/1",
  "vendor": "jotun",
  "label": "Jotun (my import)",
  "source": "pasted from jotun.com, 2026-12",
  "colours": [
    { "code": "0000", "name": "Example White", "hex": "#f1eee6", "ncs": "S 0502-Y", "lrv": 86 }
  ]
}
```

- `code` and `hex` are required. `name`, `ncs`, `lrv` and `collection` are optional. `names: {sv, no, en}` is
  optional too, because Jotun's names depend on the market. Codes are strings, since leading zeros matter.
- The vendor id is lowercase `a-z0-9_`. It is a label the user chose and is not checked against a list.
- The repository ships `test/fixtures/palettes/example.json` with made-up colours only, for tests and docs.

### In house.yaml

A paint is a house material with a `paint:` record. Walls, floors and items keep referring to material ids as
they do today:

```yaml
materials:
  vagskum:
    name: Vågskum
    color: "#e9e6dc"          # required: the house renders from this alone
    paint: {vendor: jotun, code: "<code>", name: Vågskum, ncs: "S 0502-Y"}
```

- `color` stays required, so the builder, the GLB and the card need no palette. `paint` is metadata: the builder
  passes it through to the glTF material's `extras` (`paint_vendor`, `paint_code`, `paint_name`).
- When the palette is present and its hex for that code differs from `color`, the editor offers "update to
  palette colour". It never changes the colour silently.
- Several walls with one paint share one material. Renaming or recolouring the paint is then one edit (`material.set`).

### UI

- **Paint tool:** a "Paint colours" block above the built-in rows. It has a search field over every loaded
  palette (name, code, NCS, any-language name; accent-folded, so "vagskum" finds "Vågskum"). Results are a grid
  of swatches with name and code, plus LRV when present. Choosing one finds a house material with the same
  `paint.vendor` and `paint.code`, or makes one through `material.add` in the same undo step, then arms the
  tool with that material id. A "This house" row lists the paints already used.
- **Materials tab:** a "Paint" category for house materials that have `paint:`. The card shows vendor and code.
  The "New material…" dialog gets "From palette…", which uses the same search.
- **Inspector:** a wall face's finish shows "Vågskum (jotun <code>)" instead of the material id.
- With no palettes loaded, the block says how to import one (`home-studio palette import`), and links to this
  note.

### CLI

- `home-studio palette import <file|-> --vendor jotun [--label …] [--format csv|ase|json|text]`
  - **csv/tsv:** header detection for code, name, hex, r/g/b, ncs and lrv.
  - **ase:** Adobe Swatch Exchange, with RGB entries.
  - **text:** lines like `4638 BYGE | #657078 | S6010-R90B`, as copied from a maker's page.
  - The command writes `~/.config/home-studio/palettes/<vendor>.json` and reports rows kept and skipped. It
    warns when the hex luminance and the LRV disagree by more than about 10.
- `home-studio palette list` / `palette search <query>` / `palette remove <vendor>`.
- The dev server serves `GET /api/palettes`, the merged list from the config folder, like `/api/ha/settings`.
- It never fetches from a maker's website. The user brings the file.

### Home Assistant card

The card needs nothing. Colours arrive in the GLB as `baseColorFactor`. The paint record may ride along in
material `extras`, so that later a card tooltip could show "Vågskum". That would be a separate, optional change
in ha-home-studio.

## 4. Proposed tasks

Filed with the labels `agent-ready` and `paint`, in order:

1. #184: Palette format: `src/core/palette.ts` (types, `parsePalette`, validation), the made-up example fixture, and unit tests.
2. #185: `paint:` on house materials: `material.add`/`material.set`, the schema, `docs/format.md`, and extras in the GLB.
3. #186: CLI `palette import|list|search|remove`, with csv, ase and pasted-text readers, writing to the user config.
4. #187: Dev server `GET /api/palettes`, and the editor loading it.
5. #188: Paint tool: a searchable palette picker that makes or reuses a material with `paint:`.
6. #189: Materials tab "Paint" category, "From palette…", and paint names in the inspector.
7. #190: An "update to palette colour" check, plus a swatch-versus-render note in the picker.

Filed as `needs-owner`: #191, a question task covering the questions below.

## Open questions for the owner

1. Is "bring your own palette" enough, or should we write to Jotun (and others) to ask permission to ship their
   palettes, with their NCS marking?
2. Where do you get Jotun colours? From the web page's NCS/HEX table, from the plugin, from a PDF card, or from
   typing the few you used? The importer to build first depends on the answer.
3. Should names follow one language (Swedish for your house), or keep every name a palette has?
4. Should palettes also be possible per house, in a file next to house.yaml, so a shared house carries its
   palette? Only the used colours are stored today.
5. Should the HA card show paint names (a tooltip in ha-home-studio), or is the editor enough?

## 5. Palette file reference (implemented, task #184)

Code: `src/core/palette.ts`. Example: `test/fixtures/palettes/example.json` (invented colours, not a maker's data).
Tests: `test/palette.test.ts`.

| Field | Required | Notes |
|---|---|---|
| `format` | yes | exactly `"home-studio-palette/1"` |
| `vendor` | yes | lowercase `a-z0-9_` |
| `label`, `source` | no | free text |
| `colours[].code` | yes | non-empty string; a number is an error, since leading zeros matter |
| `colours[].hex` | yes | sRGB `#rrggbb`, stored lowercase |
| `colours[].name` | no | |
| `colours[].names` | no | `{lang: name}`, language codes such as `sv`, `no`, `en` |
| `colours[].ncs` | no | text for search and display; never converted to a colour |
| `colours[].lrv` | no | number 0–100 |
| `colours[].collection` | no | |

- `parsePalette(textOrValue)` returns `{ok: true, palette, warnings}` or `{ok: false, errors}`. Every issue is
  `{path, message}` with a path such as `colours[3].hex`; all errors are collected, not only the first. A row with an
  error is not silently dropped: the whole parse fails. `formatIssues` prints one line per issue.
- Warnings (the palette is still usable): an `lrv` further than 10 from the luminance of the hex (`hexLuminance`,
  CIE Y ×100 from linearised sRGB), and a repeated `code`.
- `searchPalettes(palettes, query)` matches name, every-language name, code and NCS. It ignores case and accents
  ("vagskum" finds "Vågskum"), needs every word of the query to match, ignores spaces and hyphens in NCS
  ("s1002g" finds "S 1002-G"), and lists exact code, exact name, prefix, then substring matches.

## 6. CLI reference (implemented, task #186)

Code: `src/cli/palette.ts`. Tests: `test/palette-cli.test.ts` (temporary config folder, invented colours, an .ase
file built in the test).

```
home-studio palette import <file|-> --vendor <id> [--label T] [--source T] [--format csv|ase|json|text] [--json]
home-studio palette list [--json]
home-studio palette search <query...> [--limit N] [--json]
home-studio palette remove <vendor> [--json]
```

- Files go to `<config>/palettes/<vendor>.json`; `HOME_STUDIO_CONFIG` overrides `~/.config/home-studio`. Import
  replaces that vendor's file and writes nothing when validation fails.
- The format is detected (ASE header, `.csv/.tsv/.json`, a header row with `code`/`hex`, else text); `--format` forces it.
- **csv/tsv:** comma, semicolon or tab. Header names are matched loosely (`Code`, `Number`, `Name`, `Hex`, `R/G/B`,
  `NCS`, `LRV`, `Collection`). A `code` column and a `hex` (or r, g, b) column are required. Rows without a valid
  colour or code are skipped and reported.
- **ase:** RGB swatches only (CMYK, Lab and gray are skipped and reported, never converted). A group name becomes
  the collection. A name such as `4638 Byge` becomes code `4638`, name `Byge`; otherwise the whole name is the code.
- **text:** one colour per line; a `#rrggbb` is required. An NCS notation (`S 6010-R90B`) and `LRV 12` are picked out
  wherever they stand; the rest splits on `|`, tabs, `;` or double spaces into code and name. Lines without a hex are skipped.
- Output: kept and skipped counts, skipped rows with the reason, and `parsePalette` warnings (LRV far from the hex
  luminance, repeated codes) on stderr; errors fail the import. `--json` prints one JSON object (`ok`, `kept`,
  `skipped`, `warnings`, or `error` and `issues`). Exit code 1 on failure.

## 7. Palette drift (implemented, task #190)

`paletteDrift(materials, palettes)` in `src/core/palette.ts` lists house materials whose `paint` (vendor, code) is in a
loaded palette with a hex different from the material's `color`. Nothing changes silently.

- **CLI:** `home-studio palette drift <house.yaml> [--fix] [--json]` lists them; `--fix` sets the palette colour with `material.set`
  (comments kept). Tests: `test/palette-drift.test.ts`.
- **Editor:** the Paint tool's picker shows a notice per drifted material with an "Update colour" button (one undo step).
  The picker also carries the swatch-versus-3D note (#188). Browser check: `test/browser/palette-picker.ts`.

## 8. Per-house palettes (implemented, task #205)

- **Lookup order.** `<house folder>/palettes/*.json` first, then the user's config folder. A vendor present in both
  comes from the house only (`mergePalettes`). `GET /api/palettes?house=<name>` returns the merged list and `own`, the
  vendors that come from the house. `palette list|search|remove|drift` take `--house <house.yaml>`.
- **Importing.** `palette import <file> --vendor <id> --house <house.yaml>` writes `<house folder>/palettes/<id>.json`.
  Formats: csv (header with `code` and `hex`, or `r,g,b`; `name`, `ncs`, `lrv`, `collection` optional), ase (RGB
  swatches), gpl (`R G B name` lines; "4638 Byge" splits into code and name), json and pasted text.
- **In the editor.** The palette picker has **Import file…** and a **CSV template** link; dropping a `.csv`, `.json`,
  `.ase` or `.gpl` file on the editor does the same. Both `POST /api/palettes/import?house=<name>&file=<file name>`
  with the file as the body and the header `x-home-studio: 1`. The server resolves `house` against its own list of
  houses, makes the vendor from the file name (`a-z0-9_`), and writes only `<house folder>/palettes/<vendor>.json`,
  at most 5 MiB.
