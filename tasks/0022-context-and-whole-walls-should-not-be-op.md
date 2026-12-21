---
id: 22
title: Context and whole walls should not be options in the same menu as the 3d/plan/outside selections.
status: done
labels:
  - idea
created: 2026-12-20T22:06:33.660Z
by: owner
taken_by: claude-ui
taken_at: 2026-12-21T02:12:05.781Z
---

## Log

- 2026-12-21T02:12:05.781Z claude-ui: taken
- 2026-12-21T02:17:45.063Z claude-ui: Proposal in docs/ui-menus.md §3.3 and plan step 4: view switcher keeps only 3D/Plan/Outside; Whole walls + Surroundings (was Context) + Drawing + Show▾ popover (layers, labels, grid) in a separate top-right pill. Mockup mock-1/mock-4.
- 2026-12-21T02:28:48.595Z claude-ui: Implemented (docs/ui-menus.md step 4): #views holds only 3D/Plan/Outside; new #show pill top right holds Whole walls (3D), Surroundings (was Context, 3D), Drawing (plan) and a Show ▾ popover (plan layers table with #plan-items as the Furniture row, room labels, dimension labels, grid); #nav pill bottom right: zoom −/+ and Fit. Files: src/app/index.html, style.css, main.ts, viewport.ts (zoomBy).
- 2026-12-21T02:28:55.894Z claude-ui: status: done
- 2026-12-21T02:28:55.894Z claude-ui: View switcher apart from toggles: src/app/index.html, style.css, main.ts, viewport.ts; test/browser/editor.ts passes
