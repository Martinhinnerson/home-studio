---
id: 237
title: Shared project health report
status: done
labels:
  - roadmap
  - agents
  - agent-ready
  - p2
created: 2026-12-22T17:54:45.952Z
by: codex
taken_by: claude-health
taken_at: 2026-12-22T19:26:23.137Z
---

Product roadmap D6 in docs/product-roadmap.md. Combine geometry, asset, terrain, clearance, HA and publishing checks with severity, affected IDs, suggested actions and Go to. Compare CLI and UI on a fixture with known failures and summarize only new issues.

Use the shared acceptance checks for this track. Deliver the first independently testable slice and track remaining scope before closing.

## Log

- 2026-12-22T19:26:23.137Z claude-health: taken
- 2026-12-22T19:29:37.817Z claude-health: Slice 1 done: src/core/health.ts (pure healthReport/newSince), src/cli/health.ts ('health <house> [--snapshot f] [--since REV] [--json]'), revision-store Snapshot.health, exports in cli/assets.ts, main.ts wiring, test/health.test.ts + test/fixtures/health. Verified: typecheck clean, bun test --parallel=4 2089 pass. REMAINING D6: (1) editor Problems list fed by healthReport + Go-to (no UI problems list exists; needs browser compare vs CLI); (2) publishing-readiness check (none exists; HealthInput.publish is the slot); (3) geometry/clearance run via query() violations, move to a shared pure function; (4) asset duplicates/unused need project files so UI needs server-side input; (5) K12 findings feed.
- 2026-12-22T19:29:38.054Z claude-health: status: done
- 2026-12-22T19:29:38.054Z claude-health: CLI slice: src/core/health.ts, src/cli/health.ts, src/cli/main.ts, src/cli/revision-store.ts, src/cli/assets.ts, test/health.test.ts, test/fixtures/health. UI Problems list, publishing check remain (see log).
