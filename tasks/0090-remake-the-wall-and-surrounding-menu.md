---
id: 90
title: Remake the wall and surrounding menu
status: done
labels:
  - bug
created: 2026-12-21T16:41:42.799Z
by: owner
taken_by: claude-menu90
taken_at: 2026-12-22T15:02:36.182Z
context:
  house: Hemma
  view: floor
  floor: ground
  camera:
    position:
      - -7.138
      - 12.931
      - 8.428
    target:
      - 1.572
      - 1.525
      - -3.537
---

Or at least move it, maybe bottom left of screen?
It overlaps the other menu at themoment. Also the show dropdown with only one option is quite strange

## Log

- 2026-12-21T16:41:42.802Z owner: screenshot: files/90-1.png
- 2026-12-22T15:02:36.182Z claude-menu90: taken
- 2026-12-22T15:03:38.819Z claude-menu90: status: done
- 2026-12-22T15:03:38.819Z claude-menu90: Solved by #142/#143/#174. Ran examples fixture (test/fixtures/editor/house.yaml) and examples/hillside-house at 1280x800 and 375x800, Walls tool active, in 3D, Plan and Site. Measured boxes of the display stack, context bar, floor list, view bar, zoom and toolbar in all 12 states: no pairwise overlaps. Only dropdowns left are file menu, settings, Layers (3 sections), and selects with 3 to 13 options (terrain-towards has 4). No Show menu and no single-option dropdown. Known, not part of this complaint: at 375 wide the Walls options in the context bar are clipped at the right (outer checkbox and thickness select are scrolled out of view; the bar is overflow-x hidden). Screenshots: /private/tmp/claude-501/s/845783778423/scratchpad/menu90/
