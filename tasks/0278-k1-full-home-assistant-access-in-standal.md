---
id: 278
title: K1 · Full Home Assistant access in standalone Studio
status: done
labels:
  - roadmap
  - ha
  - p0
  - agent-ready
  - ha-first
created: 2026-12-22T18:06:48.459Z
by: codex
taken_by: claude-k1
taken_at: 2026-12-22T19:14:39.296Z
---

Product roadmap K1 · docs/product-roadmap.md

Start now in src/ha. Extend the existing HA client and server-side credentials with a typed snapshot and capability report. Cover states, floors, areas, labels, devices, entities, services, history, statistics, automation metadata and camera availability as supported. Keep device writes on the existing opt-in path and share action definitions with E3.

## Acceptance

Connect to stock fake HA without an App or custom integration. Verify initial snapshot, live change, reduced permissions, expired credentials and reconnect. Missing capabilities explain why. Offline editing still works and observations issue no service calls.

Use public fixtures and fake HA for automated tests. Keep credentials server-side and live state outside the editable project.

## Log

- 2026-12-22T19:14:39.296Z claude-k1: taken
- 2026-12-22T19:24:26.072Z claude-k1: Verified: bun run typecheck clean; bun test --parallel=4 --timeout 30000: 2055 pass 0 fail; test/ha-snapshot.test.ts 12 pass (fake HA only, temp HOME_STUDIO_CONFIG) covering initial snapshot, live change + rename, reduced permissions, older HA, expired token, reconnect + hung socket, offline, history/statistics bounds, two instances, zero service calls; browser test:ha, test:live and parity pass. Snapshot interface HaSnapshotV1 in src/ha/snapshot.ts (K2 already adapts it via fromHaSnapshotV1).
- 2026-12-22T19:24:26.113Z claude-k1: status: done
- 2026-12-22T19:24:26.113Z claude-k1: Versioned HA snapshot + capability report. Files: src/ha/snapshot.ts (HaSnapshotV1, buildSnapshot, validateSnapshot), src/ha/snapshot-source.ts (read-only socket, registry/state events, stale+reconnect, auth-failed, history/statistics), src/ha/client.ts (READ_ONLY/READ_EVENTS extended, request, subscribeEvents, haCode), src/app/ha-api.ts (GET /api/ha/snapshot, capabilities, history, statistics), test/ha-fake.ts (full/deny/rename/revoke), test/ha-snapshot.test.ts, docs/ha-connection.md, docs/handoffs/278.md. Not committed.
