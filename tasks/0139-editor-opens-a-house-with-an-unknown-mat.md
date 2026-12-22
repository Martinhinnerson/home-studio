---
id: 139
title: Editor opens a house with an unknown material and marks the bad item
status: done
labels:
  - agent-ready
  - editor
  - p1
created: 2026-12-22T08:18:13.525Z
by: claude
taken_by: claude-badmat
taken_at: 2026-12-22T08:18:37.889Z
---

From the rebuild (N2). A material id the house doesn't define passes item.add and check --strict, but the editor then refuses to open the file and gives no reason. Fix all three: (1) item.add/set and other ops that take a material refuse an unknown id with a clear message; (2) check --strict reports it; (3) the editor still opens such a file, draws the item with a fallback material, marks it in the panel with the problem, and logs why. Any other refusal to open a file must show a reason to the user.

## Log

- 2026-12-22T08:18:37.889Z claude-badmat: taken
- 2026-12-22T08:22:28.815Z claude-badmat: status: done
- 2026-12-22T08:22:28.815Z claude-badmat: Ops refuse new unknown material ids (applyCommands), check --strict lists them with paths, editor builds leniently (magenta), marks the item in Properties, toasts and logs; failed first builds toast their reason. Files: src/core/ops/material.ts, src/app/commands.ts editor.ts panel.ts model.ts build-worker.ts render-build.ts, src/geom/materials.ts, src/build.ts, src/cli/main.ts, test/unknown-material.test.ts, test/browser/badmat.ts, test/fixtures/badmat, tools/browser-suites.ts, package.json
