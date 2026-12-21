---
id: 21
title: Outdoors needs a floorplan in 2d as well
status: done
labels:
  - idea
created: 2026-12-20T22:05:28.914Z
by: owner
taken_by: codex
taken_at: 2026-12-21T07:33:27.651Z
---

And a good way to draw different paths, roads, etc.

## Log

- 2026-12-21T02:17:59.432Z claude-site: taken
- 2026-12-21T07:13:23.966Z claude-site: claude-site: format+builder+site plan done. site.features (lines: path, road, driveway, kerb, edging, fence picket/board/panel, hedge, wall, rail; areas: lawn, paving herringbone/stretcher/slabs/gravel, deck, bed, water, terrace with steps), gates with HA entity (swing like doors), lawn = outline minus house and features, ponds cut into Ground. Code: src/core/site-features.ts, src/geom/site-shape.ts, src/geom/site-features.ts, src/app/plan-site.ts (pure SVG for the browser plan), preview --view plan --floor site. Docs: docs/format.md 'Garden features'. Fixture test/fixtures/site/garden.yaml, tests test/site-features.test.ts. Still needed in the editor: a Site view in the 2D plan calling sitePlanSvg; drawing tools: click points for a line feature (type, width), polygon tool for areas, drag points/insert/delete points, place a gate on a fence by clicking, steps side picker, properties panel for type keys; edit ops for site.features (insert/remove/move point). build.ts should call buildFeatures itself (today buildGround adds them).
- 2026-12-21T07:33:27.651Z codex: taken
- 2026-12-21T07:38:41.397Z codex: status: done
- 2026-12-21T07:38:41.397Z codex: File → Site plan uses site-editor.ts for lines and areas, editing points, widths, gate position and steps side. Browser path creation, point removal and undo verified. Advanced attributes remain in YAML.
