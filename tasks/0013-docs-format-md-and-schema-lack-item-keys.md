---
id: 13
title: "Docs: format.md and schema lack item keys role, upper, shell, ceiling, stretch, greens, lamp"
status: done
labels:
  - agent-ready
  - docs
  - format
created: 2026-12-20T21:55:52.182Z
by: claude
taken_by: claude-docs
taken_at: 2026-12-21T12:18:50.160Z
---

Also document that an own .glb model keeps its file's origin, and the 0.5 mm size snap.

## Log

- 2026-12-21T12:18:50.160Z claude-docs: taken
- 2026-12-21T12:23:51.032Z claude-docs: Docs: format.md items section documents role, upper, shell, ceiling, stretch, greens, lamp (+ own .glb origin and 0.5 mm size snap). schema/house.schema.json: the keys added to furniture, devices and site.outdoor items (upper also takes false, a kitchen's option). New test/schema-item-keys.test.ts. Code finding: a kitchen's upper (bool, wall cabinets) also reaches the viewer as the viewer's upper flag, so kitchen upper:true would hide the whole kitchen in the cut view; not changed. Also: the code's snap tolerance is 6e-4 m (0.6 mm), docs say 0.5 mm as the task asked.
- 2026-12-21T12:23:53.150Z claude-docs: status: done
- 2026-12-21T12:23:53.150Z claude-docs: Changed (uncommitted): docs/format.md (Furniture items table: role, upper, shell, ceiling, stretch, greens, lamp; paragraph on own .glb origin and the 0.5 mm size snap), schema/house.schema.json (these keys on furniture, devices and site.outdoor items; upper also takes false), test/schema-item-keys.test.ts (new, 4 tests). typecheck clean; bun test 1386 pass, 0 fail.
