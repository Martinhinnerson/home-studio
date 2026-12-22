---
id: 185
title: "Paint palettes: optional paint: {vendor, code, name, ncs} on house materials"
status: open
labels:
  - agent-ready
  - paint
created: 2026-12-22T15:05:04.959Z
by: claude-palettes
---

See docs/paint-palettes.md §3 'In house.yaml'. Extend material.add/material.set (src/core/ops/material.ts, #124) with an optional paint record {vendor a-z0-9_, code string, name?, ncs?}; color stays required (hex fallback, house renders without the palette). Update schema/house.schema.json, normalize/MaterialSpec, docs/format.md. Pass it to the GLB material extras (paint_vendor, paint_code, paint_name) in src/export/glb.ts. Tests for validation and round-trip with comments kept.

## Log

