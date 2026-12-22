---
id: 201
title: Balcony railing style and material (bars, panel, glass) instead of always glass
status: taken
labels:
  - agent-ready
  - editor
  - house
created: 2026-12-22T17:51:42.194Z
by: claude
taken_by: claude-balrail
taken_at: 2026-12-22T17:52:12.795Z
---

From #61: the owner's upper balcony railing is metal. src/geom/balcony.ts always builds a glass pane on steel. Give balcony.railing the same object form as deck railings (style picket|board|panel|glass|bars, height, material; true stays the glass default, so old files keep their look), reusing the deck railing geometry where possible. Add the fields to balcony.add/set and the Properties panel. Accept: unit test per style; one undo step; build of an old file is byte-identical; docs updated.

## Log

- 2026-12-22T17:52:12.795Z claude-balrail: taken
