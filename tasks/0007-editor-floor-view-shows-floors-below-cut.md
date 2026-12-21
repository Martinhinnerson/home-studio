---
id: 7
title: "Editor: floor view shows floors below cut instead of only their shell"
status: done
labels:
  - agent-ready
  - bug
  - editor
created: 2026-12-20T21:55:52.016Z
by: claude
taken_by: claude
taken_at: 2026-12-20T22:08:44.076Z
---

The HA card shows only the shell of lower floors (or the floor below whole). Match the card's behaviour in viewport.ts.

## Log

- 2026-12-20T22:08:44.076Z claude: taken
- 2026-12-21T02:17:18.922Z claude: status: done
- 2026-12-21T02:17:18.922Z claude: viewport.ts updateVisibility: floors below the one looked at now stand with whole walls (upper parts shown, ceilings hidden), as on the HA card; the floor looked at stays cut. Browser check lowerFloors() in test/browser/editor.ts. Uncommitted; lead commits.
