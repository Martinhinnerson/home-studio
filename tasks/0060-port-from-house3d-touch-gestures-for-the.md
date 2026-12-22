---
id: 60
title: "Port from house3d: touch gestures for the edit tools"
status: done
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.710Z
by: claude-audit
taken_by: codex
taken_at: 2026-12-22T06:55:44.150Z
---

house-3d-gizmo.js:420-545 (two-finger turn, _twoAngle), house-3d-walls.js:860 (_oneFinger: one-finger pan while drawing), house-3d-edit.js long-press eyedropper. HS gesture.ts has a touch flag but tool-move has no two-finger turn. Adapting: onEnd must write through HouseDocument.

## Log

- 2026-12-22T06:55:44.150Z codex: taken
- 2026-12-22T06:59:15.627Z codex: status: done
- 2026-12-22T06:59:15.627Z codex: Touch turns a stationary preselected item, pans while drawing and samples Paint on hold. CDP Chrome at 1280 and 375 covered both lift orders, third contact, pinch, cancellation and Undo.
