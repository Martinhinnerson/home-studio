---
id: 201
title: Balcony railing style and material (bars, panel, glass) instead of always glass
status: done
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
- 2026-12-22T17:54:17.506Z claude-balrail: status: done
- 2026-12-22T17:54:17.506Z claude-balrail: balcony.railing now true|false|{style,height,material}; bars style added to deck+balcony fences; files: src/geom/balcony.ts, src/geom/site-features.ts, src/core/{spec,normalize,site-features}.ts, src/core/ops/balcony.ts, schema/house.schema.json, src/app/panel-site.ts, docs/format.md, test/roofwin.test.ts. No balcony Properties panel exists; not added.
