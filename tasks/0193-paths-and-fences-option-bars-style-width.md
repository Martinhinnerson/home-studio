---
id: 193
title: "Paths and Fences option bars: style, width and gate as chips"
status: done
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.659Z
by: claude-sitetools
taken_by: claude-pathbar
taken_at: 2026-12-22T15:24:58.888Z
---

Part of #92 (docs/site-tools.md). The type chips already exist for Paths & roads and Fences & hedges. Replace the remaining selects/checkbox in their bars: fence style chips (Picket, Board, Panel, Mesh, Glass), width presets as chips with a custom field (path 0.8/1.2/1.5 m, driveway 3 m, road 5 m), and Gate as a mode chip (Draw | Add gate) instead of a checkbox. Accept: browser test picks each by chip; garden.ts and site.ts still pass (keep the hidden native controls or update tests); 375 px screenshot shows all options without clipping.

## Log

- 2026-12-22T15:24:58.888Z claude-pathbar: taken
- 2026-12-22T15:30:03.543Z claude-pathbar: status: done
- 2026-12-22T15:30:03.543Z claude-pathbar: Fence style chips (native #site-style kept), width presets chips + custom field, Gate as Draw|Add gate chips (#site-gate button). Files: src/app/tool-site.ts, style.css, test/browser/garden.ts, site.ts, site-freehand.ts. Not committed.
