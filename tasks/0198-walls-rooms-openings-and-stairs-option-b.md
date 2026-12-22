---
id: 198
title: Walls, Rooms, Openings and Stairs option bars in the same pattern
status: open
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.929Z
by: claude-sitetools
---

Part of #92 (docs/site-tools.md), after the shared option-bar builder. Walls: type chips (Inner, Outer, Solid block per #87), thickness preset chips with a custom field, draw modes Chain / Rectangle. Rooms: modes Enclosure / Rectangle / Points. Openings: kind chips (Door, Window, Opening) and size presets. Stairs: kind chips (straight, L, U). Accept: browser tests pick each chip and draw one item per mode; menu-consistency.ts passes; 375 px screenshots show every option (no clipping past the bar's right edge).

## Log

