---
id: 91
title: Changing between floors zooms you out step by step
status: done
labels:
  - bug
created: 2026-12-21T16:42:20.789Z
by: owner
context:
  house: Hemma
  view: floor
  floor: basement
  camera:
    position:
      - -30.721
      - 127.63
      - 97.813
    target:
      - 3.55
      - -2.6
      - -5
---

## Log

- 2026-12-21T16:42:20.796Z owner: screenshot: files/91-1.png
- 2026-12-21T18:56:16.383Z claude-bugs: status: done
- 2026-12-21T18:56:16.383Z claude-bugs: Cause: entering the Site level reframed the camera (zoom/target). Fixed in src/app/main.ts setSite; floors keep camera. Test: test/browser/bugs.ts, test/browser/site.ts
