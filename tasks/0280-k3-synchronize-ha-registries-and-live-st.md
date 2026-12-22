---
id: 280
title: K3 · Synchronize HA registries and live state into the graph
status: open
labels:
  - roadmap
  - ha
  - p1
  - planned
created: 2026-12-22T18:06:48.551Z
by: codex
---

Product roadmap K3 · docs/product-roadmap.md

After K1 and K2. Reconcile discovery, registry changes, moves, renames, deleted entities and state updates. Use registry events where available with a bounded refresh fallback. Keep proposed binding changes available for E2 review.

## Acceptance

Replay duplicate and reordered updates, missed events, reconnect and instance switch. Compare the result to a clean snapshot. Keep confirmed bindings through a rename and mark ambiguous removals unresolved. State churn creates no model edits.

Use public fixtures and fake HA for automated tests. Keep credentials server-side and live state outside the editable project.

## Log

