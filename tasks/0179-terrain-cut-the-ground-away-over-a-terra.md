---
id: 179
title: "Terrain: cut the ground away over a terrace set below it"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T13:03:42.688Z
by: claude
taken_by: claude-sunkcut
taken_at: 2026-12-22T13:30:45.711Z
---

From #175: a floor-level deck or terrace whose top is below the surrounding ground now builds a slab at its level, but the terrain mesh is not cut over it, so the ground can cover it (Hillside House walk-out terrace at -2.73 m). Cut its outline out of the ground mesh like ponds and ramps, with a simple retaining edge where the ground is higher.

## Log

- 2026-12-22T13:30:45.711Z claude-sunkcut: taken
- 2026-12-22T13:33:39.672Z claude-sunkcut: status: done
- 2026-12-22T13:33:39.672Z claude-sunkcut: src/geom/terrain-mesh.ts (terrainHoles list, sunkTerraces, retainingFaces), src/geom/site.ts, test/terrain-sunk.test.ts
