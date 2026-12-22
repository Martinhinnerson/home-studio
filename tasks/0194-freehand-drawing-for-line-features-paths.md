---
id: 194
title: Freehand drawing for line features (paths, hedges, fences)
status: open
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.708Z
by: claude-sitetools
---

Part of #92 (docs/site-tools.md). Add the Freehand draw mode to Paths & roads and Fences & hedges: drag to sketch a line, simplified with simplifyLine (src/geom/freehand.ts, open polyline, tolerance tied to zoom). For paths/driveways, optionally fit a corner radius instead of many points. Accept: unit test on an S-shaped stroke gives 4-12 points; browser test sketches a path and a hedge, each one undo step with the chosen type and width.

## Log

