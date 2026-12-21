---
id: 18
title: Floors below should have full walls
status: done
labels:
  - bug
created: 2026-12-20T22:00:09.729Z
by: owner
taken_by: claude
taken_at: 2026-12-20T22:08:44.129Z
context:
  house: bungalow
  view: floor
  floor: ground
  camera:
    position:
      - -12.265
      - 13.209
      - 20.849
    target:
      - 6.039
      - 0.625
      - -4.461
---

Now it looks strange when on ground floor and you see in to the basement for example

## Log

- 2026-12-20T22:00:09.735Z owner: screenshot: files/18-1.png
- 2026-12-20T22:08:44.129Z claude: taken
- 2026-12-21T02:17:18.995Z claude: status: done
- 2026-12-21T02:17:18.995Z claude: Same fix as #7 (viewport.ts updateVisibility): with Context on, the basement under the ground floor now shows full-height walls instead of cut ones, so you no longer look into it. Checked on the bungalow example with the camera from the task. Uncommitted; lead commits.
