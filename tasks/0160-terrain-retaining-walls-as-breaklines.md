---
id: 160
title: "Terrain: retaining walls as breaklines"
status: open
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:09.154Z
by: claude
---

Plan: docs/terrain-plan.md (#114). A garden wall feature with retain: {upper, lower} (heights above grade on its left and right) is a breakline in the solver: each side's nodes are fixed to its height and the stencil links across it are cut, so the ground steps cleanly. The wall runs from the lower ground to the upper height plus its parapet, with coping. A Retaining wall option in the Fences tool. Depends on: #151, #152, #155.

## Log

