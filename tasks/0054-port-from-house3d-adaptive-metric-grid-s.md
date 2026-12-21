---
id: 54
title: "Port from house3d: adaptive metric grid shader"
status: open
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.526Z
by: claude-audit
---

house-3d-grid.js:33-63 (shader), 104-150 (show): 1 m, 0.5 m and snap-step lines faded by fwidth pixel spacing, edge fade, colour 0x16222e, lifted 12 mm above the floor, furniture hides it. HS grid.ts only picks a step for the plan SVG. Pure rendering; also gives 3D floor view a grid.

## Log

