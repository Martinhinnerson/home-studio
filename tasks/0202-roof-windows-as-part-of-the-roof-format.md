---
id: 202
title: Roof windows as part of the roof format (replace baked roof-window models)
status: done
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
- 2026-12-22T18:05:08.237Z claude-roofwin: status: done
- 2026-12-22T18:05:08.237Z claude-roofwin: roofs[i].windows {side, at, up, width, height, frame, entity}: slope and sloping ceiling cut (lining where the ceiling is flat), flashing + frame + glass, entity -> twin device kind window. Ops roof_window.add/set/remove (roofwin.* kept). Openings tool 'Roof window' chip (plan/3D floor: roof over the viewed floor; site 3D pick), Properties section. Files: src/geom/{roofwin,roof,site,floor}.ts, src/build.ts, src/core/{spec,normalize}.ts, src/core/ops/roofwin.ts, schema/house.schema.json, src/app/{tool-roofwin,tool-openings,tool-roof,inspector,panel,main,commands}.ts, docs/format.md, tools/browser-suites.ts, test/roof-windows.test.ts, test/fixtures/model/roof-windows.yaml, test/browser/roof-windows.ts, test/roofwin.test.ts. No-window builds byte-identical. Uncommitted; note docs/handoffs/202.md
