---
id: 151
title: "Terrain: format, contour lines and the smooth solver"
status: open
labels:
  - terrain
  - agent-ready
  - p2
created: 2026-12-22T08:45:08.812Z
by: claude
---

Plan: docs/terrain-plan.md (#114). Minimal first step. Add site.terrain {corners, points, lines (closed, flat), step, tension} to spec.ts, normalize.ts, the schema and format.md; heights above site.grade. New src/geom/terrain.ts: a continuous-curvature spline in tension on a grid (controls as fixed cells, flat pads fixed inside, coarse-to-fine SOR) and groundAt(x, y). Commands terrain.set, terrain.point.add/set/delete, terrain.line.add/set/delete (one undo step each, CLI edit). Validation. Tests: no terrain = identical build; exact at controls; no overshoot at tension 1; flat pads stay flat. Depends on: nothing.

## Log

