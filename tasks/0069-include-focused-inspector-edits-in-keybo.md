---
id: 69
title: Include focused inspector edits in keyboard saves
status: done
labels:
  - editor
  - agent-ready
  - bug
  - p0
created: 2026-12-21T14:41:50.532Z
by: Astra
taken_by: codex
taken_at: 2026-12-21T14:58:21.482Z
---

P0 · Chrome on /?example=small-villa&view=plan. Rename Ground floor to RenameTest without blurring. Press Ctrl+S with a stub showSaveFilePicker. Chrome reported Saved stub.yaml while the written string lacked RenameTest and ed.dirty was false. main.ts handles Save before its typing guard and panel.ts relies on change. Verify Ctrl/Cmd+S and Save As include valid pending input once, Undo restores the original and invalid input blocks a misleading success.

## Log

- 2026-12-21T14:58:21.482Z codex: taken
- 2026-12-21T15:02:42.147Z codex: status: done
- 2026-12-21T15:02:42.147Z codex: main.ts and panel.ts commit focused changes before save. Chrome stub checked saved YAML, undo and rejection of invalid input.
