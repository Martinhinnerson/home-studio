---
id: 124
title: "Materials as commands: add and edit custom materials"
status: done
labels:
  - agent-ready
  - format
  - p2
created: 2026-12-22T07:07:36.520Z
by: claude
taken_by: claude-materials
taken_at: 2026-12-22T07:55:42.444Z
---

From the house rebuild (G08). The owner's house has 47 custom materials and no command can add one. Add material.add/set/delete (colour, roughness, texture, pattern, scale) and use them from the Materials tab. See ~/Projects/home/tools/floorplan/studio/rebuild/GAPS.md G08.

## Log

- 2026-12-22T07:55:42.444Z claude-materials: taken
- 2026-12-22T08:07:25.993Z claude-materials: status: done
- 2026-12-22T08:07:25.993Z claude-materials: material.add/set/delete (src/core/ops/material.ts, registered in commands.ts), Materials tab Edit/Copy/Delete with live preview, tests material-ops/app-materials-library/browser house-materials; rebuild scratch uses 16 merged materials. Files: src/core/ops/material.ts src/app/materials-library.ts src/app/commands.ts src/app/style.css test/material-ops.test.ts test/app-materials-library.test.ts test/browser/house-materials.ts tools/browser-suites.ts package.json docs/format.md docs/handoffs/house-materials.md. Not committed (shared files dirty).
