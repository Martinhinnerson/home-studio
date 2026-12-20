---
id: 16
title: Strict mode for check/build (schema errors fail instead of lenient load)
status: done
labels:
  - agent-ready
  - cli
created: 2026-12-20T21:55:52.265Z
by: claude
taken_by: claude-tasks
taken_at: 2026-12-20T22:03:06.753Z
---

## Log

- 2026-12-20T22:03:06.753Z claude-tasks: taken
- 2026-12-20T22:03:40.174Z claude-tasks: status: done
- 2026-12-20T22:03:40.174Z claude-tasks: src/cli/main.ts: --strict for check/build (non-lenient load, warnings fail, exit 2); default unchanged (already failed on schema problems after lenient load). test/cli-strict.test.ts. core/index.ts needed no change.
