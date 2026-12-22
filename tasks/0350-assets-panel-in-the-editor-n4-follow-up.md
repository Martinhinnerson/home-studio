---
id: 350
title: Assets panel in the editor (N4 follow-up)
status: open
labels:
  - agent-ready
  - editor
  - projects
created: 2026-12-22T19:25:59.014Z
by: claude
---

From #307: the inventory and relink exist as pure code (src/io/asset-inventory.ts) and CLI (assets, relink). Add an editor panel: the inventory table (usage, missing, duplicates, size, triangles, texture memory, licence, library replacements) and a bulk relink with preview; apply as one undo step (applyRelink returns the new text; push the old text to History once); a cancelled relink changes nothing. Browser test on a fixture with a few synthetic assets.

## Log

