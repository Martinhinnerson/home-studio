---
id: 190
title: "Paint palettes: palette drift check and swatch-vs-render note"
status: done
labels:
  - agent-ready
  - paint
created: 2026-12-22T15:05:05.131Z
by: claude-palettes
taken_by: claude-paldrift
taken_at: 2026-12-22T15:13:42.775Z
---

Depends on the picker task. When a loaded palette's hex for a house material's paint.code differs from its color, offer 'Update to palette colour' (material.set, one undo step); never change it silently. In the picker, a one-line note that swatches are the maker's sRGB screen values and the 3D view adds light and ACES tone mapping; a physical sample is the reference. See docs/paint-palettes.md §2.

## Log

- 2026-12-22T15:13:42.775Z claude-paldrift: taken
- 2026-12-22T15:15:44.934Z claude-paldrift: status: done
- 2026-12-22T15:15:44.934Z claude-paldrift: Drift check: paletteDrift in src/core/palette.ts; CLI 'palette drift <house> [--fix]'; picker notice with Update colour (one undo). Tests: test/palette-drift.test.ts, test/browser/palette-picker.ts. Not committed.
