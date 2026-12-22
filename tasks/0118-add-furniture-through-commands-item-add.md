---
id: 118
title: "Add furniture through commands: item.add and item.set, and the Furniture tab on the command layer"
status: done
labels:
  - agent-ready
  - format
  - p1
created: 2026-12-22T07:07:36.349Z
by: claude
taken_by: claude-items
taken_at: 2026-12-22T07:08:46.035Z
---

From the house rebuild (G02, part of G06). Only item.copy exists, so a house can't be furnished from scratch through commands, and the Furniture catalogue writes items outside the shared command layer. Add item.add (catalogue type or lib: model, position, rotation, elevation, size, colour, HA binding) and item.set, and move the catalogue onto them. See ~/Projects/home/tools/floorplan/studio/rebuild/GAPS.md G02.

## Log

- 2026-12-22T07:08:46.035Z claude-items: taken
- 2026-12-22T07:14:59.812Z claude-items: status: done
- 2026-12-22T07:14:59.812Z claude-items: item.add/item.set in src/core/ops/item.ts + commands.ts; Furniture tab (catalogue.ts insertFurniture) and Properties item edits (panel.ts viaItemSet) go through them; tests test/item-ops.test.ts, test/browser/items.ts, suite row in tools/browser-suites.ts; note docs/handoffs/118.md. checkpoint --dry refused: index has staged changes.
