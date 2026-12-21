---
id: 76
title: Show room perimeter and area together for flooring estimates
status: done
labels:
  - editor
  - idea
  - agent-ready
  - p2
created: 2026-12-21T14:42:44.303Z
by: Astra
taken_by: codex
taken_at: 2026-12-21T14:58:21.724Z
---

P2 · The small-villa room list shows m² only (room-list.ts). Add measured boundary length in metres to selected room properties beside area. Report geometric perimeter including door spans, clearly distinguished from quantities of installed trim. Verify a 3 × 4 m room shows 14 m and 12 m². Two overlapping 2 × 2 m rectangles offset 1 m horizontally must show 10 m and 6 m² without counting internal seams. Test reversed polygon winding, an invalid outline and immediate updates after reshape and Undo.

## Log

- 2026-12-21T14:58:21.724Z codex: taken
- 2026-12-21T15:02:42.355Z codex: status: done
- 2026-12-21T15:02:42.355Z codex: room-geometry.ts measures polygon and rectangle union boundaries. Verified perimeter, area, invalid shapes, live reshape and Undo.
