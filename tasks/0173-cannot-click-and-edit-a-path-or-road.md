---
id: 173
title: Cannot click and edit a path or road
status: done
labels:
  - bug
created: 2026-12-22T12:23:44.537Z
by: owner
taken_by: claude-pathpick
taken_at: 2026-12-22T14:30:38.675Z
context:
  house: hillside-house
  view: plan
  floor: garden
  selection: site:driveway:driveway
  camera:
    position:
      - -0.311
      - 98.65
      - 11.122
    target:
      - -0.311
      - -1.35
      - 11.122
---

## Log

- 2026-12-22T12:23:44.538Z owner: screenshot: files/173-1.png
- 2026-12-22T14:30:38.675Z claude-pathpick: taken
- 2026-12-22T14:34:11.501Z claude-pathpick: status: done
- 2026-12-22T14:34:11.501Z claude-pathpick: Select tool now shows and drags the points of a selected site feature (path, road, driveway, fence, area), via SiteTool reuse in src/app/tools.ts. Picking itself already worked. New suite test/browser/pathpick.ts (+ row in tools/browser-suites.ts).
