---
id: 59
title: "Port from house3d: changes list with go-to and per-change undo"
status: done
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.677Z
by: claude-audit
taken_by: codex
taken_at: 2026-12-22T06:55:44.107Z
---

house-3d-edit.js:1481-1500 (_openChanges, _edRow, _goTo). HS history.ts holds whole-file snapshots only. Show one summary line per history step (floor, what, id), click selects the target, undo to that step. Do not port the edit store.

## Log

- 2026-12-22T06:55:44.107Z codex: taken
- 2026-12-22T06:59:54.990Z codex: status: done
- 2026-12-22T06:59:54.990Z codex: File > Changes lists bounded snapshot history, safely frames unique targets and undoes through a selected step. Individual Redo remains available. Chrome at 1280 and 375 including taps passed.
