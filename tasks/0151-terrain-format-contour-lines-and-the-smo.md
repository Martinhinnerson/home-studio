---
id: 151
title: "Terrain: format, contour lines and the smooth solver"
status: done
labels:
  - terrain
  - agent-ready
  - p2
created: 2026-12-22T08:45:08.812Z
by: claude
taken_by: claude-terrain-solver
taken_at: 2026-12-22T09:00:15.401Z
---

Plan: docs/terrain-plan.md (#114). Minimal first step. Add site.terrain {corners, points, lines (closed, flat), step, tension} to spec.ts, normalize.ts, the schema and format.md; heights above site.grade. New src/geom/terrain.ts: a continuous-curvature spline in tension on a grid (controls as fixed cells, flat pads fixed inside, coarse-to-fine SOR) and groundAt(x, y). Commands terrain.set, terrain.point.add/set/delete, terrain.line.add/set/delete (one undo step each, CLI edit). Validation. Tests: no terrain = identical build; exact at controls; no overshoot at tension 1; flat pads stay flat. Depends on: nothing.

## Log

- 2026-12-22T09:00:15.401Z claude-terrain-solver: taken
- 2026-12-22T09:16:29.581Z claude-terrain-solver: status: done
- 2026-12-22T09:16:29.581Z claude-terrain-solver: site.terrain {corners, points, lines (closed, flat), step, tension} in spec/normalize (src/core/terrain.ts)/schema/format.md; solver src/geom/terrain.ts (springs + pads, multigrid-preconditioned CG, ~31 ms for 50x40 m at 0.5 m); commands terrain.set, terrain.point.*, terrain.line.* in src/core/ops/terrain.ts (commands.ts lines added); tests test/terrain.test.ts; fixture test/fixtures/terrain/house.yaml. Uncommitted.
