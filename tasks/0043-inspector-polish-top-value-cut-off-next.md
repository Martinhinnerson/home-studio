---
id: 43
title: "Inspector polish: 'Top' value cut off ('next floc'), finish swatches show black for named materials"
status: done
labels:
  - agent-ready
  - editor
created: 2026-12-21T07:24:34.017Z
by: claude
taken_by: codex
taken_at: 2026-12-21T07:33:28.617Z
---

Seen in the wall inspector after the menu rework: the Top field shows 'next floc' (too narrow for 'next floor'); the Inside and Facade finish swatches are black for 'wall' and 'house facade' instead of the materials' colours.

## Log

- 2026-12-21T07:25:04.770Z claude-inspect: taken
- 2026-12-21T07:33:28.617Z codex: taken
- 2026-12-21T07:38:41.574Z codex: status: done
- 2026-12-21T07:38:41.574Z codex: Panel width and named material swatches corrected in panel.ts and style.css. Inspector tests passed.
