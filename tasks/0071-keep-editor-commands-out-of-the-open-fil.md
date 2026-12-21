---
id: 71
title: Keep editor commands out of the open File menu
status: done
labels:
  - editor
  - agent-ready
  - bug
  - p1
created: 2026-12-21T14:41:50.724Z
by: Astra
taken_by: codex
taken_at: 2026-12-21T14:58:21.551Z
---

P1 · Chrome on /?example=small-villa&view=plan. Open File and press PageUp. Chrome switches to Upper floor with File still open. main.ts intercepts only Escape and vertical arrows there. Verify PageUp and destructive shortcuts cannot change the background while navigating the menu. Preserve arrow navigation, Enter activation and Escape focus return.

## Log

- 2026-12-21T14:58:21.551Z codex: taken
- 2026-12-21T15:02:42.218Z codex: status: done
- 2026-12-21T15:02:42.218Z codex: main.ts isolates File keyboard actions. Verified arrows, Enter, Escape, Tab and suppression of editor commands.
