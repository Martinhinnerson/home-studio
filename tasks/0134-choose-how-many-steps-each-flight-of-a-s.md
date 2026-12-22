---
id: 134
title: Choose how many steps each flight of a stair gets
status: done
labels:
  - agent-ready
  - format
  - p3
created: 2026-12-22T07:23:32.717Z
by: claude
taken_by: claude-flights
taken_at: 2026-12-22T14:34:07.546Z
---

From #120: flights share steps with rounding (7 + 7), the owner's basement stair is 6 + 7. Add flights: [6, 7] to stair.add/set and the Stair tool's Properties.

## Log

- 2026-12-22T14:34:07.546Z claude-flights: taken
- 2026-12-22T14:37:09.154Z claude-flights: status: done
- 2026-12-22T14:37:09.154Z claude-flights: flights: [6,7] per-flight steps. Files: src/geom/stair-layout.ts, src/core/{spec,normalize}.ts, src/core/ops/stair.ts, src/app/tool-stair.ts, schema/house.schema.json, docs/format.md, test/stair-flights.test.ts. Not committed.
