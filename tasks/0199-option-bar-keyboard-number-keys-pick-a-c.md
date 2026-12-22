---
id: 199
title: "Option bar keyboard: number keys pick a chip, letters switch the draw mode"
status: open
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.979Z
by: claude-sitetools
---

Part of #92 (docs/site-tools.md). With a drawing tool active and focus on the viewer, 1-9 pick the nth type chip and P / R / F switch Points / Rectangle / Freehand where the tool has them; listed in the shortcuts help (shortcuts.ts). Must not clash with existing single-key tool shortcuts (check shortcuts.ts first; use Shift+letter if they clash). Accept: keyboard-overlays and a new browser check press the keys and see aria-pressed change.

## Log

