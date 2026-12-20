---
id: 11
title: "Tasks drawer: edit labels of an existing task"
status: done
labels:
  - agent-ready
  - tasks
created: 2026-12-20T21:55:52.127Z
by: claude
taken_by: claude-tasks
taken_at: 2026-12-20T22:02:54.191Z
---

The API supports it (PATCH labels); the drawer doesn't.

## Log

- 2026-12-20T22:02:54.191Z claude-tasks: taken
- 2026-12-20T22:03:06.708Z claude-tasks: status: done
- 2026-12-20T22:03:06.708Z claude-tasks: src/app/tasks-panel.ts: label chips in the detail view PATCH labels; test/browser/tasks.ts covers add/remove. typecheck + browser tasks pass
