---
id: 94
title: Schema $id names a different GitHub owner than manifest.json
status: done
labels:
  - agent-ready
  - cleanup
created: 2026-12-21T17:13:50.655Z
by: claude
taken_by: codex
taken_at: 2026-12-22T07:01:56.648Z
---

From #84: schema/house.schema.json $id uses house3d/ha-house3d while ha-house3d's manifest.json uses another owner. Make them agree (both repos).

## Log

- 2026-12-22T07:01:56.648Z codex: taken
- 2026-12-22T07:02:57.023Z codex: status: done
- 2026-12-22T07:02:57.023Z codex: Sibling integration commit 768ba37 aligns the schema identifier with its manifest. Home Studio already uses a local identifier. Draft 2020-12 schema check and both public examples passed.
