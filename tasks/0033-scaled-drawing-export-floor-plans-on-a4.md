---
id: 33
title: "Scaled drawing export: floor plans on A4/A3 at 1:50, 1:100, 1:200 as SVG, PNG and PDF"
status: done
labels:
  - agent-ready
  - editor
created: 2026-12-21T07:19:21.949Z
by: claude
taken_by: codex
taken_at: 2026-12-21T07:33:28.200Z
---

The card's edit mode had this (ha-house3d house-3d-export.js): a measured drawing printable at 100 % and measurable with a ruler, with title block, scale bar, north arrow and dimensions. Add it to the editor (File menu) and the CLI, from the plan geometry. Include the site plan.

## Log

- 2026-12-21T07:19:51.608Z claude-drawings: taken
- 2026-12-21T07:33:28.200Z codex: taken
- 2026-12-21T07:38:41.471Z codex: status: done
- 2026-12-21T07:38:41.471Z codex: File → Export drawing and CLI. src/export/drawing.ts, pdf.ts, app/drawing-export.ts. Eight drawing tests and Chrome PDF download passed.
