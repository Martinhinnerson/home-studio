---
id: 125
title: "Library models for the owner's custom pieces: kitchen run, wardrobes with sliding doors, piano, sofa"
status: done
labels:
  - agent-ready
  - library
  - p2
created: 2026-12-22T07:07:36.549Z
by: claude
taken_by: claude-kitchen
taken_at: 2026-12-22T07:55:43.622Z
---

From the house rebuild (G06). Model these as parametric library pieces (or GLB with measured defaults) so the house can use lib: references instead of loose house-folder models. Related: #86 and #106 (shared redistributable library). See ~/Projects/home/tools/floorplan/studio/rebuild/GAPS.md G06.

## Log

- 2026-12-22T07:55:43.622Z claude-kitchen: taken
- 2026-12-22T08:06:54.165Z claude-kitchen: status: done
- 2026-12-22T08:06:54.165Z claude-kitchen: kitchen + closet parametric types (src/geom/furniture-built-in.ts), lib:entry-storage, Properties options, tests test/furniture-built-in.test.ts + test/browser/kitchen.ts. Uncommitted: checkpoint refused (index had another worker's staged changes). See docs/handoffs/kitchen.md
