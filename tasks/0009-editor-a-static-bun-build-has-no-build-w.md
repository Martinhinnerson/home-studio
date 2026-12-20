---
id: 9
title: "Editor: a static bun build has no build-worker.js, so it builds on the page"
status: done
labels:
  - agent-ready
  - editor
created: 2026-12-20T21:55:52.072Z
by: claude
taken_by: claude-tasks
taken_at: 2026-12-20T22:04:00.522Z
---

Bundle src/app/build-worker.ts alongside the app in a static build so the worker is used.

## Log

- 2026-12-20T22:04:00.522Z claude-tasks: taken
- 2026-12-20T22:04:57.591Z claude-tasks: status: done
- 2026-12-20T22:04:57.591Z claude-tasks: package.json build:app + test:static; test/browser/static.ts verifies build-worker.js starts from out/app; no page change needed (relative URL)
