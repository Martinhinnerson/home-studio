---
id: 199
title: "Option bar keyboard: number keys pick a chip, letters switch the draw mode"
status: done
labels:
  - agent-ready
  - editor
  - site-tools
created: 2026-12-22T15:11:57.979Z
by: claude-sitetools
taken_by: claude-barkeys
taken_at: 2026-12-22T15:24:58.804Z
---

Part of #92 (docs/site-tools.md). With a drawing tool active and focus on the viewer, 1-9 pick the nth type chip and P / R / F switch Points / Rectangle / Freehand where the tool has them; listed in the shortcuts help (shortcuts.ts). Must not clash with existing single-key tool shortcuts (check shortcuts.ts first; use Shift+letter if they clash). Accept: keyboard-overlays and a new browser check press the keys and see aria-pressed change.

## Log

- 2026-12-22T15:24:58.804Z claude-barkeys: taken
- 2026-12-22T15:29:28.091Z claude-barkeys: status: done
- 2026-12-22T15:29:28.091Z claude-barkeys: Number keys and letters on the option bar (option-bar.ts, hook in shortcuts.ts, one call in main.ts, tool-site.ts MODE_KEY). Digits: nth chip of the first chip group; 1-3 need Shift (views), 4-9 plain. Draw modes: Points J, Rectangle Y, Freehand Z (P, R, F taken incl. Shift). Help rows added. Tests: typecheck clean; unit 1980 pass; keyboard-overlays (new aria-pressed check) and site-freehand pass. Files: src/app/option-bar.ts, src/app/shortcuts.ts, src/app/main.ts, src/app/tool-site.ts, test/browser/keyboard-overlays.ts, docs/handoffs/199.md. Not committed.
