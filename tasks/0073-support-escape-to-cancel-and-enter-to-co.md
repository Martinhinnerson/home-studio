---
id: 73
title: Support Escape to cancel and Enter to commit inspector text
status: done
labels:
  - editor
  - agent-ready
  - idea
  - p2
created: 2026-12-21T14:41:50.891Z
by: Astra
taken_by: codex
taken_at: 2026-12-21T14:58:21.621Z
---

P2 · Chrome on /?example=small-villa&view=plan. Type RenameTest into the floor name and press Escape then Tab. Chrome commits the rename. panel.ts generic text fields only handle change. Match the numeric inspector keyboard behavior. Verify Escape then Tab preserves name and history, Enter commits one undoable edit and multiline fields retain line breaks.

## Log

- 2026-12-21T14:58:21.621Z codex: taken
- 2026-12-21T15:02:42.287Z codex: status: done
- 2026-12-21T15:02:42.287Z codex: panel.ts handles Enter and Escape on single-line edits. Chrome checked one Undo, cancellation and multiline notes.
