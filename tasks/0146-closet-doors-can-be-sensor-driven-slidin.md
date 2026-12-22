---
id: 146
title: Closet doors can be sensor-driven sliding doors
status: done
labels:
  - agent-ready
  - editor
  - p3
created: 2026-12-22T08:39:50.141Z
by: claude
taken_by: claude-closetdoor
taken_at: 2026-12-22T08:40:39.125Z
---

From the inside rebuild: the wardrobe's door sensor is modelled as separate slide panels in front of the closet, so an open panel shows a static closet door behind it. Simple approach: a closet option naming which doors slide with an entity (e.g. sensor_doors: [2,3] plus entity), drawn as slide parts instead of fixed doors.

## Log

- 2026-12-22T08:40:39.125Z claude-closetdoor: taken
- 2026-12-22T08:45:23.169Z claude-closetdoor: status: done
- 2026-12-22T08:45:23.169Z claude-closetdoor: closet sensor_doors + entity: sliding parts (kind slide); files: src/geom/{furniture-built-in,furniture}.ts, src/app/{render-sim,catalogue,panel}.ts, src/core/{ops/item,normalize,spec}.ts, schema/house.schema.json, docs/format.md, test/closet-doors.test.ts, test/browser/closet-doors.ts, tools/browser-suites.ts
