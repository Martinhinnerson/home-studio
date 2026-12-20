# Task list worker
- Scope: local task list. New: src/tasks/store.ts, src/app/{tasks-api.ts,tasks-panel.ts,tasks.css}, src/cli/task.ts, tasks/README.md,
  test/tasks-{store,api,cli}.test.ts, test/browser/tasks.ts. Small edits: server.ts (routes, optional tasksDir arg), index.html
  (button, script, css link), cli/main.ts (`task`), package.json (`task` script), AGENTS.md, .gitignore.
- Format: tasks/NNNN-slug.md. Ids claimed by exclusive create in tasks/.ids/; every change holds tasks/.locks/<id> (stale after 10 s);
  writes are temp file + rename. take = compare-and-set (exit 3 if taken, --force overrides); needs-owner refused (exit 5).
- API (dev only, same-origin localhost, JSON): GET /api/tasks?status=&label=, GET/PATCH /api/tasks/:id (status, labels, note, by),
  POST /api/tasks (title, body, labels, context, screenshot PNG data URL <= 8 MB), GET /api/tasks/files/<id>-<n>.png.
- Panel hides its button unless GET /api/tasks answers, so production builds show nothing. Context: URL params plus
  window.studio ed.floorId / ed.selection / vp.camera; no main.ts hook needed.
- Screenshot: vp renderer canvas (preserveDrawingBuffer is on), plus the SVG plan drawing in plan view; max 1600 px wide.
- Verified: bun test test/tasks-*.test.ts, bun test/browser/tasks.ts (floor and plan PNGs non-blank).
- Not done: no UI for editing labels of an existing task (API supports it); no attachment upload other than the screenshot.
- Concern: typecheck error in test/browser/editor.ts (touch event type), not mine.
