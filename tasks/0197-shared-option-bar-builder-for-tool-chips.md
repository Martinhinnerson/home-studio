---
id: 197
title: Shared option-bar builder for tool chips, modes and fields
status: open
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.877Z
by: claude-sitetools
---

Part of #92 (docs/site-tools.md). Today each tool writes its own innerHTML for the context bar (tool-site.ts, tool-terrain.ts) and segment-options.ts turns three selects into segments. Add src/app/option-bar.ts: chips(group, options, current, pick), modes(...), field(...) that render accessible role=group buttons with aria-pressed, keep a hidden native control where tests or keyboard need it, and follow the 375 px rules. Move the site and terrain tools onto it. Accept: no visual change at 1280 and 375 px (screenshots compared), site, garden, terrain-tools browser suites pass, typecheck clean.

## Log

