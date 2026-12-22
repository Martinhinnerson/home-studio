---
id: 121
title: "Garden features: paths, fences, decks, ponds, beds and the ground as commands and tools"
status: done
labels:
  - agent-ready
  - site
  - p2
created: 2026-12-22T07:07:36.434Z
by: claude
taken_by: claude-garden
taken_at: 2026-12-22T07:55:43.118Z
---

From the house rebuild (G04a). These exist in the owner's house only as models or hand-written site entries. Add commands and Site tools for paths (width, material), fences (height, style, gates), decks (height, boards, steps), ponds and beds (outline), and the ground surface. Relates to #92 and #114. See ~/Projects/home/tools/floorplan/studio/rebuild/GAPS.md G04.

## Log

- 2026-12-22T07:55:43.118Z claude-garden: taken
- 2026-12-22T08:06:27.743Z claude-garden: garden: ops in src/core/ops/garden.ts (feature.*, gate.*, ground.add), fence mesh/glass, Site tools via commands, test/garden-commands.test.ts, test/browser/garden.ts. Not committed: shared files hold others' edits. See docs/handoffs/garden.md
- 2026-12-22T08:06:27.784Z claude-garden: status: done
- 2026-12-22T08:06:27.784Z claude-garden: files: src/core/ops/garden.ts src/app/tool-site.ts src/app/panel-site.ts src/geom/site-features.ts src/core/site-features.ts tests; uncommitted
