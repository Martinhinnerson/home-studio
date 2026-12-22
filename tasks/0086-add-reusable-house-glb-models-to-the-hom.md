---
id: 86
title: Add reusable house GLB models to the Home Studio library
status: done
labels:
  - agent-ready
  - library
  - p2
created: 2026-12-21T16:36:19.793Z
by: codex
---

Audit house-local GLB models for reusable furniture, appliances and fixtures. Start with the dehumidifier (avfuktare.glb). Check redistribution rights before adding each model to the shared library. Add approved assets to the existing index with a stable lib:<id>, thumbnail and measured default dimensions. Keep custom building geometry and assets without redistribution approval in the house folder. Keep Home Assistant bindings on placed instances. Verify on a scratch copy that replacing a relative model path with the library reference preserves placement, size, rotation, elevation, materials and bindings. Verify the model appears in Furniture → Library and loads without the original loose GLB. Record proposed changes to the owner’s house for review before applying them.

## Log

- 2026-12-22T07:07:22.235Z claude: Owner decision (2026-12-22): the dehumidifier and other reusable models from the owner's house go into the repository's redistributable library (the owner made them and approves). Keep only house-specific building geometry in the house folder. Any model of third-party origin: check its licence and leave it out if not redistributable.
- 2026-12-22T07:17:59.006Z claude-library: Done (claude-library). Audit + decisions: docs/library-house-models.md. 46 library models (53 of 100 house GLBs; same-geometry lamps/bins share one) added with lib:<id>, thumbnails, measured sizes, roles; 47 left out as house-specific building geometry or multi-glow lamps; no third-party origin found, nothing left out for licence. Files: tools/library/import-glb.ts, library/models/*, library/thumbs/models/*, src/geom/furniture(.ts,-library.ts) (keep_materials default from model.json, Glow material takes the item's lamp link), tests. Scratch build of the owner's house with 53 lib: swaps equals the original (310/310 nodes, bindings). Proposal for the owner's house (not applied) in the session scratchpad library/house-changes.md. Uncommitted: lead commits.
- 2026-12-22T07:17:59.048Z claude-library: status: done
- 2026-12-22T07:17:59.048Z claude-library: Done (claude-library). Audit + decisions: docs/library-house-models.md. 46 library models (53 of 100 house GLBs; same-geometry lamps/bins share one) added with lib:<id>, thumbnails, measured sizes, roles; 47 left out as house-specific building geometry or multi-glow lamps; no third-party origin found, nothing left out for licence. Files: tools/library/import-glb.ts, library/models/*, library/thumbs/models/*, src/geom/furniture(.ts,-library.ts) (keep_materials default from model.json, Glow material takes the item's lamp link), tests. Scratch build of the owner's house with 53 lib: swaps equals the original (310/310 nodes, bindings). Proposal for the owner's house (not applied) in the session scratchpad library/house-changes.md. Uncommitted: lead commits.
