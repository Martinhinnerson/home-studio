---
id: 138
title: Tall furniture is not cut at the floor's view height
status: done
labels:
  - agent-ready
  - editor
  - p2
created: 2026-12-22T08:07:17.944Z
by: claude
taken_by: claude-furncut
taken_at: 2026-12-22T14:30:38.835Z
---

From #125: walls and stairs are cut at the floor's cut height in the floor view, furniture isn't, so a 2.4 m wardrobe or a tall kitchen unit stands as a full block over the cut. Cut (or clip) items above the cut height in the floor view like walls; show them whole in Outside and with Whole walls.

## Log

- 2026-12-22T14:30:38.835Z claude-furncut: taken
- 2026-12-22T14:34:45.640Z claude-furncut: status: done
- 2026-12-22T14:34:45.640Z claude-furncut: Furniture now clipped at the floor's cut height in the floor view: src/app/viewport.ts (own material copies for item meshes with a clipping plane, set in updateVisibility; off with Whole walls, outside, site, other floors). Test in test/browser/items.ts.
