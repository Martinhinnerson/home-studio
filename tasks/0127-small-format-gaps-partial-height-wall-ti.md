---
id: 127
title: "Small format gaps: partial-height wall tiling, shaped windows, power sensor labels"
status: done
labels:
  - agent-ready
  - format
  - p3
created: 2026-12-22T07:07:36.605Z
by: claude
taken_by: claude-gaps127
taken_at: 2026-12-22T14:37:35.233Z
---

From the house rebuild (G12, G13). The kitchen's tile band up to part of the wall height (a wall finish property), the hexagonal window (opening shape through commands), and labels on power sensors. See the local rebuild notes (GAPS.md) G12-G13.

## Log

- 2026-12-22T14:37:35.233Z claude-gaps127: taken
- 2026-12-22T14:38:48.182Z claude-gaps127: status: done
- 2026-12-22T14:38:48.182Z claude-gaps127: 1 wall finish bands over z range: already done (wall.set finish bands [{material,z:[a,b],offset,width}], test in app-commands.test.ts). 2 opening.add/set shape/rise/points: already done (#145). 3 power sensor label: added to sensor.add/set (label, null removes), drawn beside the symbol in plan (plan-devices.ts); schema, twin.json already had it; docs/format.md updated. Files: src/core/edit-ops.ts src/app/commands.ts src/app/plan-devices.ts docs/format.md test/app-commands-items.test.ts
