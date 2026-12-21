---
id: 74
title: Associate inspector labels with their editable controls
status: done
labels:
  - editor
  - agent-ready
  - idea
  - p2
created: 2026-12-21T14:41:50.975Z
by: Astra
taken_by: codex
taken_at: 2026-12-21T14:58:21.655Z
---

P2 · Chrome on /?example=small-villa&view=plan. Inspect ground floor id, name, z and height in Chrome. Inputs lack IDs and accessible labels. panel.ts field creates a sibling label without htmlFor. Verify clicking each label focuses its field and Playwright resolves each by accessible name. Give multi-value fields distinct axis or index names.

## Log

- 2026-12-21T14:58:21.656Z codex: taken
- 2026-12-21T15:02:42.321Z codex: status: done
- 2026-12-21T15:02:42.321Z codex: panel.ts associates visible labels and provides distinct axis and index names. Chrome checked click focus and accessible names.
