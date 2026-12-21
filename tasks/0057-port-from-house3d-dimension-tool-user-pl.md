---
id: 57
title: "Port from house3d: dimension tool (user-placed dimension lines on the plan)"
status: open
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.614Z
by: claude-audit
---

house-3d-edit.js:1021-1090 (_addDim,_dimPointer,_removeDim), house-3d-plan.js:140-160 dimGeom (extension lines, 45° ticks, upright text) and 226-270. HS plan-dims.ts shows dims of the selected wall only; MeasureTool never stores. Needs a storage decision (house file key or sidecar, not twin edits). Adapting: writes data.

## Log

