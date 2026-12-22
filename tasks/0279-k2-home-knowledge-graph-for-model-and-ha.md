---
id: 279
title: K2 · Home Knowledge Graph for model and HA relationships
status: done
labels:
  - roadmap
  - ha
  - p0
  - agent-ready
  - ha-first
created: 2026-12-22T18:06:48.508Z
by: codex
taken_by: claude-k2
taken_at: 2026-12-22T19:14:39.342Z
---

Product roadmap K2 · docs/product-roadmap.md

Start now against synthetic snapshots in a separate pure module. Join buildings, floors, rooms, openings, objects and bindings to HA areas, devices, entities, integrations and known automation relationships. Distinguish model, HA, confirmed and inferred edges with sources, freshness and ambiguity. Coordinate durable identifiers with D5.

## Acceptance

Traverse room to lamp to entity to device and back. Find unmonitored windows. Test duplicate names, many entities per device, a manually confirmed link, unknown IDs, offline and two HA instances. Rebuild deterministically without changing YAML.

Use public fixtures and fake HA for automated tests. Keep credentials server-side and live state outside the editable project.

## Log

- 2026-12-22T19:14:39.342Z claude-k2: taken
- 2026-12-22T19:20:56.566Z claude-k2: Verified: src/core/home-graph.ts (pure buildGraph/walk/roomChains/entityContext/findWindows/findDuplicateNames/findProblems/graphDigest/fromHaSnapshotV1), src/core/home-graph-model.ts (modelFromHouse), src/cli/graph-query.ts + query graph subcommands; test/home-graph.test.ts 9 pass, fixtures test/fixtures/graph; typecheck clean; full suite passes.
- 2026-12-22T19:20:56.695Z claude-k2: status: done
- 2026-12-22T19:20:56.695Z claude-k2: Files: src/core/home-graph.ts, src/core/home-graph-model.ts, src/cli/graph-query.ts, src/cli/query.ts, test/home-graph.test.ts, test/fixtures/graph/*. typecheck clean, bun test passes.
