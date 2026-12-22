---
id: 353
title: Why is there a limit for how close to a wall a door can be?
status: done
labels:
  - bug
created: 2026-12-22T20:21:56.636Z
by: owner
taken_by: claude-doorclamp
taken_at: 2026-12-22T23:06:14.780Z
context:
  house: Hemma
  view: plan
  floor: basement
  selection: floors.0.walls.0.openings.1
  camera:
    position:
      - 1.585
      - 98.2
      - 1.23
    target:
      - 1.585
      - -1.8
      - 1.23
---

## Log

- 2026-12-22T20:21:56.641Z owner: screenshot: files/353-1.png
- 2026-12-22T23:06:14.780Z claude-doorclamp: taken
- 2026-12-22T23:08:40.262Z claude-doorclamp: Why the limit: a door or window needs at least 10 cm of wall between it and a wall end, another wall or a neighbouring opening, so no thin sliver of wall is left. Joining walls were also measured from the wall's centre line while the drag ignored them completely, so near a corner the door stopped short or turned red. Now: a door or window can go right up to the inner face of a joining wall (flush, no gap). Dragging near a corner snaps it flush against that face. It still can't overlap the joining wall or another opening, and a sliver of wall under 10 cm next to it is still refused.
- 2026-12-22T23:08:40.390Z claude-doorclamp: status: done
- 2026-12-22T23:08:40.390Z claude-doorclamp: src/geom/openings.ts (settleOffset), src/app/tool-opening-drag.ts, test/openings.test.ts
