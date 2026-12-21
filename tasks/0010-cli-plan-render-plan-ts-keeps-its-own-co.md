---
id: 10
title: "CLI plan: render-plan.ts keeps its own copy of plan-items' symbol types"
status: done
labels:
  - agent-ready
  - cleanup
created: 2026-12-20T21:55:52.100Z
by: claude
taken_by: codex
taken_at: 2026-12-21T19:13:12.483Z
---

Share one list with src/app/plan-items.ts so omitted/approximate reporting can't drift.

## Log

- 2026-12-21T19:13:12.483Z codex: taken
- 2026-12-21T19:13:31.010Z codex: status: done
- 2026-12-21T19:13:31.010Z codex: CLI audit shares footprint and symbol logic with plan-items.ts. Typecheck and focused preview tests passed.
