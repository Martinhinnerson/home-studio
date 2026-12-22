---
id: 187
title: "Paint palettes: dev server GET /api/palettes"
status: open
labels:
  - agent-ready
  - paint
created: 2026-12-22T15:05:05.028Z
by: claude-palettes
---

Depends on the palette format task. Serve the merged palettes from ~/.config/home-studio/palettes/*.json (same pattern as /api/ha/settings in src/app/ha-api.ts), bad files reported, not fatal. Editor side: a small loader that caches it. Test with an env-overridden config folder and the example fixture.

## Log

