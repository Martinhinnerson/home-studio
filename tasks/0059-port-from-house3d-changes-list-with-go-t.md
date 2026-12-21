---
id: 59
title: "Port from house3d: changes list with go-to and per-change undo"
status: open
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.677Z
by: claude-audit
---

house-3d-edit.js:1481-1500 (_openChanges, _edRow, _goTo). HS history.ts holds whole-file snapshots only. Show one summary line per history step (floor, what, id), click selects the target, undo to that step. Do not port the edit store.

## Log

