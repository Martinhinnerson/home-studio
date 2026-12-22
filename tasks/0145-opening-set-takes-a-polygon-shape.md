---
id: 145
title: opening.set takes a polygon shape
status: done
labels:
  - agent-ready
  - editor
  - p3
created: 2026-12-22T08:39:50.109Z
by: claude
taken_by: claude-polywin
taken_at: 2026-12-22T08:40:38.579Z
---

From the inside rebuild: shape: hex is pointier than the owner's hexagonal window, which has short vertical sides. The format already supports shape: polygon with points; let opening.add/set take it, so a window can follow its real outline.

## Log

- 2026-12-22T08:40:38.579Z claude-polywin: taken
- 2026-12-22T08:43:16.963Z claude-polywin: status: done
- 2026-12-22T08:43:16.963Z claude-polywin: opening.add/opening.set take shape polygon with points ([along, height] from the opening's offset and above the floor; at least three, numbers only, inside the width and sill-to-head box, not self-crossing). Points are written; width/sill/head are not written for a polygon. Other shape or null removes points; leaving a polygon keeps its box as width/sill/head. Doors refused. Files: src/core/edit-ops.ts, src/app/commands.ts (type, help rows, dispatch), docs/format.md (one line), test/app-commands-items.test.ts (new test, updated error regex). typecheck clean; bun test --parallel=4: 1723 pass, 0 fail. Nothing staged or committed.
