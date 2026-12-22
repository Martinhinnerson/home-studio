---
id: 160
title: "Terrain: retaining walls as breaklines"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:09.154Z
by: claude
taken_by: claude-retain
taken_at: 2026-12-22T13:30:45.303Z
---

Plan: docs/terrain-plan.md (#114). A garden wall feature with retain: {upper, lower} (heights above grade on its left and right) is a breakline in the solver: each side's nodes are fixed to its height and the stencil links across it are cut, so the ground steps cleanly. The wall runs from the lower ground to the upper height plus its parapet, with coping. A Retaining wall option in the Fences tool. Depends on: #151, #152, #155.

## Log

- 2026-12-22T13:30:45.303Z claude-retain: taken
- 2026-12-22T13:39:25.277Z claude-retain: status: done
- 2026-12-22T13:39:25.277Z claude-retain: Retaining walls: garden wall retain {upper, lower} is a breakline in src/geom/terrain.ts (cells it crosses pinned per side, stencil links across cut, groundAt/mesh side-aware so the step is sharp); wall built lower-0.1 to upper+parapet (default 0) with coping; Retaining wall section in wall Properties; feature.add/set, schema, spec, normalize, format.md. Files: src/geom/{terrain,terrain-mesh,terrain-drape,site-features}.ts, src/core/{spec,site-features}.ts, src/core/ops/garden.ts, src/app/panel-site.ts, schema/house.schema.json, docs/format.md, test/terrain-retain.test.ts, test/fixtures/terrain/retain.yaml, docs/handoffs/160.md. Tests: typecheck clean, 1881 pass; no-retain builds hash-identical to HEAD.
