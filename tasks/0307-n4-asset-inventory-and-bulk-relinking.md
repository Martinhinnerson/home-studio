---
id: 307
title: N4 · Asset inventory and bulk relinking
status: done
labels:
  - roadmap
  - projects
  - p1
  - agent-ready
  - np-first
created: 2026-12-22T18:29:35.389Z
by: codex
taken_by: claude-n4
taken_at: 2026-12-22T19:22:42.534Z
---

Product roadmap N4 · docs/product-roadmap.md. K1 and K2 retain overall priority.

## Scope and acceptance

Start with a pure dependency inventory shared with N1. Report usage, missing and duplicate files, size, triangle counts, texture memory, licence and library replacements. Preview bulk relinks and verify a cancelled change leaves references intact.

Apply the shared round two checks. Use public fixtures and record verification in the task log.

## Log

- 2026-12-22T19:22:42.534Z claude-n4: taken
- 2026-12-22T19:25:01.073Z claude-n4: Implemented src/io/asset-inventory.ts (inventory, planRelink, applyRelink), src/cli/assets.ts (assets, relink), main.ts wiring, test/asset-inventory.test.ts (5 tests). typecheck clean; bun test --parallel=4: 2060 pass. Editor panel NOT done: follow-up (needs a panel plus one undo step via History.push of the pre-relink text; applyRelink already returns text for that).
- 2026-12-22T19:25:01.111Z claude-n4: status: done
- 2026-12-22T19:25:01.111Z claude-n4: N4 CLI done: assets/relink. Files: src/io/asset-inventory.ts, src/cli/assets.ts, src/cli/main.ts, test/asset-inventory.test.ts. Editor panel is follow-up.
