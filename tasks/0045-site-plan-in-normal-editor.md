---
id: 45
title: Site plan in normal editor
status: done
labels:
  - idea
created: 2026-12-21T08:05:43.757Z
by: owner
taken_by: claude-site2
taken_at: 2026-12-21T12:14:15.624Z
context:
  house: bungalow
  view: plan
  floor: ground
  camera:
    position:
      - 6.018
      - 100
      - -4.476
    target:
      - 6.018
      - 0
      - -4.476
---

Why is the site plan a new separate editor?
Just have a site plan mode where we can edit it in the same viewer as the house.

## Log

- 2026-12-21T12:14:15.624Z claude-site2: taken
- 2026-12-21T12:20:57.032Z claude-site2: Site is now a level in the floor switcher (last entry) in the normal viewer: plan shows plot, house, features, things; 3D shows house and garden; rail swaps to Paths & roads, Areas, Fences & hedges (src/app/tool-site.ts); inspector in panel-site.ts; edits are single undo steps. Removed site-editor.ts and File → Site plan. test/browser/site.ts moved to the integrated mode.
- 2026-12-21T12:20:57.083Z claude-site2: status: done
- 2026-12-21T12:20:57.083Z claude-site2: src/app/tool-site.ts, panel-site.ts, site-pick.ts, main.ts, viewport.ts, editor.ts, panel.ts, inspector.ts, index.html, test/browser/site.ts; site-editor.ts removed
