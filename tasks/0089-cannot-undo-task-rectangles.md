---
id: 89
title: Cannot undo task rectangles.
status: done
labels:
  - bug
created: 2026-12-21T16:40:49.811Z
by: owner
anchor:
  floor: ground
  point:
    - 14.666
    - 22.674
    - 0
sketch: files/89-sketch.json
context:
  house: Hemma
  view: floor
  floor: ground
  camera:
    position:
      - -0.795
      - 12.243
      - 8.548
    target:
      - 11.231
      - 1.303
      - -6.401
---

Also drawing them is strange as it only applies to flat floor

## Log

- 2026-12-21T16:40:49.814Z owner: screenshot: files/89-1.png
- 2026-12-21T18:56:16.336Z claude-bugs: status: done
- 2026-12-21T18:56:16.336Z claude-bugs: Ctrl/Cmd+Z now undoes task marks (src/app/task-marks.ts). Rectangles already work on walls and in every view (tested); no flat-floor-only cause found. Test: test/browser/bugs.ts
