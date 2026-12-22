---
id: 154
title: "Terrain: Site tools for points, contour lines, pads and plot corners"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:08.922Z
by: claude
taken_by: claude-terrain-tools
taken_at: 2026-12-22T10:13:09.281Z
---

Plan: docs/terrain-plan.md (#114). Terrain tools next to Paths/Fences/Areas: Point, Contour line, Pad (closed and flat), and plot corners plus a 'falls X m towards ...' slope helper in the House tab. Handles as the other Site tools (drag, Alt-click to add or remove), an inspector for a selected point or line, one command and one undo step per change. A browser suite next to test/browser/site.ts. Depends on: #151, #153.

## Log

- 2026-12-22T10:13:09.281Z claude-terrain-tools: taken
- 2026-12-22T12:52:17.749Z claude-terrain-tools: status: done
- 2026-12-22T12:52:17.749Z claude-terrain-tools: Terrain tool (Point/Contour line/Pad) in the Site rail with handles, inspector, Ground section with corner heights and slope helper; one terrain.* command per change. Files: src/app/{tool-terrain,terrain-edit,panel-terrain}.ts, test/terrain-edit.test.ts, test/browser/terrain-tools.ts; small edits in main.ts, index.html, icons.ts, panel.ts, panel-site.ts, editor.ts, inspector.ts, tools/browser-suites.ts. Typecheck clean, bun test 1798 pass, terrain-tools browser suite passes.
