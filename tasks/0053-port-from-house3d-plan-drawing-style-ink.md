---
id: 53
title: "Port from house3d: plan drawing style (ink, paper, dashed door swing, labels)"
status: open
labels:
  - agent-ready
  - port
created: 2026-12-21T12:16:31.493Z
by: claude-audit
---

house-3d-plan.js:33-34 INK 0x30353d PAPER 0xf1efe9, _build 368-412 (dashed swing arc, 14 segs every other drawn, windows as thin lines), CSS l.24-30 room label 600 12px + area 11px with white halo, tiny class. HS plan-walls.ts:15,50,77 and style.css:113 use another palette and a solid swing. SVG only, no edit logic.

## Log

