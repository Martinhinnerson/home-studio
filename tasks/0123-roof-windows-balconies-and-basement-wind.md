---
id: 123
title: Roof windows, balconies and basement windows as real elements
status: done
labels:
  - agent-ready
  - format
  - p2
created: 2026-12-22T07:07:36.492Z
by: claude
taken_by: claude-roofwin
taken_at: 2026-12-22T07:55:43.020Z
---

From the house rebuild (G07). The three roof windows, the balcony and the basement windows exist only inside models. Add roof windows (placed on a roof plane), a balcony element (slab, railing kind, doors to it), and make sure basement windows can be ordinary openings; read the basement window positions out of their model for the owner's house. See ~/Projects/home/tools/floorplan/studio/rebuild/GAPS.md G07.

## Log

- 2026-12-22T07:55:43.020Z claude-roofwin: taken
- 2026-12-22T08:07:52.023Z claude-roofwin: status: done
- 2026-12-22T08:07:52.023Z claude-roofwin: Roof windows (roofwin.add/set/delete), balconies (balcony.add/set/delete), basement windows as plain openings (batch in scratchpad/roofwin/owner-extras.json). Simplified: roof window = rectangle on a slope, balcony = slab + glass railing. Files: src/core/ops/{roofwin,balcony}.ts, src/geom/{roofwin,balcony}.ts, roof.ts, floor.ts, spec/normalize/schema, commands.ts, tool-roof.ts, plan-items.ts, docs/format.md, test/roofwin.test.ts, test/browser/roofwin.ts. Uncommitted: shared files depend on other workers' uncommitted work. Notes in docs/handoffs/roofwin.md
