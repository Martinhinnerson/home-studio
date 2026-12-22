---
id: 155
title: "Terrain: garden features follow the ground"
status: open
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:08.960Z
by: claude
---

Plan: docs/terrain-plan.md (#114). Lawns, paths, roads, paving, beds, kerbs and edging drape on the terrain (cell-clipped, lifted by their layer offset plus z). Fences, hedges, garden walls and rails stand on it with raked panels. Decks and terraces are flat at the highest ground plus height, with sides down to the ground. A pond's surface is at the lowest ground on its outline. Garden things and canopy posts stand on the ground. Flat terrain stays identical. Depends on: #152.

## Log

