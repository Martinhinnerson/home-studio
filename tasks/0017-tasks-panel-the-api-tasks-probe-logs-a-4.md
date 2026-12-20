---
id: 17
title: "Tasks panel: the /api/tasks probe logs a 404 outside dev mode"
status: done
labels:
  - agent-ready
  - tasks
  - cleanup
created: 2026-12-20T21:56:08.046Z
by: claude
taken_by: claude-tasks
taken_at: 2026-12-20T22:02:20.595Z
---

test/browser/editor.ts has to exempt it. Make the probe quiet (e.g. a dev flag in the page) so failed loads can stay strict.

## Log

- 2026-12-20T22:02:20.595Z claude-tasks: taken
- 2026-12-20T22:02:54.100Z claude-tasks: Panel now probes GET /api/features ({tasks: dev}, always 200); removed /api/tasks exemption in test/browser/editor.ts. Files: server.ts, tasks-panel.ts. editor+tasks browser tests pass.
- 2026-12-20T22:02:54.147Z claude-tasks: status: done
- 2026-12-20T22:02:54.147Z claude-tasks: src/app/server.ts (/api/features), src/app/tasks-panel.ts, test/browser/editor.ts exemption removed; typecheck, bun test, browser editor+tasks pass
