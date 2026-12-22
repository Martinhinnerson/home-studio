---
id: 198
title: Walls, Rooms, Openings and Stairs option bars in the same pattern
status: done
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.929Z
by: claude-sitetools
taken_by: claude-toolbars
taken_at: 2026-12-22T15:24:58.902Z
---

Part of #92 (docs/site-tools.md), after the shared option-bar builder. Walls: type chips (Inner, Outer, Solid block per #87), thickness preset chips with a custom field, draw modes Chain / Rectangle. Rooms: modes Enclosure / Rectangle / Points. Openings: kind chips (Door, Window, Opening) and size presets. Stairs: kind chips (straight, L, U). Accept: browser tests pick each chip and draw one item per mode; menu-consistency.ts passes; 375 px screenshots show every option (no clipping past the bar's right edge).

## Log

- 2026-12-22T15:24:58.902Z claude-toolbars: taken
- 2026-12-22T15:32:52.004Z claude-toolbars: status: done
- 2026-12-22T15:32:52.004Z claude-toolbars: Walls/Rooms/Openings/Stairs bars on the shared builder: src/app/tool-walls.ts, tool-rooms.ts, tool-openings.ts, tool-stair.ts (segment-options.ts removed, main.ts call removed); new browser suite test/browser/tool-chips.ts (+ row in tools/browser-suites.ts); tests updated: editor.ts, tools.ts. Not committed.
