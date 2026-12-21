---
id: 58
title: "Port from house3d: recent colours in the Paint tool"
status: open
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.644Z
by: claude-audit
---

house-3d-edit.js:1502-1560 (_openPaint, _recent, hex field validation). HS tool-paint.ts has 6 palettes and Alt-click pick but no recents list. Small UI, persists in localStorage.

## Log

