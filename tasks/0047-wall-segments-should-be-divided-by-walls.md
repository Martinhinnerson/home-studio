---
id: 47
title: wall segments should be divided by walls
status: done
labels:
  - bug
created: 2026-12-21T08:10:16.207Z
by: owner
taken_by: claude-paint
taken_at: 2026-12-21T12:14:16.198Z
context:
  house: bungalow
  view: floor
  floor: ground
  selection: floors.1.walls.3
  camera:
    position:
      - 4.137
      - 5.96
      - -3.269
    target:
      - 6.35
      - 0.905
      - -8.2
---

When painting e.g. this wall blue next to the door. Only the segment where the door is should be painted. At the moment also the continuation of the wall in the kitchen etc. is painted. 
The program needs to handle wall segments splitting based on where walls and rooms are.

## Log

- 2026-12-21T08:10:16.211Z owner: screenshot: files/47-1.png
- 2026-12-21T12:14:16.198Z claude-paint: taken
- 2026-12-21T12:25:35.479Z claude-paint: status: done
- 2026-12-21T12:25:35.479Z claude-paint: Paint paints the clicked face segment (between walls meeting that face) as a full-height finish band; Alt-click / 'Whole wall line' paints the whole face; Shift-click samples. New: src/geom/face-segment.ts, src/geom/face-paint.ts, src/app/tool-paint.ts, wall.paint op (src/core/edit-ops.ts, src/app/commands.ts), width-alone band runs from the wall start (src/core/normalize.ts, docs/format.md). Tests: test/face-segment.test.ts, test/app-commands-paint.test.ts, test/model-paint-segments.test.ts, paintSegments in test/browser/tools.ts. Not committed.
