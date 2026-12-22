---
id: 234
title: Compact spatial queries
status: done
labels:
  - roadmap
  - agents
  - agent-ready
  - p2
created: 2026-12-22T17:54:45.838Z
by: codex
taken_by: claude-spatial
taken_at: 2026-12-22T19:22:42.611Z
---

Product roadmap D2 in docs/product-roadmap.md. Extend query ground and clearance checks with free wall spans, room adjacency, valid placements and footprint min/max. Test rotated walls and bound output size with fields and limits.

Use the shared acceptance checks for this track. Deliver the first independently testable slice and track remaining scope before closing.

## Log

- 2026-12-22T19:22:42.611Z claude-spatial: taken
- 2026-12-22T19:27:45.050Z claude-spatial: D2 slice 1 delivered. query subcommands spans/adjacent/place/footprint (src/cli/spatial-query.ts, hooked into query.ts) over pure core src/geom/spatial.ts; tests test/spatial-query.test.ts (15, incl. rotated 30deg room/walls), fixture test/fixtures/spatial/house.yaml. typecheck clean; bun test --parallel=4: 2086 pass. REMAINING D2: spans/place for site/outdoor items and terrain; adjacency across rooms with no wall between (open plan) and to the outside/garden; placement ranking beyond tightest-to-wall (reachability, door-swing of the new item, facing); wall-hung items vs ceiling height and sloped ceilings; spans for curved/arc walls; --fields on nested blockers; edit-command integration (D1 building on this); docs/agent-guide.md section for the new queries.
- 2026-12-22T19:27:45.119Z claude-spatial: status: done
- 2026-12-22T19:27:45.119Z claude-spatial: First D2 slice: query spans/adjacent/place/footprint, src/geom/spatial.ts, src/cli/spatial-query.ts, query.ts hooks, test/spatial-query.test.ts + fixtures/spatial. Remaining scope in task log.
