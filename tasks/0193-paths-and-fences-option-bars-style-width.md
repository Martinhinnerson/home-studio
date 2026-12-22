---
id: 193
title: "Paths and Fences option bars: style, width and gate as chips"
status: open
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.659Z
by: claude-sitetools
---

Part of #92 (docs/site-tools.md). The type chips already exist for Paths & roads and Fences & hedges. Replace the remaining selects/checkbox in their bars: fence style chips (Picket, Board, Panel, Mesh, Glass), width presets as chips with a custom field (path 0.8/1.2/1.5 m, driveway 3 m, road 5 m), and Gate as a mode chip (Draw | Add gate) instead of a checkbox. Accept: browser test picks each by chip; garden.ts and site.ts still pass (keep the hidden native controls or update tests); 375 px screenshot shows all options without clipping.

## Log

