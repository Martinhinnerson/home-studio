---
id: 156
title: "Terrain: ramps on the terrain"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:09.001Z
by: claude
taken_by: claude-ramps
taken_at: 2026-12-22T13:30:45.392Z
---

Plan: docs/terrain-plan.md (#114). Ramps keep levels above grade and are cut out of the sloped mesh; their retaining walls' height is measured from the terrain beside them. Optionally the ramp's edges act as breaklines. Depends on: #152.

## Log

- 2026-12-22T13:30:45.392Z claude-ramps: taken
- 2026-12-22T13:33:03.507Z claude-ramps: status: done
- 2026-12-22T13:33:03.507Z claude-ramps: Ramps on terrain: src/geom/outbuild.ts (side walls follow ground beside + upstand, none where ground lower, slab edge runs down to ground), test/terrain-ramps.test.ts, docs/handoffs/156.md. Breaklines not done.
