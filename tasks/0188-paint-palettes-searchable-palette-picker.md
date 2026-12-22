---
id: 188
title: "Paint palettes: searchable palette picker in the Paint tool"
status: done
labels:
  - agent-ready
  - paint
created: 2026-12-22T15:05:05.064Z
by: claude-palettes
taken_by: claude-palpick
taken_at: 2026-12-22T15:09:41.604Z
---

Depends on the format, paint: field and /api/palettes tasks. See docs/paint-palettes.md §3 'UI'. In src/app/tool-paint.ts add a 'Paint colours' block: search field (name, code, NCS, accent-folded), swatch grid with name+code (+LRV), a 'This house' row of materials with paint:. Choosing one reuses the house material with the same vendor+code or creates one via material.add in the same undo step, then arms the tool with its id. With no palettes, show how to import one. Browser test with the example fixture.

## Log

- 2026-12-22T15:09:41.604Z claude-palpick: taken
- 2026-12-22T15:10:58.121Z claude-palpick: status: done
- 2026-12-22T15:10:58.121Z claude-palpick: Palette picker: src/app/palette-picker.ts (reusable), wired in tool-paint.ts, styles appended to style.css, browser test test/browser/palette-picker.ts + suite row + package script. Not committed.
