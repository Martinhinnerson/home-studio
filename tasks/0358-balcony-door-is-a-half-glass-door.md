---
id: 358
title: Balcony door is a half-glass door.
status: done
labels:
  - idea
created: 2026-12-22T20:27:45.768Z
by: owner
taken_by: claude-doorlib
taken_at: 2026-12-22T23:06:57.021Z
context:
  house: Hemma
  view: floor
  floor: ground
  selection: floors.2.walls.3.openings.0
  camera:
    position:
      - 19.048
      - 8.887
      - -1.993
    target:
      - 0.909
      - -1.695
      - -7.456
---

This connects to the task about objects for doors and windows.

## Log

- 2026-12-22T20:27:45.771Z owner: screenshot: files/358-1.png
- 2026-12-22T23:06:57.021Z claude-doorlib: taken
- 2026-12-22T23:27:15.784Z claude-doorlib: half-glass is now a door style (style: half-glass): solid lower half, glass in the house's glass in the upper half, a handle on the free edge. Shown on the public fixture test/fixtures/doorlib (upper-floor balcony door); checked in unit tests and Chrome 3D shots. The owner's own balcony door gets style: half-glass later, with approval (opening.set {opening, style: half-glass}).
- 2026-12-22T23:27:16.128Z claude-doorlib: status: done
- 2026-12-22T23:27:16.128Z claude-doorlib: style: half-glass in src/geom/opening-styles.ts + floor builder; fixture test/fixtures/doorlib; tests test/opening-styles.test.ts; uncommitted
