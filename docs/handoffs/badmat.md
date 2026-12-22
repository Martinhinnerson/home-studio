# #139 Unknown material ids

Done. A material id that the house does not define is handled everywhere:

- **Commands:** `applyCommands` (src/app/commands.ts) refuses any op that leaves a *new* unknown material id, naming the path. Ids that are already unknown in a file don't block edits elsewhere.
- **Scan:** `unknownMaterials` / `unknownMaterialText` in src/core/ops/material.ts. Known ids: the builder LIBRARY, the house's `materials` block, and `#rrggbb`. Fields scanned: `material`, `*_material`, `facade`, `plinth`, a room's `floor`, wall `finish`, the site's `ground`.
- **check --strict:** lists each unknown id with its path and exits 2; plain `check` still exits 0.
- **Editor:** builds with `{lenient: true}` (worker, page and render builders). An unknown id draws magenta, a toast and `console.warn` say where, and Properties shows an error line on the item (`[data-bad-material]`). If the first build fails for any other reason, the editor toasts "Could not build this house: …".
- **Tests:** test/unknown-material.test.ts; browser suite `badmat` (fixture test/fixtures/badmat).

Note: `plaster` is not a builder id; a test that used it now uses `render`.
