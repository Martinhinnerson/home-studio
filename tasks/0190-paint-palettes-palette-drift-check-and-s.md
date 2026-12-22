---
id: 190
title: "Paint palettes: palette drift check and swatch-vs-render note"
status: open
labels:
  - agent-ready
  - paint
created: 2026-12-22T15:05:05.131Z
by: claude-palettes
---

Depends on the picker task. When a loaded palette's hex for a house material's paint.code differs from its color, offer 'Update to palette colour' (material.set, one undo step); never change it silently. In the picker, a one-line note that swatches are the maker's sRGB screen values and the 3D view adds light and ACES tone mapping; a physical sample is the reference. See docs/paint-palettes.md §2.

## Log

