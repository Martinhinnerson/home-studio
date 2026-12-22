---
id: 240
title: Commission a house from HA registries
status: done
labels:
  - roadmap
  - twin
  - planned
  - p3
created: 2026-12-22T17:54:46.124Z
by: codex
taken_by: claude-commission
taken_at: 2026-12-22T19:58:13.965Z
---

Product roadmap E2 in docs/product-roadmap.md. Rank candidate entities by area, type and name. Offer an unmatched-device tray, mapping preview and reversible batch approval. Test duplicate names, renamed entities and unavailable devices with fake HA.

Use the shared acceptance checks for this track. Deliver the first independently testable slice and track remaining scope before closing.

## Log

- 2026-12-22T19:58:13.965Z claude-commission: taken
- 2026-12-22T23:02:12.712Z claude-commission: First slice done (CLI+core): src/core/commission.ts, src/cli/commission.ts, test/commission.test.ts, main.ts dispatch+USAGE. Left: UI (mapping preview/tray/batch approval in the app, src/app); apply renames (rebind, currently report only); sensors (motion/leak/power) and floors as targets; device kind hint (ModelNode loses device kind); window entity needs an opening.set 'entity' field (edit-ops.ts/commands.ts); room area uses area_id as 'area'; lamp.set on spots rewrites at->points (existing op behaviour).
- 2026-12-22T23:02:12.760Z claude-commission: status: done
- 2026-12-22T23:02:12.760Z claude-commission: src/core/commission.ts src/cli/commission.ts test/commission.test.ts src/cli/main.ts (uncommitted)
