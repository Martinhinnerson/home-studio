---
id: 69
title: Include focused inspector edits in keyboard saves
status: open
labels:
  - editor
  - agent-ready
  - bug
  - p0
created: 2026-12-21T14:41:50.532Z
by: Astra
---

P0 · Chrome on /?example=small-villa&view=plan. Rename Ground floor to RenameTest without blurring. Press Ctrl+S with a stub showSaveFilePicker. Chrome reported Saved stub.yaml while the written string lacked RenameTest and ed.dirty was false. main.ts handles Save before its typing guard and panel.ts relies on change. Verify Ctrl/Cmd+S and Save As include valid pending input once, Undo restores the original and invalid input blocks a misleading success.

## Log

