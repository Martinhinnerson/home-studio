---
id: 65
title: "Door and window polish: preset buttons wrap over several lines; the slide's labels sit on top of the plan's own selection dimensions"
status: done
labels:
  - agent-ready
  - editor
created: 2026-12-21T12:28:23.183Z
by: claude
taken_by: codex
taken_at: 2026-12-21T13:45:58.490Z
---

From #49: tool-opening-presets.ts buttons wrap in the panel; while sliding an opening in plan, its labels overlap the selection dimensions of the old position (hide those while dragging).

## Log

- 2026-12-21T12:28:55.956Z claude-polish: taken
- 2026-12-21T13:45:58.490Z codex: taken
- 2026-12-21T14:11:38.909Z codex: status: done
- 2026-12-21T14:11:38.909Z codex: style.css and tool-opening-drag.ts keep presets legible and avoid stale dimensions. Chrome opening tests passed.
