# What ha-home-studio still does that Studio doesn't (#270, R1)

Inventory of 2026-12-22 (statuses brought up to date 2026-12-25, #396), against ha-home-studio `b574590` (read only) and this repository. Legacy paths are relative to ha-home-studio, Studio paths to this repository. Nothing was deleted. The card editor's gestures and look are covered separately in [card-editor-reuse.md](card-editor-reuse.md).

## Summary

- **Building is already moved.** `home-studio-ha build` runs Studio's CLI. `house.glb`, `twin.json` and `building.json` were byte-identical to `build` here for small-villa and bungalow.
- **The legacy `check` is now the weak side.** It validates against its own older schema and rejects `format: 1`, so it fails hillside-house and the output of `convert`, both of which build.
- **Done since (2026-12-25):** the drawing set (#352), guided measuring (#262, first slice), publishing (#245, first slice), `check --strict` (#351), binding Home Assistant (#367, commission), and in #396 `notes`, `card-info`, `preview --states` and `notes --shots` (the card on made-up states), the from-plan and from-photos guides and the IFC property set decision.
- **Still missing in Studio:** the offline phone measuring page, the stand-alone register server, device pictures, and a defaults file.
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
| 5 | `drawings`: A3 1:50 SVG sheets (`drawings/plans.py`) | `drawings --pdf` (`src/cli/drawings.ts`, `src/export/drawing-set.ts`), `drawing` for one sheet | covered (#352) | A3 1:50 by default, a floor that does not fit says why; the `sizes` layer puts inner room sizes on the sheet. Every title block says "Check measurements on site" in the house's language, as the legacy sheets did; an own note replaces it, `--no-check` or the tick in the three export dialogs leaves it out (`test/drawing-check-line.test.ts`) |
| 6 | `drawings`: `plans.pdf`, all floors in one file | `drawings <house> --pdf set.pdf` | covered (#352) | A page per floor, plus site, schedules, sections and electrical pages on request |
| 7 | `drawings`: `measurements.csv` | `drawing --list x.csv` | covered | Run: same openings and rooms, plus bungalow's angled-wall window; Studio adds heights, one row per room instead of two |
| 8 | 1.9 m headroom line and area (`plans.py` `headroom`) | `src/export/headroom.ts` | covered (ported) | Run on a synthetic loft: both say 13.7 m² |
| 9 | `drawings`: `house.ifc` (`drawings/ifc.py`) | `build --ifc` (`src/export/ifc.ts`, [ifc.md](ifc.md)) | covered | Walls, doors, openings, slabs, spaces, stairs match; Studio adds more. `Pset_House3D` is not written: nothing reads it, its values are in `Pset_HomeStudio` (decided 2026-12-25, ifc.md) |
| 10 | `measure`: phone page, sketch per floor, typed sizes and dragged walls (`measure/__init__.py`, `template.html`) | `measure start|next|record|apply` (`src/cli/measure.ts`, guided session in `<house>.measure.yaml`) | partial (#262) | A guided session on the CLI and in the editor; no phone page that works offline, no reader of legacy `measurements.json`. Follow-up of #262 |
| 11 | Applying measurements to the house (`.claude/skills/home-studio-measure`) | `measure apply` | covered (#262) | Recorded values become one edit, marked confirmed |
| 12 | `serve`: card page with register and measure APIs | the editor's server (`bun run dev`); `publish` for the card | partial | No stand-alone card page with a register API; the card runs in Home Assistant (R2, #271) |
| 13 | House register: properties, links, notes, zones | `build --register` reads its sizes (`src/build.ts`); `notes` and the editor's Wishes list work its wishes; `card-info list|set|remove` edits properties and links (`src/cli/card-info.ts`) | covered (#396) | `test/cli-card-info.test.ts`. The card reads `props` and `links` from the register only (`home-studio-info.js`), so the editor's `info` in the house file does not replace them. Zones: no legacy command or card control writes `zones` (the card server and `serve` set `items` only), so no command; Studio's renovated parts are `buildup_zones` in the house file; existing zones are kept |
| 14 | `notes list/done/ask` (`notes.py`) | `notes list|done|ask` (`src/cli/notes.ts`, `src/core/notes.ts`) | covered (#396) | `test/cli-notes.test.ts`: register wishes r1… keep unknown fields; a fake HA to-do list sees only `todo.get_items` and `todo.update_item`. `notes list --shots DIR` draws each register wish's place (`src/cli/card-shots.ts`); a to-do note's own camera (`cam=`) is not used yet |
| 15 | `preview`: the card on made-up states (`preview/preview.html`) | Render mode with simulated states (`src/app/render-mode.ts`, `src/app/render-sim.ts`); `preview --states` | covered for the 3D view (#396) | `test/card-shots.test.ts`, `test/browser/card-shots.ts`: the viewer the card is built on. The card's dashboard pages, room sheet, alarm and information panel are the integration's and stay in its own preview |
| 16 | `shots`: headless pictures with a query per shot | `preview --states FILE --shot WHAT …` (`src/cli/card-shots.ts`, `src/cli/card-states.ts`) | covered for the 3D view (#396) | One states file (a scenario file) per run, a floor, room, item, saved view or camera per shot, one browser start, a JSON result; Home Assistant is never contacted |
| 17 | `publish`: build and upload (`__main__.py` `upload`) | `publish plan|apply|rollback|status` (`src/cli/publish.ts`) | partial (#245) | Plan, approval hash and rollback to a folder target or Home Assistant; follow-up of #245 |
| 18 | `home-studio.toml` defaults (`config.py`) | project folders (`project.yaml`, #398) name the house; HA_URL/HA_TOKEN or the editor's settings name Home Assistant | partial | No file for an output folder or tool paths; arguments only. Low value: no command needs more than the house and `--out` |
| 19 | `card/device_images.py`: product pictures for the Devices layer | none | missing | Read, not run (needs Home Assistant) |
| 20 | Furniture kit for the card (`frontend/furniture/`, `scripts/catalogue_thumbs.py`) | `library/`, `tools/thumbs/thumbs.ts`, `tools/library/build.ts`, `library` command | covered | Read. No card module fetches `furniture/` any more |
| 21 | Agent guides: from a plan, from photos (`.claude/skills/`) | [agent-guide.md](agent-guide.md) "Starting from a plan", "Matching photos" | covered (#396) | Rewritten for Studio's commands (`new`, `underlay.set`, edit ops, `guess`, `preview`); tried end to end on a made-up cabin plan (an agent with only the guide and `--help`): all walls, rooms and openings right; what it showed is fixed |
| 22 | Agent guide: bind Home Assistant | Entity picker, `place-guide` (#367), `commission` (ranked bindings, approve by id or score) | covered | Proposing a table of bindings is `commission --json` |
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

Legacy has one fixed layout: A3 1:50, inner size under each room name, the list and a "drawn from the model, check on site" note on the sheet (Studio's title block says "Check measurements on site"). Studio picks a scale that fits and offers layers, units, A4 and a site plan. With its margins the small-villa ground floor and both bungalow floors do not fit A3 at 1:50, so they come out 1:100. Studio's inner room sizes are in the CSV only. Neither trims walls under a sloping ceiling.

## Gaps by user value, with proposed tasks

1. **Publish a built house** (row 17). *First slice done (#245); the rest is its follow-up.* `publish <house.yaml|dir>` belongs with E7 (#245). Accept: against a fake integration it sends the same three parts as legacy, refuses a mismatched `glb`/`twin` pair, shows what it would send unless confirmed, and an interrupted upload leaves the old pair.
2. **Measure on site and bring it back** (rows 10, 11). *Guided session and apply done (#262); the offline phone page is its follow-up.* Accept: from small-villa, type one room width and one window width on a 375 px screen, offline; import shows an edit preview, one undo step reverts it, comments survive.
3. **Drawing set** (rows 5, 6). *Done (#352).* Accept: one command writes a PDF with a page per floor; small-villa fits A3 at 1:50 or the refusal is documented; inner room sizes can be shown.
4. **Notes and register without the card** (rows 13, 14). *Done (#396): `notes`, and `card-info` for properties and links; zones need no command (row 13).* Accept: list, answer and close a register wish and a fake-HA to-do note; ids and unknown fields survive.
5. **Card preview and screenshots** (rows 15, 16), with R2 (#271). *3D view done (#396); the card's own panels stay with the integration.* Accept: the same build and fake states give matching pictures in Studio and the packaged card.
6. **Agent guides from a plan and from photos** (rows 21, 22). *Written (#396); the end-to-end trial on a supplied plan remains.* Accept: an agent builds a small public example from a supplied plan image using only this repository's guide and commands.
7. **IFC property names** (row 9). *Decided (#396): nothing reads `Pset_House3D`; noted in ifc.md.* Accept: decide whether anyone reads `Pset_House3D`; if so write both, else note the change in ifc.md.
8. **Project defaults and device pictures** (rows 18, 19). Accept: a config file supplies house and output folder; pictures are fetched against fake data only.

Outside parity, found on the way (done in #351): `check` accepts an unknown furniture type that `build` rejects, and ignores misspelled floor keys. Accept: both are reported by `check --strict` with the path.

Legacy-side follow-up (in ha-home-studio): make `home-studio-ha check` call Studio's `check`. Accept: hillside-house passes and the table's failing inputs still fail.

## Remaining after #396 (2026-12-25)

Core or CLI, not started:
- **To-do notes' pictures** (row 14): `notes list --shots` draws register wishes only; a to-do note carries its own
  camera (`view=`, `cam=` in three.js axes), which could be used the same way.
- **Device pictures** (row 19): fetch product pictures for HA devices into the Devices layer's folder and index.json,
  against fake data only. Or the owner drops the layer's pictures.
- **Defaults file** (row 18): low value now that project folders name the house.

Editor (src/app, another session):
- Wishes: the register's are in the editor (**Tasks → Wishes**, `test/notes-panel.test.ts`, `test/browser/wishes.ts`).
  A house opened as a folder keeps them in that folder, written by the browser (`src/app/wishes-store.ts`); a single
  file and the online demo have nowhere and offer a folder. A Home Assistant to-do list's wishes are listed there too,
  read only, for a served house only (`GET /api/ha/wishes`, `test/wishes-todo.test.ts`); answering them is done in Home
  Assistant or with `notes --todo`.
- **Measure** offline phone page (row 10, #262's follow-up) and **publish** UI (row 17, #245's follow-up).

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
