---
id: 153
title: "Terrain: plan view contours, controls and height readout"
status: done
labels:
  - terrain
  - agent-ready
  - p3
created: 2026-12-22T08:45:08.883Z
by: claude
taken_by: claude-terrain-plan
taken_at: 2026-12-22T10:13:09.406Z
---

Plan: docs/terrain-plan.md (#114). Site plan (editor and preview --view plan --floor site): contour lines by marching squares every 0.25/0.5 m with labels every 1 m, terrain points and lines drawn (closed solid, open dashed, pads hatched), a height readout at the cursor, and a relief shading layer toggle. Depends on: #151.

## Log

- 2026-12-22T10:13:09.406Z claude-terrain-plan: taken
- 2026-12-22T10:16:22.219Z claude-terrain-plan: status: done
- 2026-12-22T10:16:22.219Z claude-terrain-plan: Site plan terrain: src/app/plan-terrain.ts (contours by marching squares, controls, relief), hooks in plan-site.ts/main.ts/index.html/render-plan.ts; tests test/plan-terrain.test.ts, test/browser/terrain-plan.ts (+ browser-suites row, package.json script)
