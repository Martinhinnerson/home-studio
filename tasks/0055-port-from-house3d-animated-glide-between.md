---
id: 55
title: "Port from house3d: animated glide between 3D and plan view"
status: done
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.556Z
by: claude-audit
taken_by: codex
taken_at: 2026-12-21T19:56:56.689Z
---

house-3d-gizmo.js:548-612 (setPlanView, _fly) and house-3d-plan.js:272-350 (enter/exit saves and restores camera and controls). HS viewport.ts setMode (l.240) switches instantly. Reads camera only; keep the viewport's saved views.

## Log

- 2026-12-21T19:56:56.689Z codex: taken
- 2026-12-22T06:41:18.294Z codex: status: done
- 2026-12-22T06:41:18.294Z codex: 3D/Plan glide preserves per-view cameras, supports pointer interruption and reduced motion. Chrome verified at 1280 and 375.
