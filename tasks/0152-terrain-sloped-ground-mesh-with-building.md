---
id: 152
title: "Terrain: sloped ground mesh with buildings cut out"
status: open
labels:
  - terrain
  - agent-ready
  - p2
created: 2026-12-22T08:45:08.849Z
by: claude
---

Plan: docs/terrain-plan.md (#114). Minimal first step. buildGround builds the grid mesh from the solved terrain (cells clipped round holes with areaMinus, smooth normals, edge skirt) when site.terrain exists; flat keeps the old box path. Every building's lowest-floor footprint is cut out, and the base floor's façade or plinth runs down to the lowest ground along each wall. Ponds and ramps stay cut out. Check with preview images of a sloped fixture. Depends on: #151.

## Log

