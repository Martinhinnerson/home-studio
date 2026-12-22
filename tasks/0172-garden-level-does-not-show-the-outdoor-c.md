---
id: 172
title: Garden level does not show the outdoor context
status: done
labels:
  - bug
created: 2026-12-22T12:22:22.463Z
by: owner
taken_by: claude-views
taken_at: 2026-12-22T14:30:39.032Z
context:
  house: hillside-house
  view: floor
  floor: garden
  camera:
    position:
      - -12.137
      - 7.992
      - 16.316
    target:
      - 5
      - -2.075
      - -4
---

## Log

- 2026-12-22T12:22:22.466Z owner: screenshot: files/172-1.png
- 2026-12-22T14:30:39.032Z claude-views: taken
- 2026-12-22T14:44:44.129Z claude-views: status: done
- 2026-12-22T14:44:44.129Z claude-views: Ground/garden lives on the entry floor root, which was hidden when a lower floor was viewed; ground-only pass in viewport.updateVisibility fixes it
