---
id: 133
title: Stairs are not cut at the floor's view height in the floor view
status: done
labels:
  - agent-ready
  - editor
  - p1
created: 2026-12-22T07:23:32.687Z
by: claude
taken_by: claude-stairwell
taken_at: 2026-12-22T07:31:23.226Z
---

From #120 screenshots: a U stair on the ground floor shows in full above the ceiling in the 3D floor view, while walls and everything else are cut at the floor's cut height (the owner's current model cuts it). Cut stairs and their railings at the floor's view height, like walls; the part above belongs to the floor above.

## Log

- 2026-12-22T07:31:23.226Z claude-stairwell: taken
- 2026-12-22T07:57:26.710Z claude-stairwell: Stairs, railings and underside are cut at the floor's cut height (Stairs N / Stairs N upper, extras upper); editor hides above-cut in floor view, shows with whole walls and outside. See docs/handoffs/stairwell.md
- 2026-12-22T07:57:34.766Z claude-stairwell: status: done
- 2026-12-22T07:57:34.766Z claude-stairwell: src/geom/floor.ts, src/app/viewport.ts, src/export/twin.ts, test/stairwell.test.ts, test/browser/stairwell.ts; uncommitted
