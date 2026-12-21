---
id: 44
title: "Menu rework leftovers: segmented tool options, open-task count badge, 'More' on small phones, current draft in the drafts list"
status: done
labels:
  - agent-ready
  - editor
created: 2026-12-21T07:24:34.049Z
by: claude
taken_by: codex
taken_at: 2026-12-21T07:33:28.662Z
---

From docs/handoffs/ui-build.md: the context bar still shows tools.ts's checkboxes/selects (should be segmented controls via tool-ui.ts); the Tasks button has no open-count badge; on the smallest phones Paint and Measure should go under More; the File menu's draft list includes the open house's own draft.

## Log

- 2026-12-21T07:25:04.815Z claude-inspect: taken
- 2026-12-21T07:33:28.662Z codex: taken
- 2026-12-21T07:38:41.609Z codex: status: done
- 2026-12-21T07:38:41.609Z codex: Segmented tool options, badge, mobile More and active draft filtering in main.ts, segment-options.ts, index.html, files.ts and tasks-panel.ts. Browser tests passed.
