---
id: 202
title: Roof windows as part of the roof format (replace baked roof-window models)
status: taken
labels:
  - agent-ready
  - editor
  - house
  - roof
created: 2026-12-22T17:51:42.229Z
by: claude
taken_by: claude-roofwin
taken_at: 2026-12-22T17:52:14.222Z
---

From #61: the owner wants the whole roof modelled in home-studio, not a custom model. Add roof windows to roofs: roofs[i].windows: [{at (along the eave), up (distance up the slope), width, height, frame material, optional entity}], cut into the roof surface (and the ceiling below where there is one), with a flashing frame and glass; a twin item when an entity is given. Ops roof_window.add/set/remove, Properties, a Roof-window choice in the Openings tool when a roof is under the cursor. Accept: unit tests for the cut and placement on gable and hip roofs; browser test places one and undoes it; the twin lists it.

## Log

- 2026-12-22T17:52:14.222Z claude-roofwin: taken
