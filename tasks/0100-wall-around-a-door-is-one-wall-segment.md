---
id: 100
title: Wall around a door is one wall segment
status: done
labels:
  - bug
created: 2026-12-21T18:40:22.903Z
by: owner
taken_by: codex
taken_at: 2026-12-22T06:43:17.409Z
context:
  house: Hemma
  view: floor
  floor: ground
  selection: floors.1.walls.14
  camera:
    position:
      - 2.944
      - 5.524
      - -4.067
    target:
      - 9.227
      - 0.083
      - -7.159
---

Coloring should be the same for the whole wall around a door and window. If the opening is all the way from floor to the ceiling, it divides the wall into two walls.

## Log

- 2026-12-21T18:40:22.905Z owner: screenshot: files/100-1.png
- 2026-12-22T06:43:17.409Z codex: taken
- 2026-12-22T06:47:03.753Z codex: status: done
- 2026-12-22T06:47:03.753Z codex: Paint one continuous wall face around normal doors and windows, preserve height bands, and split at rectangular full-height gaps. Chrome verified paint, hover, jambs and Undo.
