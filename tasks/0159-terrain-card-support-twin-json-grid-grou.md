---
id: 159
title: "Terrain: card support (twin.json grid, groundAt, slope past the plot)"
status: open
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:09.120Z
by: claude
---

Plan: docs/terrain-plan.md (#114). twin.json site.terrain (the solved grid at 1 m in cm integers plus edge slopes, only when terrain exists; additive, VIEWER_API unchanged; docs/viewer-contract.md). Viewer groundAt replaces the flat-grade assumptions (rain and snow, snowman spot, birds/flies/sleigh, grid cable, basement soil cutaway). _surround continues the slope past the plot: h = h_edge + s*d*exp(-d/40 m), slope capped at 30 %, streets follow it, street detection not by flatness. Check floor and cutaway views and the HA harness. Depends on: #152.

## Log

