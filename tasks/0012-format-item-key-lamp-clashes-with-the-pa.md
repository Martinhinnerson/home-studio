---
id: 12
title: "Format: item key 'lamp' clashes with the paint role 'lamp'"
status: done
labels:
  - agent-ready
  - bug
  - format
created: 2026-12-20T21:55:52.154Z
by: claude
taken_by: claude-tasks2
taken_at: 2026-12-21T02:13:45.996Z
---

On a kit model, lamp: light.x would paint instead of linking the light. Rename one or disambiguate, with a migration note.

## Log

- 2026-12-21T02:13:45.996Z claude-tasks2: taken
- 2026-12-21T02:18:07.235Z claude-tasks2: Fix: src/geom/furniture.ts lampLink(v): a string matching /^light\.[A-Za-z0-9_]+$/ is a link (extras.entity_id), anything else is paint of the 'lamp' role; a link is no longer painted, and it links on kit models too (before: only with keep_materials). debake.ts needs no change (it writes 'lamp: light.x' on imports, the same link form; its own spec key 'lamp:' is a separate namespace). Uses in houses: examples have none ('lamps:' lists and model names only); studio house.yaml has 'lamp: light.*' on imports, still links, never written. Test: test/furniture.test.ts. DOC TEXT for format.md (items): 'lamp: light.x links the item to that light (tap = toggle, glow follows). Any other lamp: value is paint for the model's lamp-role parts (a material name or colour, e.g. lamp: porcelain). The two are told apart by the light. prefix. Migration: none; a value starting with light. was never a valid material.'
- 2026-12-21T02:18:07.281Z claude-tasks2: status: done
- 2026-12-21T02:18:07.281Z claude-tasks2: src/geom/furniture.ts, test/furniture.test.ts
