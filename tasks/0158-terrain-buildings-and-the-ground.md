---
id: 158
title: "Terrain: buildings and the ground"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:09.081Z
by: claude
taken_by: claude-settle
taken_at: 2026-12-22T13:30:45.256Z
---

Plan: docs/terrain-plan.md (#114). building.add defaults z to the highest ground under its rectangle; a building.settle {building, clearance} command and a 'Sit on ground' button; warnings when soil covers a door threshold or window sill; a 'pad round this building' helper that adds a flat closed line with a margin. Depends on: #151, #152.

## Log

- 2026-12-22T13:30:45.256Z claude-settle: taken
- 2026-12-22T13:34:02.297Z claude-settle: status: done
- 2026-12-22T13:34:02.297Z claude-settle: building.add default z on terrain, building.settle, building.pad, soil-over-opening warnings (normalize), House tab buttons (panel-settle.ts), docs/format.md, test/terrain-settle.test.ts, browser suite settle. Not committed.
