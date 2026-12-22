---
id: 169
title: Hover over symbols should show tooltip
status: done
labels:
  - bug
  - idea
created: 2026-12-22T12:19:25.397Z
by: owner
taken_by: claude-tooltips
taken_at: 2026-12-22T14:30:38.384Z
context:
  house: bungalow
  view: floor
  floor: ground
  camera:
    position:
      - -20.031
      - 10.949
      - 11.828
    target:
      - 6.039
      - 0.625
      - -4.461
---

For example the "full wall" button if hovered over should have a tooltip

## Log

- 2026-12-22T12:19:25.400Z owner: screenshot: files/169-1.png
- 2026-12-22T14:30:38.384Z claude-tooltips: taken
- 2026-12-22T14:33:00.731Z claude-tooltips: status: done
- 2026-12-22T14:33:00.731Z claude-tooltips: Titles: the display stack (Whole walls, Surroundings, Drawing) already had titles; added aria-label to each. Zoom, fit, undo, redo, help, the floor buttons, the gate and panel x buttons and the paint swatches already had titles. Added title=Close to the inspect popup close button in src/app/render-live.ts. Files: src/app/index.html, src/app/render-live.ts, test/app-icon-titles.test.ts (new; asserts every icon-only button in the header and view controls has a non-empty title). bun test --parallel=4 passes 1888/1888 on rerun (one earlier run had a timing failure in cli-preview-plan that passed alone). bun run typecheck has 3 errors in test/browser/items.ts, an uncommitted file I did not touch. Nothing committed or staged.
