---
id: 131
title: checkpoint picks browser suites from the working tree, so another worker's unfinished suite row blocks every commit
status: open
labels:
  - agent-ready
  - tooling
  - p1
created: 2026-12-22T07:19:13.093Z
by: claude
---

tools/checkpoint.ts / run-checks.ts read tools/browser-suites.ts from the working tree, not from the isolated copy of the index. When a worker has added a suite row (e.g. items) whose test file isn't staged, every other commit whose paths match that row fails with 'FAILED browser items (0.0s)'. Read the suite table from the isolated copy, and skip (with a note) a row whose script doesn't exist there.

## Log

