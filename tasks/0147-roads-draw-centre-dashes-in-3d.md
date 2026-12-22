---
id: 147
title: Roads draw centre dashes in 3D
status: done
labels:
  - agent-ready
  - builder
  - p3
created: 2026-12-22T08:43:34.207Z
by: claude
taken_by: claude-roaddash
taken_at: 2026-12-22T08:45:58.954Z
---

From the outside rebuild: the plan draws a road's centre dashes, 3D doesn't. Add a simple road option (e.g. centre: dashed) and draw white dashes in 3D.

## Log

- 2026-12-22T08:45:58.954Z claude-roaddash: taken
- 2026-12-22T08:47:41.498Z claude-roaddash: status: done
- 2026-12-22T08:47:41.498Z claude-roaddash: Road option centre: dashed|solid|none (default dashed = what the plan drew). 3D draws white 10 cm strips (1.5 m on/1.5 m off, 2-6 mm above the surface) along the rounded centre line. Files: src/core/{spec,site-features,ops/garden}.ts, src/geom/site-features.ts, src/app/{plan-site,panel-site}.ts, schema/house.schema.json, docs/format.md, test/site-features.test.ts, test/browser/garden.ts.
