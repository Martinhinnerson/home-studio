---
id: 58
title: "Port from house3d: recent colours in the Paint tool"
status: done
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.644Z
by: claude-audit
taken_by: codex
taken_at: 2026-12-21T13:45:58.385Z
---

house-3d-edit.js:1502-1560 (_openPaint, _recent, hex field validation). HS tool-paint.ts has 6 palettes and Alt-click pick but no recents list. Small UI, persists in localStorage.

## Log

- 2026-12-21T12:28:56.041Z claude-polish: taken
- 2026-12-21T13:45:58.385Z codex: taken
- 2026-12-21T14:11:38.840Z codex: status: done
- 2026-12-21T14:11:38.840Z codex: tool-paint.ts persists eight recent colours and validates hex. Chrome materials test passed.
