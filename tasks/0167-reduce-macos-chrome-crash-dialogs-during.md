---
id: 167
title: Reduce macOS Chrome crash dialogs during browser checks
status: open
labels:
  - testing
  - agent-ready
created: 2026-12-22T12:16:53.824Z
by: owner
---

Audit shutdown and timeouts in guard and test runner. Prefer a single isolated browser for focused checks, graceful close, and avoid killing Chrome outside the test process. Compare serial runs and capture evidence before claiming the crash is fixed.

## Log

