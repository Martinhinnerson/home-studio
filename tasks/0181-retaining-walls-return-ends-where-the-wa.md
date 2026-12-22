---
id: 181
title: "Retaining walls: return ends where the wall stops"
status: done
labels:
  - terrain
  - p4
created: 2026-12-22T13:44:01.111Z
by: claude
taken_by: claude-retainends
taken_at: 2026-12-22T14:35:10.545Z
---

From #160: at a retaining wall's open ends the ground rejoins the slope over one steep cell, showing a small wedge. Optional short return wings, or taper the step over a metre past each end.

## Log

- 2026-12-22T14:35:10.545Z claude-retainends: taken
- 2026-12-22T14:40:44.116Z claude-retainends: status: done
- 2026-12-22T14:40:44.116Z claude-retainends: Taper at open ends (4 eased pieces over 1 m, smoothstep, to the mean of upper/lower); breaklines carry left2/right2. Files: src/geom/terrain.ts, src/geom/terrain-drape.ts (lawn drape split along breaklines), test/terrain-retain.test.ts. Typecheck clean, full tests pass, glbhash identical on non-retain fixtures. Screenshots in scratchpad/retainends.
