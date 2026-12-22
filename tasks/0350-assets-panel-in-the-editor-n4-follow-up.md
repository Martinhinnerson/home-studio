---
id: 350
title: Assets panel in the editor (N4 follow-up)
status: done
labels:
  - agent-ready
  - editor
  - projects
created: 2026-12-22T19:25:59.014Z
by: claude
taken_by: claude-assetpanel
taken_at: 2026-12-22T19:26:23.098Z
---

From #307: the inventory and relink exist as pure code (src/io/asset-inventory.ts) and CLI (assets, relink). Add an editor panel: the inventory table (usage, missing, duplicates, size, triangles, texture memory, licence, library replacements) and a bulk relink with preview; apply as one undo step (applyRelink returns the new text; push the old text to History once); a cancelled relink changes nothing. Browser test on a fixture with a few synthetic assets.

## Log

- 2026-12-22T19:26:23.098Z claude-assetpanel: taken
- 2026-12-22T19:29:36.425Z claude-assetpanel: status: done
- 2026-12-22T19:29:36.425Z claude-assetpanel: File > Assets… dialog: src/app/assets-panel.ts (+ index.html menu item, main.ts hook, style.css); browser suite test/browser/assets-panel.ts registered in tools/browser-suites.ts and package.json. Relink applied via one ed.edit (one undo step) after applyRelink check; Cancel/error change nothing.
