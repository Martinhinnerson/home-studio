---
id: 357
title: Maybe doors and windows should be objects like the furniture are?
status: taken
labels:
  - idea
created: 2026-12-22T20:26:48.912Z
by: owner
taken_by: claude-doorlib
taken_at: 2026-12-22T23:06:56.947Z
context:
  house: Hemma
  view: floor
  floor: ground
  selection: floors.1.walls.1.openings.2
  camera:
    position:
      - 7.548
      - 4.149
      - -20.91
    target:
      - 5.116
      - -1.712
      - -2.742
---

Except they snap on to walls in another way.
How to otherwise handle custom doors like the one in our home? We need a library of doors and windows as well.

## Log

- 2026-12-22T20:26:48.916Z owner: screenshot: files/357-1.png
- 2026-12-22T23:06:56.947Z claude-doorlib: taken
- 2026-12-22T23:27:15.256Z claude-doorlib: First slice done (uncommitted, not staged): design in docs/design/openings-library.md; style: key on openings with doors flush/half-glass/full-glass/panel and windows fixed/casement/two-pane (src/geom/opening-styles.ts, normalize, floor builder), opening.set style, public fixture test/fixtures/doorlib, test/opening-styles.test.ts. Files without style build byte-identically (35 fixtures hashed). Remaining: house-local opening_styles: (house, then personal, then built-in), opening.add style, threshold, sliding-patio / double / glass-strip / transom styles, GLB model for truly custom doors, style picker with thumbnails in the opening inspector (second session owns it), then the owner's doors with approval.
- 2026-12-22T23:27:15.523Z claude-doorlib: Answer for the owner: Doors and windows now come from a library like furniture, but they stay part of the wall, so they still snap, cut their hole and swing as before. You pick a style (flush, half-glass, full-glass, panel door; fixed, casement, two-pane window) and the opening keeps its size and place. A custom door like your front door becomes your own house style built from the same parts (glass strips, panels, rails); a 3D model is the fallback for anything really unusual. A style picker in the Properties panel comes next.
