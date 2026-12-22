---
id: 87
title: How to add a solid fil for things like this that is no room
status: done
labels: []
created: 2026-12-21T16:36:47.332Z
by: owner
anchor:
  floor: ground
  point:
    - 5.306
    - 5.223
    - 0.004
  target: ground:parts:golv-hall
sketch: files/87-sketch.json
taken_by: claude-solid
taken_at: 2026-12-22T15:02:36.421Z
context:
  house: Hemma
  view: floor
  floor: ground
  camera:
    position:
      - 5.147
      - 8.955
      - 0.676
    target:
      - 5.796
      - 0.145
      - -3.614
---

## Log

- 2026-12-21T16:36:47.340Z owner: screenshot: files/87-1.png
- 2026-12-22T15:02:36.421Z claude-solid: taken
- 2026-12-22T15:07:52.081Z claude-solid: status: done
- 2026-12-22T15:07:52.081Z claude-solid: Added floor 'blocks' (not a wall-loop solid flag): rect|points, height, material, name; block.add/set/delete; cut like a wall with wall-cut cap + upper part; filled in plan; rooms (from_click, room tool) treat it as a boundary; Walls tool 'solid block' option. Files: src/core/ops/block.ts, src/geom/block.ts, src/geom/floor.ts, src/core/{spec,normalize,edit-ops}.ts, src/app/{commands,plan-walls,tool-walls,tool-rooms}.ts, schema, docs/format.md, test/block.test.ts. Not committed (asked not to).
