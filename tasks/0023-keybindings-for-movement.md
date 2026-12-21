---
id: 23
title: keybindings for movement
status: done
labels:
  - idea
created: 2026-12-20T22:08:33.197Z
by: owner
taken_by: claude-ui
taken_at: 2026-12-21T02:12:05.841Z
---

e.g. wasd and arrows for panning camera.

## Log

- 2026-12-21T02:12:05.841Z claude-ui: taken
- 2026-12-21T02:17:45.112Z claude-ui: Proposal in docs/ui-menus.md §5 and plan step 7: WASD/arrows pan (Shift faster), Q/E orbit in 3D, +/- zoom; Walls moves W→L, Outside E→1; arrows nudge only in Move tool; ignored while typing. Needs test change: editor.ts presses 'w' at lines 257/563/653.
- 2026-12-21T07:13:20.189Z claude-ui: Implemented (docs/ui-menus.md step 7): WASD/arrows pan (held, eased, ~40% of the view width per second, Shift ×3), Q/E orbit in 3D, +/− zoom, arrows nudge the selected item in the Move tool; ignored while typing. Walls moved W→L, Outside E→1; I Furniture, C Surroundings, N add task, ? sheet. One SHORTCUTS table in src/app/shortcuts.ts drives keys, sheet and tooltips. viewport.ts: panBy, orbitBy, groundAxes, zoomBy. Browser check menuKeys in test/browser/editor.ts.
- 2026-12-21T07:13:20.241Z claude-ui: status: done
- 2026-12-21T07:13:20.241Z claude-ui: src/app/{shortcuts,main,viewport}.ts, test/browser/editor.ts (menuKeys); test:browser passes
