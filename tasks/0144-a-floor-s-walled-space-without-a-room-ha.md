---
id: 144
title: A floor's walled space without a room has no floor
status: done
labels:
  - agent-ready
  - builder
  - p2
created: 2026-12-22T08:39:50.076Z
by: claude
taken_by: claude-slab
taken_at: 2026-12-22T08:40:39.040Z
---

From the inside rebuild: a small walled space with no room (a shaft in the basement) gets no floor slab, so the sky shows through in 3D. Simple approach: the builder draws a plain base slab under each floor's outer outline, and rooms paint their floor on top.

## Log

- 2026-12-22T08:40:39.040Z claude-slab: taken
- 2026-12-22T08:42:59.364Z claude-slab: status: done
- 2026-12-22T08:42:59.364Z claude-slab: New src/geom/base-slab.ts (flood-fill: enclosed cells under no wall, room or stairwell get a concrete 'base_slab' at -0.04..0); called from FloorBuilder.rooms() in src/geom/floor.ts. Tests: test/base-slab.test.ts, test/browser/base-slab.ts (suite base-slab), fixture test/fixtures/model/shaft.yaml.
