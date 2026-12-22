---
id: 117
title: "Roofs as commands and a Roof tool: gable, hip, shed and flat roofs, dormers, chimneys"
status: done
labels:
  - agent-ready
  - format
  - p1
created: 2026-12-22T07:07:36.318Z
by: claude
taken_by: claude-roofs
taken_at: 2026-12-22T07:08:46.322Z
---

From the house rebuild (G01). No command adds or edits site.roofs. Add roof.add/set/delete (gable, hip, shed, flat; pitch, overhang, eaves and ridge heights, which walls it rests on), dormers and chimneys as parts of a roof, and a Roof tool in the editor (pick walls or draw an outline, then adjust pitch and overhang with handles and Properties). Undo through the command layer. See ~/Projects/home/tools/floorplan/studio/rebuild/GAPS.md G01.

## Log

- 2026-12-22T07:08:46.322Z claude-roofs: taken
- 2026-12-22T07:28:23.030Z claude-roofs: status: done
- 2026-12-22T07:28:23.030Z claude-roofs: roof.add/set/delete and dormer.add/set/delete (src/core/ops/roof.ts, registered in src/app/commands.ts); Roof tool (src/app/tool-roof.ts, key K, Properties via roofSection in panel.ts); tests test/roof-commands.test.ts, test/browser/roofs.ts (suite row added). Uncommitted: lead commits with the item/settings/stair workers' files (shared commands.ts, tools.ts, panel.ts). Note docs/handoffs/117.md.
