---
id: 60
title: "Port from house3d: touch gestures for the edit tools"
status: open
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.710Z
by: claude-audit
---

house-3d-gizmo.js:420-545 (two-finger turn, _twoAngle), house-3d-walls.js:860 (_oneFinger: one-finger pan while drawing), house-3d-edit.js long-press eyedropper. HS gesture.ts has a touch flag but tool-move has no two-finger turn. Adapting: onEnd must write through HouseDocument.

## Log

