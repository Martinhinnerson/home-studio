---
id: 70
title: Restore the floor height field after an invalid edit
status: open
labels:
  - editor
  - agent-ready
  - bug
  - p1
created: 2026-12-21T14:41:50.620Z
by: Astra
---

P1 · Chrome on /?example=small-villa&view=plan. Clear the ground floor height and Tab away. Chrome leaves an empty field while the document retains 2.5 and stays clean. panel.ts standalone num silently ignores non-finite input. Verify the field restores 2.5 with feedback, history stays unchanged and a subsequent valid edit works.

## Log

