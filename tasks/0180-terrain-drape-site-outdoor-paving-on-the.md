---
id: 180
title: "Terrain: drape site.outdoor paving on the slope"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T13:44:01.078Z
by: claude
taken_by: claude-paving
taken_at: 2026-12-22T14:30:38.758Z
---

From #159: site.outdoor paving (e.g. {type: paving, rect, material: asphalt}) is built as a flat plate at its centre's ground height, not draped, so on a slope an on-plot street is mostly buried. Drape it like garden paths (src/geom/terrain-drape.ts), or cut a level bed. Flat sites byte-identical.

## Log

- 2026-12-22T14:30:38.758Z claude-paving: taken
- 2026-12-22T14:33:21.052Z claude-paving: status: done
- 2026-12-22T14:33:21.052Z claude-paving: Drape: outdoor paving (rect/at, no model) is built flat at grade then draped with terrain-drape.ts (buildThing + ThingContext.terrain, set in build.ts). Files: src/geom/furniture.ts, src/build.ts, docs/format.md, test/terrain-paving.test.ts. Flat hashes identical to HEAD.
