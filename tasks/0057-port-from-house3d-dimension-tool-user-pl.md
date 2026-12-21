---
id: 57
title: "Port from house3d: dimension tool (user-placed dimension lines on the plan)"
status: done
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.614Z
by: claude-audit
taken_by: codex
taken_at: 2026-12-21T19:14:52.997Z
---

house-3d-edit.js:1021-1090 (_addDim,_dimPointer,_removeDim), house-3d-plan.js:140-160 dimGeom (extension lines, 45° ticks, upright text) and 226-270. HS plan-dims.ts shows dims of the selected wall only; MeasureTool never stores. Needs a storage decision (house file key or sidecar, not twin edits). Adapting: writes data.

## Log

- 2026-12-21T19:14:52.997Z codex: taken
- 2026-12-21T19:17:51.356Z codex: status: done
- 2026-12-21T19:17:51.356Z codex: Plan dimensions add, drag, remove, reopen and undo verified in Chrome. Schema and normalized document tests passed.
