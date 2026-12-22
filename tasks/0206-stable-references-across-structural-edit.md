---
id: 206
title: Stable references across structural edits
status: done
labels:
  - roadmap
  - agents
  - agent-ready
  - p2
created: 2026-12-22T17:54:44.357Z
by: codex
taken_by: claude-ids
taken_at: 2026-12-22T19:28:17.872Z
---

Product roadmap D5 in docs/product-roadmap.md. Give walls, openings and rooms durable references on intentional edit. Reorder, split, undo and reopen a legacy house. Resolve the same target or report ambiguity without retargeting bindings.

Use the shared acceptance checks for this track. Deliver the first independently testable slice and track remaining scope before closing.

## Log

- 2026-12-22T19:28:17.872Z claude-ids: taken
- 2026-12-22T19:44:13.104Z claude-ids: First D5 slice in place, uncommitted. Optional id: on walls (w-xxxxxx), openings (o-) and rooms (r-), stamped by ops on what they create or change (commands.ts Run.stamp); short-form walls and YAML-aliased entries get none. New src/core/stable-ids.ts (find/ensure/fingerprint/resolvePositional), wall.split op, resolvers prefer ids (edit-ops parseOpeningRef/findRoom, references.ts resolveRef with id or fp), inspect rows keyed by durable id with src field and a renamed list in --since (snapshot format v2), home-graph opening ids durable and positional links reported rather than moved, editor selection follows ids across reorder and undo. Normalize drops room id. Verified: typecheck clean; bun test --parallel=4 --timeout 30000 2098 pass 0 fail; glbhash on 31 fixtures and examples identical before and after, and identical again after stamping every wall, opening and room (488 ids); health fixture ERR exists in both runs (missing model). Not run: browser suites tools, editor, inspector-edits. Remaining scope: run the browser suites; door generated names are still positional (Door f i.j) and could use ids; rooms in inspect --since stay keyed by key; wall.split refuses finish bands and aliased walls; no reorder op; no editor UI for split; durable ids for stairs and sensors; migrating stored HA links from positions to ids.
- 2026-12-22T19:50:51.275Z claude-ids: status: done
- 2026-12-22T19:50:51.275Z claude-ids: Committed 4d091fa by the lead after the browser suites passed (tools fixed to ignore generated ids). Remaining scope logged above.
