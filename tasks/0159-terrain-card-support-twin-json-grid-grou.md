---
id: 159
title: "Terrain: card support (twin.json grid, groundAt, slope past the plot)"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:09.120Z
by: claude
taken_by: claude-cardterrain
taken_at: 2026-12-22T13:30:45.165Z
---

Plan: docs/terrain-plan.md (#114). twin.json site.terrain (the solved grid at 1 m in cm integers plus edge slopes, only when terrain exists; additive, VIEWER_API unchanged; docs/viewer-contract.md). Viewer groundAt replaces the flat-grade assumptions (rain and snow, snowman spot, birds/flies/sleigh, grid cable, basement soil cutaway). _surround continues the slope past the plot: h = h_edge + s*d*exp(-d/40 m), slope capped at 30 %, streets follow it, street detection not by flatness. Check floor and cutaway views and the HA harness. Depends on: #152.

## Log

- 2026-12-22T13:30:45.165Z claude-cardterrain: taken
- 2026-12-22T13:43:16.525Z claude-cardterrain: status: done
- 2026-12-22T13:43:16.525Z claude-cardterrain: twin.json site.terrain (1 m grid in cm + edge slopes, only with terrain; twinTerrain in src/export/twin.ts); viewer groundFn (src/viewer/terrain.ts) wired into src/viewer/core.ts siteFrom as site.ground: rain/snow/leaves, snowman spot (+ level check), fireflies, birds/sleigh, fireworks, lightning, grid cable, window/yard glow, advent stars, sprinkler, basement soil heightfield; _surround land follows h_edge+s·d·e^(-d/40) capped 30 %, streets found without flatness and extended along the land (lamps, traffic). Viewer 1.2.0, VIEWER_API 1. docs/viewer-contract.md. Tests: test/viewer-terrain.test.ts; typecheck, bun test, viewer/parity/ha/cutaway/render/live browser suites pass. Not committed; ha-house3d needs re-vendoring to show it.
