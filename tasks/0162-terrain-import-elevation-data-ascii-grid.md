---
id: 162
title: "Terrain: import elevation data (ASCII grid, GeoTIFF, contour GeoJSON)"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:09.237Z
by: claude
taken_by: codex
taken_at: 2026-12-22T12:10:10.557Z
---

Plan: docs/terrain-plan.md (#114). CLI home-studio terrain import house.yaml <file> --origin E,N [--rotate deg] [--interval 0.25] [--datum h] [--preview|--write] [--replace]. Reads ESRI ASCII grid, single-band GeoTIFF (uncompressed or Deflate, metric projected CRS, no reprojection) and contour GeoJSON (LineStrings with an elevation field, Points as spot heights). No network fetch. Clips to the plot, converts to heights above grade, extracts and simplifies contours from grids, and writes them as ordinary terrain.line/point controls (source: import) in one batch. Depends on: #151.

## Log

- 2026-12-22T12:10:10.557Z codex: taken
- 2026-12-22T12:15:14.718Z codex: status: done
- 2026-12-22T12:15:14.718Z codex: ESRI ASCII, projected contour GeoJSON, and north-up single-band metric TIFF import with preview-first, atomic write and replace only imported controls. 37 focused tests passed. Scratch GeoJSON and ASCII houses opened in Chrome at 1280 and 375.
