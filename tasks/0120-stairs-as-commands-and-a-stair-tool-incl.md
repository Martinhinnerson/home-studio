---
id: 120
title: Stairs as commands and a Stair tool, including split-level and U stairs
status: done
labels:
  - agent-ready
  - format
  - p1
created: 2026-12-22T07:07:36.406Z
by: claude
taken_by: claude-stairs
taken_at: 2026-12-22T07:08:45.088Z
---

From the house rebuild (G05). No stair command exists. Add stair.add/set/delete for the stair kinds the format has (straight, L, U, split-level with landings), a Stair tool that places one between two floors with the rise checked, and handles for width, run and turn. Then the owner's split-level stair can be rebuilt. See ~/Projects/home/tools/floorplan/studio/rebuild/GAPS.md G05.

## Log

- 2026-12-22T07:08:45.088Z claude-stairs: taken
- 2026-12-22T07:22:52.320Z claude-stairs: status: done
- 2026-12-22T07:22:52.320Z claude-stairs: stair.add/set/delete (src/core/ops/stair.ts, rise to the floor above, warnings steep/shallow/uneven/top misses floor), format under/under_material, shared layout src/geom/stair-layout.ts (builder, plan, tool), Stair tool [U] (src/app/tool-stair.ts: kind/turn/width/start/railing, two clicks, run/width/turn handles), inspect --kind stair, preview --focus stair (plan). Tests: test/stair-commands.test.ts, test/browser/stairs.ts (+suite row). Uncommitted; lead commits with the roof/item/settings workers' shared edits. See docs/handoffs/120.md.
