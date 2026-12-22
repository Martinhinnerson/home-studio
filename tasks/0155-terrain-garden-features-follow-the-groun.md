---
id: 155
title: "Terrain: garden features follow the ground"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:08.960Z
by: claude
taken_by: claude-terrain-garden
taken_at: 2026-12-22T10:13:09.281Z
---

Plan: docs/terrain-plan.md (#114). Lawns, paths, roads, paving, beds, kerbs and edging drape on the terrain (cell-clipped, lifted by their layer offset plus z). Fences, hedges, garden walls and rails stand on it with raked panels. Decks and terraces are flat at the highest ground plus height, with sides down to the ground. A pond's surface is at the lowest ground on its outline. Garden things and canopy posts stand on the ground. Flat terrain stays identical. Depends on: #152.

## Log

- 2026-12-22T10:13:09.281Z claude-terrain-garden: taken
- 2026-12-22T12:52:14.442Z claude-terrain-garden: status: done
- 2026-12-22T12:52:14.442Z claude-terrain-garden: Garden features follow the terrain. New src/geom/terrain-drape.ts; edits in src/geom/site-features.ts, src/build.ts, src/geom/outbuild.ts; test/terrain-garden.test.ts; fixture test/fixtures/terrain/garden.yaml; note docs/handoffs/155.md. typecheck clean, bun test 1808 pass, browser terrain/garden/site/deck-railing/kerbs ok, flat builds hash-identical to HEAD.
