---
id: 14
title: "home-studio: a stable export of materials and furniture for ha-house3d"
status: done
labels:
  - agent-ready
  - integration
created: 2026-12-20T21:55:52.210Z
by: claude
taken_by: claude-tasks
taken_at: 2026-12-20T22:03:40.215Z
---

ha-house3d's scripts/studio_library.py imports internal TS files. Add 'home-studio library --json' (material id -> name, furniture type -> main role and paint) and switch the script to it.

## Log

- 2026-12-20T22:03:40.215Z claude-tasks: taken
- 2026-12-20T22:04:00.480Z claude-tasks: status: done
- 2026-12-20T22:04:00.480Z claude-tasks: src/cli/library.ts + 'library' dispatch in src/cli/main.ts; test/cli-library.test.ts; ha-house3d scripts/studio_library.py now calls 'library --json' (--check ok, 68 unittests ok)
