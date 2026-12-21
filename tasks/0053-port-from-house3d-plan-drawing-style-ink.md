---
id: 53
title: "Port from house3d: plan drawing style (ink, paper, dashed door swing, labels)"
status: done
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.493Z
by: claude-audit
taken_by: codex
taken_at: 2026-12-21T13:45:58.299Z
---

house-3d-plan.js:33-34 INK 0x30353d PAPER 0xf1efe9, _build 368-412 (dashed swing arc, 14 segs every other drawn, windows as thin lines), CSS l.24-30 room label 600 12px + area 11px with white halo, tiny class. HS plan-walls.ts:15,50,77 and style.css:113 use another palette and a solid swing. SVG only, no edit logic.

## Log

- 2026-12-21T12:28:55.842Z claude-plan2: taken
- 2026-12-21T13:45:58.299Z codex: taken
- 2026-12-21T14:11:38.771Z codex: status: done
- 2026-12-21T14:11:38.771Z codex: Shared plan-style.ts and wall, item and label rendering for browser and CLI. Verified in Chrome and unit tests.
