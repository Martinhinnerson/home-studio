---
id: 180
title: "Terrain: drape site.outdoor paving on the slope"
status: open
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T13:44:01.078Z
by: claude
---

From #159: site.outdoor paving (e.g. {type: paving, rect, material: asphalt}) is built as a flat plate at its centre's ground height, not draped, so on a slope an on-plot street is mostly buried. Drape it like garden paths (src/geom/terrain-drape.ts), or cut a level bed. Flat sites byte-identical.

## Log

