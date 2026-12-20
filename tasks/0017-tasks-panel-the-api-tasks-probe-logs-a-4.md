---
id: 17
title: "Tasks panel: the /api/tasks probe logs a 404 outside dev mode"
status: open
labels:
  - agent-ready
  - tasks
  - cleanup
created: 2026-12-20T21:56:08.046Z
by: claude
---

test/browser/editor.ts has to exempt it. Make the probe quiet (e.g. a dev flag in the page) so failed loads can stay strict.

## Log

