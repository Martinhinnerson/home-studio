---
id: 182
title: Cap furniture where the floor view cuts it
status: done
labels:
  - editor
  - agent-ready
  - p4
created: 2026-12-22T14:35:08.119Z
by: claude
taken_by: claude-furncap
taken_at: 2026-12-22T14:51:50.767Z
---

From #138: furniture above the cut height is clipped with a plane, so a tall wardrobe shows a hollow inside. Draw a cap (stencil cap or a flat lid in the item's colour) at the cut, as walls show a solid top.

## Log

- 2026-12-22T14:51:50.767Z claude-furncap: taken
- 2026-12-22T14:54:34.454Z claude-furncap: status: done
- 2026-12-22T14:54:34.454Z claude-furncap: Flat lid per cut item (src/app/viewport.ts liftLid, called from cutItems); test/browser/items.ts checks cap in floor view, none in Whole walls/Site. Not committed (told not to).
