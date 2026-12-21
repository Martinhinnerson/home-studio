---
id: 78
title: Extract a reusable viewer from the House3D card
status: done
labels:
  - ha
  - agent-ready
  - p1
created: 2026-12-21T14:55:17.323Z
by: codex
taken_by: claude-extract
taken_at: 2026-12-21T17:19:41.770Z
---

After #77. Reuse the current renderer behind the viewer interface. Keep the existing dashboard card and preview as consumers with stable public configuration. Compare fixed-camera day, night, rain, lamps, doors and occupancy on both public examples. Verify repeated mounts release subscriptions and GPU resources. Coordinate sibling repository changes separately.

## Log

- 2026-12-21T17:19:41.770Z claude-extract: taken
- 2026-12-21T18:48:28.754Z claude-extract: status: done
- 2026-12-21T18:48:28.754Z claude-extract: Viewer extracted to src/viewer (core.ts = card's scene code moved verbatim behind HouseViewer v1; host extension point for the card's panels, docs/viewer-contract.md section 6). build:viewer, test:viewer, tools/viewer/vendor.ts; contract 1.1: action event, statusBadge. ha-house3d card is now a host of vendor/house-viewer.js (uncommitted there). 12/12 before/after shots within 7/255; 20 mounts release all GPU memory and subscriptions. See docs/handoffs/extract.md.
