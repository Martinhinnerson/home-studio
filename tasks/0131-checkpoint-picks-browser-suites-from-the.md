---
id: 131
title: checkpoint picks browser suites from the working tree, so another worker's unfinished suite row blocks every commit
status: done
labels:
  - agent-ready
  - tooling
  - p1
created: 2026-12-22T07:19:13.093Z
by: claude
taken_by: claude-dormer
taken_at: 2026-12-22T07:31:21.021Z
---

tools/checkpoint.ts / run-checks.ts read tools/browser-suites.ts from the working tree, not from the isolated copy of the index. When a worker has added a suite row (e.g. items) whose test file isn't staged, every other commit whose paths match that row fails with 'FAILED browser items (0.0s)'. Read the suite table from the isolated copy, and skip (with a note) a row whose script doesn't exist there.

## Log

- 2026-12-22T07:31:21.021Z claude-dormer: taken
- 2026-12-22T07:32:03.682Z claude-dormer: status: done
- 2026-12-22T07:32:03.682Z claude-dormer: tools/suite-table.ts (new), tools/checkpoint.ts, test/suite-table.test.ts (new), docs/testing.md. Suite table read from the isolated copy; rows without test file skipped with a note. Uncommitted.
