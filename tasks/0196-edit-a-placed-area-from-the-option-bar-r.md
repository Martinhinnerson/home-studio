---
id: 196
title: "Edit a placed area from the option bar: retype, redraw, simplify"
status: open
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.813Z
by: claude-sitetools
---

Part of #92 (docs/site-tools.md). When an area/path/fence is selected with its tool active, the bar's chips show the selected feature's type, and a chip changes it (feature.set type, keeps id, name and points; refused types between line and area stay disabled). Add Redraw (sketch a new outline replacing the points, one undo step) and Simplify (fewer corners via simplifyLine at a larger tolerance). Coordinate with #183 (handles of selected site items). Accept: browser test retypes a lawn to a bed, redraws it freehand and simplifies it, each one undo step, the id unchanged.

## Log

