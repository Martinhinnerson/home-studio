---
id: 55
title: "Port from house3d: animated glide between 3D and plan view"
status: open
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.556Z
by: claude-audit
---

house-3d-gizmo.js:548-612 (setPlanView, _fly) and house-3d-plan.js:272-350 (enter/exit saves and restores camera and controls). HS viewport.ts setMode (l.240) switches instantly. Reads camera only; keep the viewport's saved views.

## Log

