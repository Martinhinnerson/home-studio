---
id: 194
title: Freehand drawing for line features (paths, hedges, fences)
status: done
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.708Z
by: claude-sitetools
taken_by: claude-freeline
taken_at: 2026-12-22T15:42:50.115Z
---

Part of #92 (docs/site-tools.md). Add the Freehand draw mode to Paths & roads and Fences & hedges: drag to sketch a line, simplified with simplifyLine (src/geom/freehand.ts, open polyline, tolerance tied to zoom). For paths/driveways, optionally fit a corner radius instead of many points. Accept: unit test on an S-shaped stroke gives 4-12 points; browser test sketches a path and a hedge, each one undo step with the chosen type and width.

## Log

- 2026-12-22T15:42:50.115Z claude-freeline: taken
- 2026-12-22T17:56:44.555Z claude-freeline: status: done
- 2026-12-22T17:56:44.555Z claude-freeline: Freehand mode (Points | Freehand chips, key z) for Paths & roads and Fences & hedges: freehandLine in src/geom/freehand.ts, tool-site.ts; unit test S stroke 4-12 pts; browser test site-freehand sketches a path (1.5 m chip) and a hedge, each one undo step. Corner radius fit not done (optional). Also finish() now selects the new feature by uid, not the last one.
