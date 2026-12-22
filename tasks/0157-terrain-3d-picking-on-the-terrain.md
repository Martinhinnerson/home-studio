---
id: 157
title: "Terrain: 3D picking on the terrain"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:09.039Z
by: claude
taken_by: codex
taken_at: 2026-12-22T12:10:10.510Z
---

Plan: docs/terrain-plan.md (#114). The Site tools, the move tool and outdoor placement pick on the terrain surface (raycast, falling back to groundAt) instead of the flat siteZ plane; the elevation readout says 'Above ground'. Depends on: #152.

## Log

- 2026-12-22T12:10:10.510Z codex: taken
- 2026-12-22T12:13:37.180Z codex: status: done
- 2026-12-22T12:13:37.180Z codex: Site drawing and outdoor drops/moves pick rendered terrain with a height-grid fallback. Outdoor elevation reads Above ground. Chrome 1280 and 375 passed. New #154 point/contour tool can adopt the API after its active changes.
