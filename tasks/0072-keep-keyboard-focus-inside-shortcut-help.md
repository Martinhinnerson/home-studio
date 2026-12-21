---
id: 72
title: Keep keyboard focus inside shortcut help and provide a close button
status: done
labels:
  - editor
  - agent-ready
  - bug
  - p1
created: 2026-12-21T14:41:50.807Z
by: Astra
taken_by: codex
taken_at: 2026-12-21T14:58:21.587Z
---

P1 · Chrome on /?example=small-villa&view=plan. Click Keyboard shortcuts then Tab. Chrome focuses Select behind the aria-modal sheet. shortcuts.ts renders only close instructions. Verify Tab and Shift+Tab remain inside help, a visible close control works at 375px width, and Escape or close restores the opener.

## Log

- 2026-12-21T14:58:21.587Z codex: taken
- 2026-12-21T15:02:42.252Z codex: status: done
- 2026-12-21T15:02:42.252Z codex: shortcuts.ts keeps focus on visible Close. Verified both Tab directions, Escape and focus return at 375px.
