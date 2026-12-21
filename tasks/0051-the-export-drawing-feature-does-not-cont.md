---
id: 51
title: The export drawing feature does not contain all features from old house3d
status: done
labels:
  - bug
created: 2026-12-21T08:18:13.837Z
by: owner
taken_by: claude-drawings2
taken_at: 2026-12-21T12:14:15.435Z
context:
  house: bungalow
  view: plan
  floor: ground
  camera:
    position:
      - 6.472
      - 100
      - -6.228
    target:
      - 6.472
      - -0
      - -6.228
---

Like e.g. choosing if furniture should be there or not.

## Log

- 2026-12-21T08:18:13.840Z owner: screenshot: files/51-1.png
- 2026-12-21T12:14:15.435Z claude-drawings2: taken
- 2026-12-21T12:17:30.893Z claude-drawings2: status: done
- 2026-12-21T12:17:30.893Z claude-drawings2: Drawing export now has layer toggles (furniture, names, areas, dims, openings, codes, grid, north, scalebar), units mm/m, orientation/title/note/levels, measurement list CSV, live preview in the dialog, matching CLI flags. Files: src/export/drawing.ts, src/cli/drawing.ts, src/app/drawing-export.ts, test/export-drawing.test.ts, docs/handoffs/drawings.md. Gap list in docs/handoffs/drawings.md.
