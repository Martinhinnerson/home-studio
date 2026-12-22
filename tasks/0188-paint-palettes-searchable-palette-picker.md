---
id: 188
title: "Paint palettes: searchable palette picker in the Paint tool"
status: open
labels:
  - agent-ready
  - paint
created: 2026-12-22T15:05:05.064Z
by: claude-palettes
---

Depends on the format, paint: field and /api/palettes tasks. See docs/paint-palettes.md §3 'UI'. In src/app/tool-paint.ts add a 'Paint colours' block: search field (name, code, NCS, accent-folded), swatch grid with name+code (+LRV), a 'This house' row of materials with paint:. Choosing one reuses the house material with the same vendor+code or creates one via material.add in the same undo step, then arms the tool with its id. With no palettes, show how to import one. Browser test with the example fixture.

## Log

