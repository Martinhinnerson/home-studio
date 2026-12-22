# What ha-house3d still does that Studio doesn't (#270, R1)

Inventory of 2026-12-22, against ha-house3d `b574590` (read only) and this repository. Legacy paths are relative to ha-house3d, Studio paths to this repository. Nothing was deleted. The card editor's gestures and look are covered separately in [house3d-reuse.md](house3d-reuse.md).

## Summary

- **Building is already moved.** `home-studio-ha build` runs Studio's CLI. `house.glb`, `twin.json` and `building.json` were byte-identical to `build` here for small-villa and bungalow.
- **The legacy `check` is now the weak side.** It validates against its own older schema and rejects `format: 1`, so it fails hillside-house and the output of `convert`, both of which build.
- **Missing in Studio:** publishing to Home Assistant, the phone measuring page, the card's notes and wishes, the stand-alone register server, headless screenshots of the card on made-up states, device pictures, and the "from plan / from photos" agent guides.
- **Partial:** drawings (one floor per run, no inner room sizes on the sheet, different default scale) and the property set names in IFC.
- **Ported in this slice:** the 1.9 m headroom line and usable area on drawings (`src/export/headroom.ts`, `test/export-headroom.test.ts`).

## How it was compared

Run: legacy `check`, `build`, `drawings --no-pdf`, `measure`, `serve`, `notes` (local register), `publish` (without credentials, and to a fake endpoint on 127.0.0.1), `apply-edits`, `convert`; Studio `check`, `build --ifc`, `drawing`, `preview --view plan`, `health`, `assets`, `library`, `convert`. Legacy commands ran from its existing environment (`.venv/bin/python -B -m home_studio_ha`, `HOUSE3D_STUDIO` set to this checkout), with output in a temporary folder. Both IFC files of each example passed `ifcopenshell.validate` with no messages.

Read, not run: everything that starts Chrome directly (`shots`, `drawings` with PDF), anything that needs Home Assistant (`notes` on a to-do list, `card/device_images.py`), and the scripts that write into the legacy tree. Its unit tests were not run.

## Inventory

Status: **covered**, **partial**, **missing**, **dropped** (deliberately), **stays** (belongs to the integration, not to authoring).

| # | Legacy | Studio equivalent | Status | Evidence |
| --- | --- | --- | --- | --- |
| 1 | `build` (`builder/home_studio_ha/__main__.py`, `studio.py`) | `build` (`src/cli/main.ts`, `src/build.ts`) | covered | Run: all three files byte-identical on both examples |
| 2 | `check` (`builder/home_studio_ha/spec.py`) | `check [--strict]` (`src/cli/main.ts`, `src/core/validate.ts`) | covered | Run, table below |
| 3 | `schema/house.schema.json` | `schema/house.schema.json` | covered | Compared: no property exists only in the legacy schema; Studio adds terrain, roofs, features, build-up, format and more |
| 4 | Stable object ids (`spec.py` `uids`) and element ids (`elements.py`) | `src/core/spec.ts`, `src/export/elements.ts`, `src/export/twin.ts` | covered | The identical builds in row 1; `elements.py` is imported by no legacy module |
| 5 | `drawings`: A3 1:50 SVG sheets (`drawings/plans.py`) | `drawing` (`src/cli/drawing.ts`, `src/export/drawing.ts`); the editor's export (`src/app/drawing-export.ts`) | partial | Run. See "Drawings" below |
| 6 | `drawings`: `plans.pdf`, all floors in one file | `drawing --out x.pdf` writes one floor (`src/export/pdf.ts`) | partial | Legacy read, not run; Studio writes a one-page PDF |
| 7 | `drawings`: `measurements.csv` | `drawing --list x.csv` | covered | Run: same openings and rooms, plus bungalow's angled-wall window; Studio adds heights, one row per room instead of two |
| 8 | 1.9 m headroom line and area (`plans.py` `headroom`) | `src/export/headroom.ts` | covered (ported) | Run on a synthetic loft: both say 13.7 m² |
| 9 | `drawings`: `house.ifc` (`drawings/ifc.py`) | `build --ifc` (`src/export/ifc.ts`, [ifc.md](ifc.md)) | partial | Run: walls, doors, openings, slabs, spaces, stairs match; Studio adds furniture, lamps, roof, chimney, garden, one cladding piece (small-villa) and one window in an angled wall (bungalow). Property sets are `Pset_HomeStudio`, not `Pset_House3D`, with other names |
| 10 | `measure`: phone page, sketch per floor, typed sizes and dragged walls (`measure/__init__.py`, `template.html`) | none. The editor's Measure and Dimension tools and row 7 are not the same | missing | Run: writes `measure.html`; no reader of `measurements.json` here |
| 11 | Applying measurements to the house (`.claude/skills/home-studio-measure`) | `edit` batches exist (`src/cli/edit.ts`); no importer | missing | Read. Legacy has an agent do it by hand |
| 12 | `serve`: card page with register and measure APIs | none | missing | Run: `/`, `/twin.json`, `/measure.html`, `/api/register`, `/api/measure` answered; PUTs saved |
| 13 | House register: properties, links, notes, zones | `build --register` reads it (`src/build.ts`); the viewer takes an adapter (`src/viewer/contract.ts`) | partial | Read. Nothing here writes the file outside Home Assistant |
| 14 | `notes list/done/ask` (`notes.py`) | none. `tasks/` is for this project, not the card | missing | Run on a local register wish; to-do list read, not run |
| 15 | `preview`: the card on made-up states (`preview/preview.html`) | Render mode with simulated states (`src/app/render-mode.ts`, `src/app/render-sim.ts`) | partial | Read. Studio renders its draft, not the installed card with its weather and query keys |
| 16 | `shots`: headless pictures with a query per shot | `preview --view iso` (`src/cli/preview.ts`): no states or weather | partial | Read, not run |
| 17 | `publish`: build and upload (`__main__.py` `upload`) | none | missing | Run against a fake endpoint: multipart `house.glb`, `twin.json`, `building.json` to `/api/home_studio/upload`, bearer token, falls back to `/api/house3d/upload` |
| 18 | `home-studio.toml` defaults (`config.py`) | none; arguments only | missing | Read |
| 19 | `card/device_images.py`: product pictures for the Devices layer | none | missing | Read, not run (needs Home Assistant) |
| 20 | Furniture kit for the card (`frontend/furniture/`, `scripts/catalogue_thumbs.py`) | `library/`, `tools/thumbs/thumbs.ts`, `tools/library/build.ts`, `library` command | covered | Read. No card module fetches `furniture/` any more |
| 21 | Agent guides: from a plan, from photos (`.claude/skills/`) | [agent-guide.md](agent-guide.md) covers editing an existing house | missing | Read |
| 22 | Agent guide: bind Home Assistant | Entity picker (`src/app/ha-picker.ts`, `src/ha/match.ts`) | partial | Read. Picking by hand is covered; proposing a table of bindings is not |
| 23 | `scripts/build-demo.sh` | `bun run build:site` (`tools/site.ts`) | partial | Read. Studio's demo is the editor; the legacy one is the card on states |
| 24 | `apply-edits` | the editor writes the source | dropped | Run: prints that there is nothing to apply (#203) |
| 25 | `convert` (Blender scripts) | `convert`, `tools/debake/debake.ts` | dropped | Run: legacy refuses and points here; Studio's `convert` output passes its `check` |
| 26 | `card/install.py`, `card/bundle_example.py`, `card/vendor_three.py`, `scripts/check-js.sh`, `custom_components/` | R2 (#271) for the viewer bundle | stays | Read |

### `check` on the same inputs (row 2)

| Input | Legacy exit | Studio exit |
| --- | --- | --- |
| small-villa, bungalow | 0 | 0 |
| hillside-house, or `convert` output (`format: 1`) | 1 | 0 |
| duplicate key, unknown top-level key, repeated floor id or object id, opening outside its wall, wrong `opens` | 1 | 2 |
| unknown material | 0 (build fails) | 0, `--strict` 2 |
| unknown furniture type | 0 (build fails) | 0, also with `--strict` (build fails) |
| misspelled floor key (`heigt:`) | 0 | 0, also with `--strict` |

### Drawings (row 5)

Legacy has one fixed layout: A3 1:50, inner size under each room name, the list and a "drawn from the model, check on site" note on the sheet. Studio picks a scale that fits and offers layers, units, A4 and a site plan. With its margins the small-villa ground floor and both bungalow floors do not fit A3 at 1:50, so they come out 1:100. Studio's inner room sizes are in the CSV only. Neither trims walls under a sloping ceiling.

## Gaps by user value, with proposed tasks

1. **Publish a built house** (row 17). `publish <house.yaml|dir>` belongs with E7 (#245). Accept: against a fake integration it sends the same three parts as legacy, refuses a mismatched `glb`/`twin` pair, shows what it would send unless confirmed, and an interrupted upload leaves the old pair.
2. **Measure on site and bring it back** (rows 10, 11). Accept: from small-villa, type one room width and one window width on a 375 px screen, offline; import shows an edit preview, one undo step reverts it, comments survive.
3. **Drawing set** (rows 5, 6). Accept: one command writes a PDF with a page per floor; small-villa fits A3 at 1:50 or the refusal is documented; inner room sizes can be shown.
4. **Notes and register without the card** (rows 13, 14). Accept: list, answer and close a register wish and a fake-HA to-do note; ids and unknown fields survive.
5. **Card preview and screenshots** (rows 15, 16), with R2 (#271). Accept: the same build and fake states give matching pictures in Studio and the packaged card.
6. **Agent guides from a plan and from photos** (rows 21, 22). Accept: an agent builds a small public example from a supplied plan image using only this repository's guide and commands.
7. **IFC property names** (row 9). Accept: decide whether anyone reads `Pset_House3D`; if so write both, else note the change in ifc.md.
8. **Project defaults and device pictures** (rows 18, 19). Accept: a config file supplies house and output folder; pictures are fetched against fake data only.

Outside parity, found on the way: `check` accepts an unknown furniture type that `build` rejects, and ignores misspelled floor keys. Accept: both are reported by `check --strict` with the path.

Legacy-side follow-up (in ha-house3d): make `home-studio-ha check` call Studio's `check`. Accept: hillside-house passes and the table's failing inputs still fail.

## Retirement gates

A legacy path may be deleted only after its gate passes on public examples. Rows not listed are dropped or stay.

| Rows | Gate |
| --- | --- |
| 1, 4 | `home-studio-ha build` still only calls Studio, and published ids match an earlier build of both examples |
| 2, 3 | Legacy `check` delegates to Studio `check`; its `tests/test_spec.py` cases pass through it; then `spec.py`, `elements.py` and the second schema go |
| 5, 6, 7, 8 | `test/export-drawing.test.ts` and `test/export-headroom.test.ts` pass, task 3 is done, and a printed sheet is measured with a ruler |
| 9 | `test/export-ifc.test.ts` passes, `ifcopenshell.validate` is clean for the examples, task 7 is decided |
| 10, 11, 12 | Task 2 is done and an existing `measurements.json` imports |
| 13, 14 | Task 4 is done against the installed integration's register format |
| 15, 16, 23 | Task 5 is done and the demo page has an equivalent |
| 17, 18 | Task 1 is done, including rollback; one real publish approved by the owner |
| 19 | Studio fetches the pictures, or the owner drops the layer's pictures |
| 20 | The integration's tests and a card run pass without `furniture/` |
| 21, 22 | Task 6 is done |

## Not verified

- Chrome-based legacy output (`shots`, the PDF) and anything against a real Home Assistant.
- `build --register` was not compared; both sides run the same Studio code.
- Printed accuracy on paper.
