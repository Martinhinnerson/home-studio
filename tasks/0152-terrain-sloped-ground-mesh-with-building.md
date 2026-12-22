---
id: 152
title: "Terrain: sloped ground mesh with buildings cut out"
status: done
labels:
  - terrain
  - agent-ready
  - p2
created: 2026-12-22T08:45:08.849Z
by: claude
taken_by: claude-terrain-mesh
taken_at: 2026-12-22T09:00:15.482Z
---

Plan: docs/terrain-plan.md (#114). Minimal first step. buildGround builds the grid mesh from the solved terrain (cells clipped round holes with areaMinus, smooth normals, edge skirt) when site.terrain exists; flat keeps the old box path. Every building's lowest-floor footprint is cut out, and the base floor's façade or plinth runs down to the lowest ground along each wall. Ponds and ramps stay cut out. Check with preview images of a sloped fixture. Depends on: #151.

## Log

- 2026-12-22T09:00:15.482Z claude-terrain-mesh: taken
- 2026-12-22T09:12:24.141Z claude-terrain-mesh: status: done
- 2026-12-22T09:12:24.141Z claude-terrain-mesh: Ground is a grid mesh from solveTerrain when site.terrain exists (src/geom/terrain-mesh.ts: smooth node normals, cells clipped round holes with areaMinus, skirt + bottom 0.2 m under the lowest ground). Holes: every building's lowest floor (houseHoles + walled space no room covers via baseSlabRects), ponds, ramps. Base floors' plinth runs to the lowest ground along each wall's outer face (floor.ts clad via plinthGround). Flat path untouched: all fixtures + ha-house3d examples build byte-identical GLB/twin vs HEAD. Changed: src/geom/terrain-mesh.ts (new), src/geom/site.ts, src/geom/floor.ts, test/terrain-mesh.test.ts, test/browser/terrain.ts, tools/browser-suites.ts (terrain row), docs/handoffs/152.md. Not committed.
