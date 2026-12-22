---
id: 195
title: Snapping for freehand and rectangle drawing
status: done
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.755Z
by: claude-sitetools
taken_by: claude-freeline
taken_at: 2026-12-22T15:42:50.154Z
---

Part of #92 (docs/site-tools.md). Freehand ignores snapping today; rectangles snap their corners to the grid only. Snap a sketch's first and last point and each simplified corner within a few px to nearby feature points, the plot edge and the house footprint; let a rectangle align to the house axes and snap to existing edges; show the snap marker while dragging; Shift turns snapping off. Accept: unit tests for the corner snapping; browser test draws a freehand bed that closes onto a lawn corner exactly and a rectangle flush with the house wall.

## Log

- 2026-12-22T15:42:50.154Z claude-freeline: taken
- 2026-12-22T17:56:44.672Z claude-freeline: status: done
- 2026-12-22T17:56:44.672Z claude-freeline: src/geom/sketch-snap.ts + test/sketch-snap.test.ts; tool-site.ts snaps freehand corners/ends, rectangle aligns to house/plot axes and edges, marker while dragging, Shift off; browser test: bed closes exactly on a pond corner, paving rect flush with house wall.
