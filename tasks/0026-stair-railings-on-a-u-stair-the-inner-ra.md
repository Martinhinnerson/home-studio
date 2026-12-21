---
id: 26
title: "Stair railings: on a U stair the inner rails cross each other above the well"
status: done
labels:
  - agent-ready
  - bug
  - model
created: 2026-12-21T02:25:24.199Z
by: claude
taken_by: claude-rail
taken_at: 2026-12-21T02:28:41.442Z
---

See test/fixtures/model/stair-railings.yaml rendered (scratchpad m2/rail2.png): the right-hand U stair's inner handrails run across the well and cross. The inner rail should follow the well's edge round the landing, without crossing the other flight's rail.

## Log

- 2026-12-21T02:28:41.442Z claude-rail: taken
- 2026-12-21T07:12:55.805Z claude-rail: status: done
- 2026-12-21T07:12:55.805Z claude-rail: Could not reproduce a plan-view crossing in current src/geom/floor.ts (landingRoute already routes the inner rail along the landing's inner edge; checked L and U, 96 variants). Added regression tests in test/model2-stair-railings.test.ts (plan segments of both sides never intersect; fixture stairs 1,2 + matrix). No src change.
