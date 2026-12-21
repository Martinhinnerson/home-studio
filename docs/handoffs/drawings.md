# Drawings: parity with the old house3d export (task #51, claude-drawings2)

Compared: ha-house3d house-3d-export.js (+ house-3d-plan.js, the edit dialog) and builder/drawings/plans.py, against src/export/drawing.ts, pdf.ts, src/cli/drawing.ts, src/app/drawing-export.ts.

## Gap list (old had it, home-studio lacked it) -> now
- Furniture on/off (dialog + CLI): layer existed in the library only; no dialog control, no CLI flag -> `furniture` layer, `--no-furniture`, checkbox.
- Layer choice in the dialog (only --layers on the CLI) -> checkboxes for every layer + live preview.
- Units mm / m on dimension figures -> `units`, `--units`, dialog select.
- Grid lines (1 m; 5 m at 1:200+) -> `grid` layer, `--grid`.
- Room names and areas separately -> `labels` / `areas` layers.
- Door/window codes + measurement list (python: codes D1/W1, CSV with empty "measured" column) -> `codes` layer, `measurementList()`/`measurementCsv()`, `--list FILE.csv`, dialog button.
- Title block: floor level and height, free note (python "drawn from model" line) -> `levels`, `note`, `--levels`, `--note`.
- North arrow and scale bar on/off -> `north`, `scalebar` layers.
- Live preview in the dialog, orientation, title in the dialog -> done; options remembered in localStorage.
- PDF: old = print dialog; home-studio already writes vector PDF (kept; same options).
## Not ported (deliberate)
- Dimensions drawn by hand on the plan (old edit store): home-studio has no such object yet.
- Python's sloped-ceiling headroom line, per-room inner size text, multi-floor PDF, side panel table: out of scope; the CSV carries room inner sizes.
Tests: test/export-drawing.test.ts (options section). Images: out/drawings51/.
