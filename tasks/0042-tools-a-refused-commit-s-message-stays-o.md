---
id: 42
title: "Tools: a refused commit's message stays on screen during the next valid drag, and the tool's measure labels overlap"
status: done
labels:
  - agent-ready
  - editor
created: 2026-12-21T07:20:49.745Z
by: claude
taken_by: codex
taken_at: 2026-12-21T07:33:28.578Z
---

Seen in tools-wall-move.png: the bottom toast from a refused wall move ('this would strand an opening…') is still shown while a valid move is previewed, and the 'moved 1.00 m' tag overlaps another label ('cen…'). A refused commit also shows its message twice (ed.edit toast + pointer note): show it once. Lay tool labels out so they don't overlap.

## Log

- 2026-12-21T07:21:09.429Z claude-tools2: taken
- 2026-12-21T07:33:28.578Z codex: taken
- 2026-12-21T07:43:18.594Z codex: status: done
- 2026-12-21T07:43:18.594Z codex: tool-overlay.ts and tool-base.ts now clear rejection messages and separate labels. Verified test:tools and visually checked tools-wall-move.png. Move now supports group, rotation, lift and clearance workflows.
