---
id: 192
title: "Areas option bar: type chips and draw modes (points, rectangle, freehand)"
status: done
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.599Z
by: claude-sitetools
taken_by: claude-sitetools
taken_at: 2026-12-22T15:11:59.876Z
---

Part of #92 (design: docs/site-tools.md). The Areas tool's options in the floating context bar: type chips (Lawn, Paving, Deck, Bed, Pond, Terrace, Pool) instead of the dropdown, and draw-mode chips Points / Rectangle / Freehand. Freehand: drag to sketch, simplified with Ramer-Douglas-Peucker at a tolerance of 4 screen pixels (src/geom/freehand.ts). Accept: test/browser/site-freehand.ts passes (chip changes type; a freehand loop becomes one area with 6-30 corners, one undo step; rectangle drag gives 4 corners; a tap adds nothing; 375 px shows chips and modes).

## Log

- 2026-12-22T15:11:59.876Z claude-sitetools: taken
- 2026-12-22T15:14:00.421Z claude-sitetools: status: done
- 2026-12-22T15:14:00.421Z claude-sitetools: Implemented, uncommitted: src/geom/freehand.ts, src/app/tool-site.ts, tool-base.ts, main.ts, style.css, test/freehand.test.ts, test/browser/site-freehand.ts, tools/browser-suites.ts, package.json, test/browser/garden.ts, docs/site-tools.md
