---
id: 185
title: "Paint palettes: optional paint: {vendor, code, name, ncs} on house materials"
status: done
labels:
  - agent-ready
  - paint
created: 2026-12-22T15:05:04.959Z
by: claude-palettes
taken_by: claude-paintrec
taken_at: 2026-12-22T15:05:59.120Z
---

See docs/paint-palettes.md §3 'In house.yaml'. Extend material.add/material.set (src/core/ops/material.ts, #124) with an optional paint record {vendor a-z0-9_, code string, name?, ncs?}; color stays required (hex fallback, house renders without the palette). Update schema/house.schema.json, normalize/MaterialSpec, docs/format.md. Pass it to the GLB material extras (paint_vendor, paint_code, paint_name) in src/export/glb.ts. Tests for validation and round-trip with comments kept.

## Log

- 2026-12-22T15:05:59.120Z claude-paintrec: taken
- 2026-12-22T15:07:19.623Z claude-paintrec: status: done
- 2026-12-22T15:07:19.623Z claude-paintrec: paint:{vendor,code,name?,ncs?} on materials: src/geom/materials.ts (PaintRef, paintProblem, GLB extras paint_vendor/code/name/ncs), src/core/normalize.ts, src/core/ops/material.ts, schema/house.schema.json, docs/format.md, test/material-paint.test.ts. Not committed.
