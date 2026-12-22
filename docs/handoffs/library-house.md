# library-house (tasks #86, #106) — complete, uncommitted
- Goal: the owner's reusable house models into the redistributable library (owner approved 2026-12-22). Worker: claude-library.
- Audit and decisions: docs/library-house-models.md (100 GLBs: 53 files -> 46 library models, 47 building geometry / multi-glow left out; no third-party origin found).
- Files: tools/library/import-glb.ts (new, re-runnable: `bun tools/library/import-glb.ts <folder>`), tools/library/build.ts (importedIds, index includes model.json-only dirs), library/models/<46 ids>/{model.glb,model.json,thumb.webp}, library/models/index.json, library/thumbs/models/*.webp (new only), src/geom/furniture.ts (library model.json `keep_materials`; lamp link names the `Glow` material), src/geom/furniture-library.ts (`place(... glow)`, `keep_materials` in ModelInfo, glowOf), test/library-models.test.ts, test/browser/materials.ts.
- `bun run thumbs` redraws all 194 and changes every old webp byte-wise; I restored the old files and old index entries, so only new thumbs are added: do not rerun it blindly.
- Editor: no change to library.ts/catalogue.ts needed; the Furniture tab already lists index.json under Library and places `{type: box, model: lib:<id>, size}`.
- Verified: library-models + cli-library tests, test/browser/materials.ts, scratch build of the owner's house with 53 `lib:` swaps equals the original (310/310 nodes). Proposal: scratchpad library/house-changes.md (not applied).
- Next: nothing required. Optional follow-ups in the audit doc (multi-glow lamps, Library sub-categories).
