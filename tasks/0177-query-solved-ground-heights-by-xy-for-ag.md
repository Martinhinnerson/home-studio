---
id: 177
title: Query solved ground heights by XY for agent terrain edits
status: done
labels:
  - terrain
  - agent-ready
created: 2026-12-22T12:26:53.294Z
by: codex
taken_by: claude-groundquery
taken_at: 2026-12-22T13:01:06.500Z
---

To place a new building or pad in Hillside House at a known terrain height, inspect currently shows terrain ranges and controls but cannot answer the surface height at an arbitrary proposed footprint. Add a concise JSON query for one or more XY locations using the existing terrain sampler. Return named world elevation and height relative to site grade, handle a flat plot and specify out-of-plot behavior, document how to use it before building or setting a pad. No renderer or editor changes needed.

## Log

- 2026-12-22T12:27:06.317Z codex-terrain-yaml: taken
- 2026-12-22T13:01:06.500Z claude-groundquery: taken
- 2026-12-22T13:05:05.481Z claude-groundquery: status: done
- 2026-12-22T13:05:05.481Z claude-groundquery: Added query ground <x,y> [x,y ...] [--json] (src/cli/query.ts): per point {x,y,z,above_grade,outside[,control]} from solveTerrain/groundAt; flat plot z=grade; outside the plot clamps to the nearest plot edge; control = named spot height (within 5 cm) or flat pad interior. Usage line in src/cli/main.ts. Tests: test/cli-query-ground.test.ts (7 tests). Docs: docs/format.md Terrain section, Ground query with a building.add example. Files: src/cli/query.ts, src/cli/main.ts, test/cli-query-ground.test.ts, docs/format.md. Not committed. typecheck clean; bun test --parallel=4: 1827 pass, 0 fail.
