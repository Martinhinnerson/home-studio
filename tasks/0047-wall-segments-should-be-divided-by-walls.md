---
id: 47
title: wall segments should be divided by walls
status: open
labels:
  - bug
created: 2026-12-21T08:10:16.207Z
by: owner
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
