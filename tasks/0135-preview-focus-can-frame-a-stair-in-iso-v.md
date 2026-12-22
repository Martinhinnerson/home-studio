---
id: 135
title: preview --focus can frame a stair in iso view
status: done
labels:
  - agent-ready
  - tooling
  - p3
created: 2026-12-22T07:23:32.746Z
by: claude
taken_by: claude-isofocus
taken_at: 2026-12-22T14:34:35.283Z
---

From #120: preview iso --focus only frames items; let it frame <floor>.stairs[k] (and other elements) as plan preview already does.

## Log

- 2026-12-22T12:01:36.378Z codex: taken
- 2026-12-22T12:02:20.279Z codex: Preview entry point is in the active terrain worktree. Defer stair focus until the shared preview files are released.
- 2026-12-22T12:02:26.629Z codex: status: open
- 2026-12-22T14:34:35.283Z claude-isofocus: taken
- 2026-12-22T14:40:27.601Z claude-isofocus: status: done
- 2026-12-22T14:40:27.601Z claude-isofocus: iso --focus now frames any plan focus: <floor>.stairs[k] (stair z..z+rise), walls, rooms and site items use focusBox3 (render-plan.ts) and new viewport.focusBox (fits the box corners at frame()'s angle); items keep focusItem. preview waits for the first framing before focusing. Files: src/cli/render-plan.ts, src/cli/preview.ts, src/app/viewport.ts, test/cli-preview-focus.test.ts (new, 3 tests). Typecheck clean; bun test --parallel=4: 1910 pass, 0 fail. PNG: /private/tmp/claude-501/s/845783778423/scratchpad/isofocus/stair0-v2.png (stair fills ~3/4 of the frame height; the floor slab renders faint in that shot, not investigated). Not committed.
